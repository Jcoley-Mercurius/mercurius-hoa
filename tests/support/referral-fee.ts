import { randomUUID } from "node:crypto";

import { sql } from "kysely";

import { addCalendarDays } from "@/lib/calendar-date";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { recordBid, type BidForm } from "@/server/bid-requests/bids";
import { addCandidate, openBidRequest } from "@/server/bid-requests/commands";
import { attachSignedContract, recordSelection } from "@/server/bid-requests/selection";
import { localDate } from "@/server/clock/calendar";
import type { Clock } from "@/server/clock/clock";
import type { Actor, RunCommand } from "@/server/commands/command";
import type { Database } from "@/server/db/database";
import { MERCURIUS_FILES, type FileStore } from "@/server/files/file-store";
import type { MemoryTransport } from "@/server/mail/transport";
import { makeReferralRequest } from "@/server/referrals/referral-requests";
import { MERCURIUS_TIME_ZONE } from "@/server/referrals/terms";
import { addFictionalStaffMember } from "@/server/staff-console/logins";
import { recordReferralBid } from "@/server/staff-console/referral-bids";
import { referralFeesOf } from "@/server/staff-console/referral-fees";
import { makeReferral } from "@/server/staff-console/referrals";
import type { SignedInStaff, StaffServices } from "@/server/staff-console/services";
import { addVendor, publishReferralTerms, recordAcceptance, referableVendors } from "@/server/staff-console/vendors";
import { MORGAN_REYES, MORGAN_REYES_EMAIL } from "@/seed/heron-reach";
import { seedDemoReferralSide } from "@/seed/heron-reach-vendors";
import { createTestAssociation, invitedManager, upload } from "../integration/support";

/**
 * A Referral Fee entry opened the way a real one opens (D-201): a referred
 * Vendor's Selection becomes Contracted when its signed Contract is attached.
 * Shared by the Referral Fee integration tests and the axe sweep, which needs a
 * fee to scan its page and finds none in the Heron Reach seed (#128, #140).
 *
 * Referral Terms are Mercurius-wide and never deleted, so a caller works on a
 * clock of its own far ahead, on a day no other run uses in practice.
 */

export interface ReferralFeeWorld {
  database: Database;
  files: FileStore;
  mailer: MemoryTransport;
  clock: Clock;
  /** Commands as the Manager runs them, on `clock`. */
  run: RunCommand;
  /** The Staff Console's services, on `clock`. */
  services: StaffServices;
}

export const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

/** A fictional staff member, made as the seed makes one, who makes the Referral and records the Vendor's Bid. */
export async function fictionalStaff(world: Pick<ReferralFeeWorld, "database" | "clock">, name = "Morgan Staff"): Promise<SignedInStaff> {
  const id = randomUUID();
  const email = `staff-${id.slice(0, 8)}@example.com`;
  await world.database.outsideAssociation((tx) =>
    sql`select staff.create_fictional_member(${id}::uuid, ${name}, ${email}, ${world.clock.now()})`.execute(tx),
  );
  return { id, name, email, twoFactorEnabled: true };
}

/** Publishes Referral Terms in effect from `world`'s today, which real Vendors then accept. Returns their id. */
export async function publishTerms(
  world: ReferralFeeWorld,
  staff: SignedInStaff,
  { label = `Terms ${randomUUID().slice(0, 8)}`, rate = "7.25", fileName = "terms.pdf" } = {},
): Promise<string> {
  const { termsId } = await publishReferralTerms(world.services, staff, {
    label,
    effectiveOn: localDate(world.clock.now(), MERCURIUS_TIME_ZONE),
    rate,
    documentUploadId: await upload(world.files, MERCURIUS_FILES, pdf(label), "application/pdf"),
    documentFileName: fileName,
  });
  return termsId;
}

export interface Bidding {
  associationId: string;
  manager: Actor;
  bidRequestId: string;
}

/**
 * The steps from a launched Association to an open fee, on `world`. The staff
 * member `staff()` names refers the Vendor; a real Vendor accepts the terms
 * `termsId()` names when it is added, so a caller may publish newer ones between
 * steps. Both are read when a step runs, so they may be set in a `beforeAll`.
 */
export function referralFeeSteps(
  world: ReferralFeeWorld,
  { staff: staffNow, termsId }: { staff: () => SignedInStaff; termsId: () => string },
) {
  const { database, files, mailer, clock, run, services } = world;
  const today = () => localDate(clock.now(), MERCURIUS_TIME_ZONE);
  const day = (days: number) => addCalendarDays(today(), days);

  /** A Bid as received: $56,900 a year. */
  async function bid(associationId: string, change: Partial<BidForm> = {}): Promise<BidForm> {
    return {
      uploadId: await upload(files, associationId, pdf("Bid"), "application/pdf"),
      receivedOn: today(),
      channel: "email",
      amountCents: 56_900_00,
      priceBasis: "per_year",
      termMonths: 12,
      startOn: day(61),
      thirtyDayCancellation: "yes",
      generalLiability: "on_file",
      generalLiabilityExpiresOn: day(300),
      workersComp: "on_file",
      workersCompExpiresOn: day(300),
      scopeLines: [],
      ...change,
    };
  }

  /** A real Vendor that has accepted the terms in use. */
  async function realVendor(): Promise<string> {
    const { vendorId } = await addVendor(services, staffNow(), {
      marketplaceId: `MP-${randomUUID().slice(0, 8)}`,
      businessName: "Palmetto Edge Landscaping",
      contactName: "Marisol Vega",
      email: `bids-${randomUUID().slice(0, 8)}@palmetto.example.com`,
      phone: "(239) 555-0152",
      website: "",
      services: "Landscape maintenance",
    });
    await recordAcceptance(services, staffNow(), vendorId, {
      termsId: termsId(),
      acceptedOn: today(),
      signerName: "Marisol Vega",
      signerTitle: "President",
      method: "signed_copy",
      fileUploadId: await upload(files, MERCURIUS_FILES, pdf("signed"), "application/pdf"),
      fileName: "signed.pdf",
    });
    return vendorId;
  }

  /**
   * The demo Vendor DEMO-0001, with the Demonstration terms at 5%. They are shared by
   * every demo Association and made once, so this makes them as the Heron Reach seed
   * does, at the seed test's reset moment, if no seed has run yet.
   */
  async function demoVendor(): Promise<string> {
    await addFictionalStaffMember(database, { ...MORGAN_REYES, email: MORGAN_REYES_EMAIL }, clock.now());
    await seedDemoReferralSide({ database, files, resetMoment: new Date("2026-11-16T19:00:00Z"), staffId: MORGAN_REYES.id });
    const vendors = await referableVendors(services, { demo: true });
    return vendors.find((vendor) => vendor.marketplaceId === "DEMO-0001")!.id;
  }

  /**
   * A launched Association's Open Bid Request, with Caloosa, whom the Manager added,
   * and Palmetto, referred, each with a Bid. On a demo Association, Palmetto is the
   * demo Vendor DEMO-0001.
   */
  async function bidding({ demo = false } = {}) {
    const { associationId } = await createTestAssociation(run, { demo });
    const manager = await invitedManager({ run, mailer }, associationId, "Dana Manager");
    await run(editAssociationRecord, manager, {
      associationId,
      changes: { displayName: "Test Lakes", firmName: "Lakeside Management", firmPhone: "(239) 555-0199" },
    });
    await run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez" });
    const { bidRequestId } = await run(openBidRequest, manager, {
      associationId,
      title: "Common-area landscape maintenance",
      scope: "Weekly mowing and annual mulch of all common areas.",
      bidDueOn: day(14),
      desiredStartOn: day(60),
      competitiveBidsRequired: "yes",
      scopeLines: ["Mowing, edging, blowing"],
    });
    const { candidateId: caloosa } = await run(addCandidate, manager, {
      associationId,
      bidRequestId,
      source: "manager",
      businessName: "Caloosa Turf & Tree Co.",
      contactName: "Rosa Delgado",
      email: "estimates@caloosa.example.com",
      phone: "(239) 555-0186",
    });
    await run(recordBid, manager, { associationId, bidRequestId, candidateId: caloosa, ...(await bid(associationId)) });
    const { referralRequestId } = await run(makeReferralRequest, manager, {
      associationId,
      bidRequestId,
      communityZip: "33913",
      sharedDocumentIds: [],
    });

    const vendorId = demo ? await demoVendor() : await realVendor();
    const { candidateId: palmetto } = await makeReferral(services, staffNow(), referralRequestId, {
      vendorId,
      marketplaceActive: true,
      checklistCurrent: true,
      licenceExpiresOn: day(400),
      insuranceExpiresOn: day(300),
    });
    await recordReferralBid(services, staffNow(), referralRequestId, palmetto, await bid(associationId, { amountCents: 54_200_00 }));
    return { associationId, manager, bidRequestId, caloosa, palmetto };
  }

  async function select(context: Bidding, candidateId: string, value: number) {
    return run(recordSelection, context.manager, {
      associationId: context.associationId,
      bidRequestId: context.bidRequestId,
      candidateId,
      meetingOn: today(),
      firstYearValueCents: value,
      closeBidding: { authorisingDirector: "Ruth Alvarez" },
    });
  }

  async function attach(context: Bidding, party: string, value: number) {
    return run(attachSignedContract, context.manager, {
      associationId: context.associationId,
      bidRequestId: context.bidRequestId,
      party,
      subject: "Common-area landscape maintenance",
      signedOn: today(),
      startsOn: day(30),
      endsOn: day(394),
      firstYearValueCents: value,
      thirtyDayCancellation: true,
      signedFile: { uploadId: await upload(files, context.associationId, pdf("signed"), "application/pdf"), fileName: "signed.pdf" },
    });
  }

  /** Palmetto selected and its Contract signed at $54,200: the fee is owed. Demo or real, as asked. */
  async function openReferralFee({ demo = false } = {}) {
    const context = await bidding({ demo });
    await select(context, context.palmetto, 54_200_00);
    const { contractId } = await attach(context, "Palmetto Edge Landscaping", 54_200_00);
    const [fee] = await referralFeesOf(services, context.associationId);
    return { ...context, contractId, feeId: fee!.id };
  }

  return { today, day, bid, bidding, select, attach, openReferralFee };
}
