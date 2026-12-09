import { randomUUID } from "node:crypto";

import { formatCalendarDate } from "@/lib/format";
import { localDate } from "@/server/clock/calendar";
import { CommandRefused, defineCommand, type CommandContext } from "@/server/commands/command";
import { requiredText } from "@/server/commands/fields";
import { bidRequestOf, currentLines, notOpenProblem } from "@/server/bid-requests/commands";
import type { Database, Tx } from "@/server/db/database";
import { mercuriusStaffEmail, staffOrigin } from "@/server/env";
import { mercuriusResponse, type MercuriusResponse } from "./response";

/**
 * The Manager's side of a Referral Request (D-102, D-103, D-109).
 *
 * - Mercurius Staff see nothing of a Bid Request until its Manager asks them to
 *   refer Marketplace Vendors. The request can be made only while the Bid Request
 *   is Open, once per Bid Request; a re-bid is a new Bid Request with its own.
 * - The Manager ticks which scope documents to share and gives the community's
 *   ZIP: with the county, the only location staff see.
 * - The Manager may withdraw it, once, with a reason. Referrals already made stay
 *   as Candidates; no new ones can be made, and staff go on seeing the scope as
 *   it was when it was withdrawn.
 * - Making or withdrawing it e-mails the shared Mercurius Staff address, and the
 *   request is in the Staff Console's queue. Staff answer it with Referrals, which
 *   are Candidates the Manager sees on the Bid Request, or No Marketplace Vendor fits. The e-mail names the request and
 *   links to it; the scope is only in the Staff Console, where each view is logged.
 */

export const MAKE_REFERRAL_REQUEST = "referral_request.make";
export const WITHDRAW_REFERRAL_REQUEST = "referral_request.withdraw";

/** Asks Mercurius Staff to refer Marketplace Vendors to an Open Bid Request. */
export const makeReferralRequest = defineCommand<
  {
    associationId: string;
    bidRequestId: string;
    /** The community's five-digit ZIP. */
    communityZip: string;
    /** The scope documents ticked as shareable: any of the Bid Request's own. */
    sharedDocumentIds: string[];
  },
  { referralRequestId: string }
>({
  name: MAKE_REFERRAL_REQUEST,
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, actor, associationId } = context;
    if (!isId(input.bidRequestId)) throw new CommandRefused(this.name, "There is no such Bid Request.");
    const request = await bidRequestOf(tx, this.name, input.bidRequestId);
    const existing = await referralRequestOn(tx, input.bidRequestId);
    if (existing?.withdrawnAt) {
      throw new CommandRefused(
        this.name,
        "The Referral Request on this Bid Request was withdrawn, so no new one can be made. A re-bid needs its own Referral Request.",
      );
    }
    if (existing) throw new CommandRefused(this.name, "Mercurius has already been asked to refer Vendors to this Bid Request.");
    if (request.state !== "open") {
      throw new CommandRefused(this.name, `A Referral Request can be made only while the Bid Request is Open. ${notOpenProblem(request.state)}`);
    }
    const communityZip = zip(this.name, input.communityZip);

    const ticked = [...new Set(input.sharedDocumentIds)];
    if (ticked.some((id) => !isId(id))) throw new CommandRefused(this.name, "That scope document is not on this Bid Request.");
    const documents =
      ticked.length === 0
        ? []
        : await tx
            .selectFrom("bidRequestDocument")
            .select(["id", "title"])
            .where("bidRequestId", "=", input.bidRequestId)
            .where("id", "in", ticked)
            .orderBy("title")
            .execute();
    if (documents.length !== ticked.length) {
      throw new CommandRefused(this.name, "That scope document is not on this Bid Request.");
    }

    const referralRequestId = randomUUID();
    await tx
      .insertInto("referralRequest")
      .values({
        id: referralRequestId,
        associationId,
        bidRequestId: input.bidRequestId,
        requestedAt: now,
        requestedById: actor.id,
        requestedByName: actor.name,
        communityZip,
      })
      .execute();
    if (documents.length > 0) {
      await tx
        .insertInto("referralRequestDocument")
        .values(
          documents.map((document) => ({
            associationId,
            bidRequestId: input.bidRequestId,
            referralRequestId,
            bidRequestDocumentId: document.id,
          })),
        )
        .execute();
    }

    const name = await associationName(tx, associationId);
    await context.sendEmail({
      kind: "referral_request",
      to: mercuriusStaffEmail(),
      audience: "other",
      subject: `Referral Request: ${name}, ${request.title}`,
      text: [
        `${actor.name}, a Manager of ${name}, has asked Mercurius to refer Marketplace Vendors to a Bid Request.`,
        "",
        `Bid Request: ${request.title}`,
        `Bids due: ${formatCalendarDate(request.bidDueOn)}`,
        "",
        "Open it in the Staff Console to see its scope and answer it:",
        referralRequestLink(referralRequestId),
      ].join("\n"),
    });

    return {
      output: { referralRequestId },
      audit: {
        referralRequestId,
        bidRequestId: input.bidRequestId,
        title: request.title,
        communityZip,
        sharedDocuments: documents.map((document) => ({ id: document.id, title: document.title })),
      },
    };
  },
});

/**
 * Withdraws a Bid Request's Referral Request, with a reason (D-102). Referrals
 * already made stay; staff keep seeing the scope as it stands now.
 */
export const withdrawReferralRequest = defineCommand<
  { associationId: string; bidRequestId: string; reason: string },
  { referralRequestId: string }
>({
  name: WITHDRAW_REFERRAL_REQUEST,
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, actor, associationId } = context;
    if (!isId(input.bidRequestId)) throw new CommandRefused(this.name, "There is no such Bid Request.");
    const request = await bidRequestOf(tx, this.name, input.bidRequestId);
    const existing = await referralRequestOn(tx, input.bidRequestId);
    if (!existing) throw new CommandRefused(this.name, "Mercurius hasn't been asked to refer Vendors to this Bid Request.");
    if (existing.withdrawnAt) throw new CommandRefused(this.name, "This Referral Request is already withdrawn.");
    const reason = requiredText(this.name, "The reason for withdrawing", input.reason);

    const lines = await currentLines(tx, input.bidRequestId);
    await tx
      .insertInto("referralRequestWithdrawal")
      .values({
        referralRequestId: existing.id,
        associationId,
        withdrawnAt: now,
        withdrawnById: actor.id,
        withdrawnByName: actor.name,
        reason,
        sharedTitle: request.title,
        sharedScope: request.scope,
        sharedScopeLines: lines.map((line) => line.description),
        sharedBidDueOn: request.bidDueOn,
        sharedDesiredStartOn: request.desiredStartOn,
      })
      .execute();

    const name = await associationName(tx, associationId);
    await context.sendEmail({
      kind: "referral_request_withdrawn",
      to: mercuriusStaffEmail(),
      audience: "other",
      subject: `Referral Request withdrawn: ${name}, ${request.title}`,
      text: [
        `${actor.name}, a Manager of ${name}, has withdrawn the Referral Request on a Bid Request. No new Referrals can be made to it.`,
        "",
        `Bid Request: ${request.title}`,
        `Reason: ${reason}`,
        "",
        "It stays in the Staff Console:",
        referralRequestLink(existing.id),
      ].join("\n"),
    });

    return {
      output: { referralRequestId: existing.id },
      audit: { referralRequestId: existing.id, bidRequestId: input.bidRequestId, title: request.title, reason },
    };
  },
});

// ---------------------------------------------------------------------------
// What the Manager sees on the Bid Request
// ---------------------------------------------------------------------------

export interface ReferralRequestView {
  id: string;
  requestedAt: Date;
  requestedByName: string;
  communityZip: string;
  /** The scope documents shared, by title. */
  sharedDocuments: { id: string; title: string; fileId: string }[];
  withdrawal: { withdrawnAt: Date; withdrawnByName: string; reason: string } | null;
  response: MercuriusResponse;
}

export interface ReferralSide {
  /** The Bid Request's Referral Request, if one was made. */
  referralRequest: ReferralRequestView | null;
  /** The ZIP the Association gave on its latest Referral Request, to start the form from. */
  lastCommunityZip: string | null;
  /** The county staff see with the ZIP. */
  county: string;
}

/** A Bid Request's Referral Request as its Manager sees it; null if there's no such Bid Request. */
export async function getReferralSide(
  database: Database,
  associationId: string,
  bidRequestId: string,
  now: Date,
): Promise<ReferralSide | null> {
  if (!isId(bidRequestId)) return null;
  return database.inAssociation(associationId, async (tx) => {
    const bidRequest = await tx
      .selectFrom("bidRequest")
      .innerJoin("association", "association.id", "bidRequest.associationId")
      .select(["bidRequest.bidDueOn", "association.timeZone", "association.county"])
      .where("bidRequest.id", "=", bidRequestId)
      .executeTakeFirst();
    if (!bidRequest) return null;

    const last = await tx
      .selectFrom("referralRequest")
      .select("communityZip")
      .orderBy("requestedAt", "desc")
      .limit(1)
      .executeTakeFirst();
    const side = { lastCommunityZip: last?.communityZip ?? null, county: bidRequest.county };

    const request = await tx
      .selectFrom("referralRequest")
      .leftJoin("referralRequestWithdrawal as w", "w.referralRequestId", "referralRequest.id")
      .leftJoin("referralNoFit as n", "n.referralRequestId", "referralRequest.id")
      .select([
        "referralRequest.id",
        "referralRequest.requestedAt",
        "referralRequest.requestedByName",
        "referralRequest.communityZip",
        "w.withdrawnAt",
        "w.withdrawnByName",
        "w.reason as withdrawalReason",
        "n.answeredAt as noFitAt",
        "n.reason as noFitReason",
        (eb) =>
          eb
            .selectFrom("referral")
            .select((count) => count.fn.countAll<string>().as("count"))
            .whereRef("referral.referralRequestId", "=", "referralRequest.id")
            .as("referrals"),
      ])
      .where("referralRequest.bidRequestId", "=", bidRequestId)
      .executeTakeFirst();
    if (!request) return { ...side, referralRequest: null };

    const sharedDocuments = await tx
      .selectFrom("referralRequestDocument as s")
      .innerJoin("bidRequestDocument as d", "d.id", "s.bidRequestDocumentId")
      .select(["d.id", "d.title", "d.fileId"])
      .where("s.referralRequestId", "=", request.id)
      .orderBy("d.title")
      .execute();

    const withdrawal = request.withdrawnAt
      ? { withdrawnAt: request.withdrawnAt, withdrawnByName: request.withdrawnByName!, reason: request.withdrawalReason! }
      : null;
    return {
      ...side,
      referralRequest: {
        id: request.id,
        requestedAt: request.requestedAt,
        requestedByName: request.requestedByName,
        communityZip: request.communityZip,
        sharedDocuments,
        withdrawal,
        response: mercuriusResponse({
          referrals: Number(request.referrals ?? 0),
          withdrawn: withdrawal !== null,
          noFit: request.noFitAt ? { answeredAt: request.noFitAt, reason: request.noFitReason } : null,
          bidDueOn: bidRequest.bidDueOn,
          today: localDate(now, bidRequest.timeZone),
        }),
      },
    };
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function referralRequestOn(tx: Tx, bidRequestId: string) {
  const row = await tx
    .selectFrom("referralRequest")
    .leftJoin("referralRequestWithdrawal as w", "w.referralRequestId", "referralRequest.id")
    .select(["referralRequest.id", "w.withdrawnAt"])
    .where("referralRequest.bidRequestId", "=", bidRequestId)
    .executeTakeFirst();
  return row ?? null;
}

async function associationName(tx: CommandContext["tx"], associationId: string): Promise<string> {
  const association = await tx
    .selectFrom("association")
    .select(["legalName", "displayName"])
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  return association.displayName ?? association.legalName;
}

/** Where the request opens in the Staff Console. */
export function referralRequestLink(referralRequestId: string): string {
  return `${staffOrigin()}/referral-requests/${referralRequestId}`;
}

function zip(command: string, value: string): string {
  const text = value.trim();
  if (!text) throw new CommandRefused(command, "The community's ZIP is required.");
  if (!/^\d{5}$/.test(text)) throw new CommandRefused(command, "The community's ZIP must be five digits, such as 33913.");
  return text;
}

function isId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}
