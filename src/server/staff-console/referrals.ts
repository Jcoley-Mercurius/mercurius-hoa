import { sql } from "kysely";

import { localDate } from "@/server/clock/calendar";
import { CommandRefused } from "@/server/commands/command";
import type { Tx } from "@/server/db/database";
import { mercuriusStaffEmail } from "@/server/env";
import { withheldAsDemonstration, type PendingEmail } from "@/server/mail/outbox";
import { ALREADY_A_CANDIDATE, introductionEmail, referralEligibility } from "@/server/referrals/referral-checks";
import { MERCURIUS_TIME_ZONE } from "@/server/referrals/terms";
import { deliverFromConsole } from "./associations";
import { isPostgresError } from "./database";
import { openReferralRequestIn } from "./referral-requests";
import type { SignedInStaff, StaffServices } from "./services";
import { vendorForReferral } from "./vendors";

/**
 * Making a Referral (D-104 to D-107, D-111, D-112, D-114).
 *
 * Staff refer a Vendor from its Mercurius-side record to a Referral Request's
 * Bid Request while it is Open. In one transaction the Staff Console:
 *
 * 1. opens the Referral Request, which logs the view as Mercurius activity;
 * 2. reads the Vendor's current details and where it stands on the Referral
 *    Terms in effect, and runs the pure Referral checks against what staff
 *    confirmed on Marketplace (D-105);
 * 3. writes the introduction to the Vendor, copying the Manager who asked (or,
 *    if they no longer manage the Association, its longest-serving Manager), with
 *    Reply-To set to that Manager (D-107);
 * 4. records it all through staff_console.make_referral, which refuses a Vendor
 *    already a Candidate on the Bid Request without saying which (D-106), and
 *    logs the Referral as Mercurius activity and the check on the Mercurius side.
 *
 * The introduction is handed to the mail service once that commits; a demo keeps
 * it unsent (D-151).
 */

export const MAKE_REFERRAL = "referral.make";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** What staff confirm and enter on the Referral form. */
export interface ReferralInput {
  vendorId: string;
  marketplaceActive: boolean;
  checklistCurrent: boolean;
  /** YYYY-MM-DD, from Marketplace. */
  licenceExpiresOn: string;
  insuranceExpiresOn: string;
}

export async function makeReferral(
  services: Pick<StaffServices, "database" | "clock" | "mailer">,
  staff: Pick<SignedInStaff, "id">,
  referralRequestId: string,
  input: ReferralInput,
): Promise<{ candidateId: string; warnings: string[] }> {
  if (!UUID.test(referralRequestId)) throw new CommandRefused(MAKE_REFERRAL, "There is no such Referral Request.");
  if (!UUID.test(input.vendorId)) throw new CommandRefused(MAKE_REFERRAL, "Choose the Vendor to refer.");
  const now = services.clock.now();
  const today = localDate(now, MERCURIUS_TIME_ZONE);

  try {
    const made = await services.database.transaction(async (tx) => {
      const request = await openReferralRequestIn(tx, staff.id, now, referralRequestId);
      if (request.withdrawal) {
        throw new CommandRefused(MAKE_REFERRAL, "The Manager withdrew this Referral Request, so no new Vendors can be referred.");
      }
      if (request.state !== "open") {
        throw new CommandRefused(MAKE_REFERRAL, "Vendors can be referred only while the Bid Request is Open.");
      }

      const vendor = await vendorForReferral(tx, input.vendorId, today);
      if (!vendor) throw new CommandRefused(MAKE_REFERRAL, "There is no such Vendor.");
      if (vendor.demo !== request.demo) {
        throw new CommandRefused(
          MAKE_REFERRAL,
          request.demo
            ? "Only demo Vendors are referred on a demo Association."
            : "A demo Vendor can't be referred on a real Association.",
        );
      }
      const eligibility = referralEligibility({
        marketplaceActive: input.marketplaceActive,
        checklistCurrent: input.checklistCurrent,
        licenceExpiresOn: input.licenceExpiresOn,
        insuranceExpiresOn: input.insuranceExpiresOn,
        terms: vendor.standing,
        today,
        desiredStartOn: request.desiredStartOn,
      });
      if (!eligibility.eligible) throw new CommandRefused(MAKE_REFERRAL, eligibility.problems.join(" "));

      const manager = await managerToCopy(tx, request.associationId, request.requestedById);
      if (!manager) throw new CommandRefused(MAKE_REFERRAL, "This Association has no Manager to introduce the Vendor to.");
      const firm = await tx
        .selectFrom("staffConsole.associationSetup")
        .select(["firmName", "firmPhone"])
        .where("id", "=", request.associationId)
        .executeTakeFirstOrThrow();

      const email = introductionEmail({
        associationName: request.associationName,
        vendor: { businessName: vendor.businessName, contactName: vendor.contactName },
        manager,
        firm: { name: firm.firmName, phone: firm.firmPhone },
        title: request.title,
        scope: request.scope!,
        scopeLines: request.scopeLines,
        documents: request.documents.map((document) => document.title),
        county: request.county!,
        communityZip: request.communityZip!,
        bidDueOn: request.bidDueOn!,
        desiredStartOn: request.desiredStartOn,
        mercuriusEmail: mercuriusStaffEmail(),
      });
      const withheld = withheldAsDemonstration({ demo: request.demo, to: vendor.email, audience: "other" });

      const { rows } = await sql<{ candidateId: string; messageId: string | null }>`
        select candidate_id as "candidateId", message_id as "messageId"
        from staff_console.make_referral(
          ${staff.id}::uuid, ${now}, ${referralRequestId}::uuid, ${vendor.id}::uuid, ${vendor.detailsId}::bigint,
          ${JSON.stringify({
            marketplaceActive: input.marketplaceActive,
            checklistCurrent: input.checklistCurrent,
            licenceExpiresOn: input.licenceExpiresOn.trim(),
            insuranceExpiresOn: input.insuranceExpiresOn.trim(),
            termsId: eligibility.termsId,
            acceptanceId: eligibility.acceptanceId,
            warnings: eligibility.warnings,
          })}::jsonb,
          ${JSON.stringify({ subject: email.subject, body: email.text, managerEmail: manager.email, withheld })}::jsonb
        )
      `.execute(tx);
      const { candidateId, messageId } = rows[0]!;
      const pending: PendingEmail | null = messageId
        ? {
            messageId,
            associationId: request.associationId,
            email: { to: [vendor.email], cc: [manager.email], replyTo: manager.email, subject: email.subject, text: email.text },
          }
        : null;
      return { candidateId, warnings: eligibility.warnings, pending };
    });
    await deliverFromConsole(services, made.pending);
    return { candidateId: made.candidateId, warnings: made.warnings };
  } catch (error) {
    if (isPostgresError(error, "23505")) throw new CommandRefused(MAKE_REFERRAL, ALREADY_A_CANDIDATE);
    if (isPostgresError(error, "23514") || isPostgresError(error, "P0002")) {
      throw new CommandRefused(MAKE_REFERRAL, (error as Error).message.replace(/\.?$/, "."));
    }
    throw error;
  }
}

/**
 * The Manager an introduction copies: the one who made the Referral Request while
 * they still manage the Association, otherwise its longest-serving Manager.
 */
async function managerToCopy(
  tx: Tx,
  associationId: string,
  requestedById: string,
): Promise<{ name: string; email: string } | null> {
  const managers = await tx
    .selectFrom("staffConsole.associationManager")
    .select(["personId", "name", "email", "grantedAt"])
    .where("associationId", "=", associationId)
    .orderBy("grantedAt")
    .orderBy("personId")
    .execute();
  const manager = managers.find((one) => one.personId === requestedById) ?? managers[0];
  return manager ? { name: manager.name!, email: manager.email! } : null;
}

// ---------------------------------------------------------------------------
// The checks staff see: on the Referral Request and on the Vendor record
// ---------------------------------------------------------------------------

/** A Referral's eligibility check, as the Mercurius side keeps it (D-105, D-187). */
export interface ReferralCheck {
  candidateId: string;
  referralRequestId: string;
  checkedAt: Date;
  checkedOn: string;
  staffName: string;
  licenceExpiresOn: string;
  insuranceExpiresOn: string;
  termsLabel: string;
  warnings: string[];
  /** Named by the queue: the Association and the Bid Request's title. */
  associationName: string;
  title: string;
}

async function readChecks(tx: Tx, where: { vendorId: string } | { referralRequestId: string }): Promise<ReferralCheck[]> {
  let query = tx
    .selectFrom("mercurius.referralCheck as c")
    .innerJoin("mercurius.referralTerms as t", "t.id", "c.termsId")
    .innerJoin("staffConsole.referralQueue as q", "q.id", "c.referralRequestId")
    .select([
      "c.candidateId",
      "c.referralRequestId",
      "c.checkedAt",
      "c.checkedOn",
      "c.staffName",
      "c.licenceExpiresOn",
      "c.insuranceExpiresOn",
      "c.warnings",
      "t.label as termsLabel",
      "q.associationName",
      "q.title",
    ])
    .orderBy("c.checkedAt", "desc")
    .orderBy("c.candidateId");
  query =
    "vendorId" in where ? query.where("c.vendorId", "=", where.vendorId) : query.where("c.referralRequestId", "=", where.referralRequestId);
  const rows = await query.execute();
  return rows.map((row) => ({
    candidateId: row.candidateId,
    referralRequestId: row.referralRequestId,
    checkedAt: new Date(row.checkedAt),
    checkedOn: row.checkedOn,
    staffName: row.staffName,
    licenceExpiresOn: row.licenceExpiresOn,
    insuranceExpiresOn: row.insuranceExpiresOn,
    termsLabel: row.termsLabel,
    warnings: row.warnings,
    associationName: row.associationName!,
    title: row.title!,
  }));
}

/** The checks behind a Vendor's Referrals, newest first: they show on its record from the Referral on (D-187). */
export async function referralChecksOfVendor(services: Pick<StaffServices, "database">, vendorId: string): Promise<ReferralCheck[]> {
  if (!UUID.test(vendorId)) return [];
  return services.database.transaction((tx) => readChecks(tx, { vendorId }));
}

/** The checks behind a Referral Request's Referrals, by Candidate. */
export async function referralChecksOn(
  services: Pick<StaffServices, "database">,
  referralRequestId: string,
): Promise<Map<string, ReferralCheck>> {
  if (!UUID.test(referralRequestId)) return new Map();
  const checks = await services.database.transaction((tx) => readChecks(tx, { referralRequestId }));
  return new Map(checks.map((check) => [check.candidateId, check]));
}
