import { randomUUID } from "node:crypto";

import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { addCalendarDays } from "@/lib/calendar-date";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listMercuriusActivity } from "@/server/associations/queries";
import { recordBid, type BidForm } from "@/server/bid-requests/bids";
import { closeBidding } from "@/server/bid-requests/closing";
import { addCandidate, openBidRequest } from "@/server/bid-requests/commands";
import { writeComparisonNote } from "@/server/bid-requests/notes";
import { getBidComparison, getCandidateBids } from "@/server/bid-requests/queries";
import { localDate } from "@/server/clock/calendar";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore, MERCURIUS_FILES } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { makeReferralRequest, withdrawReferralRequest } from "@/server/referrals/referral-requests";
import { MERCURIUS_TIME_ZONE } from "@/server/referrals/terms";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { recordReferralBid } from "@/server/staff-console/referral-bids";
import { openReferralRequest } from "@/server/staff-console/referral-requests";
import { makeReferral } from "@/server/staff-console/referrals";
import { createStaffServices, type SignedInStaff } from "@/server/staff-console/services";
import { addVendor, publishReferralTerms, recordAcceptance } from "@/server/staff-console/vendors";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 37: staff record a Bid for their own Referral (D-017, D-052, D-108). While
 * the Bid Request is Open, staff record a referred Candidate's Bid on the same
 * form as the Manager, through the Staff Console; each version records who
 * entered it, and versions received the same day are flagged as a possible
 * duplicate whoever entered them. Staff record nothing for a Candidate the
 * Manager added, nothing after close and nothing once the Referral Request is
 * withdrawn. The database tests prove staff can't read other Candidates' Bids.
 */

vi.setConfig({ testTimeout: 120_000 });

const database = createDatabase();
const staffDatabase = createStaffConsoleDatabase();
const files = createFileStore();

/**
 * Referral Terms are Mercurius-wide and never deleted, so each run works on a day
 * of its own far ahead, as the Referral tests do: even days at their rate, so
 * never one of theirs, and later than the Vendor records tests' days.
 */
const RUN_DAY = new Date(
  Date.UTC(2200, 0, 1) + (Math.floor((Date.now() - Date.UTC(2026, 0, 1)) / 60_000) * 2 + 2) * 86_400_000,
);
const clock = new FakeClock(new Date(RUN_DAY.getTime() + 15 * 3_600_000));
const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock, mailer, files });
const services = createStaffServices({ database: staffDatabase, clock, mailer: new MemoryTransport(), files });
const today = () => localDate(clock.now(), MERCURIUS_TIME_ZONE);
const day = (days: number) => addCalendarDays(today(), days);

afterAll(async () => {
  await database.close();
  await staffDatabase.close();
});

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

let morgan: SignedInStaff;
let termsId: string;

beforeAll(async () => {
  const id = randomUUID();
  const email = `staff-${id.slice(0, 8)}@example.com`;
  await database.outsideAssociation((tx) =>
    sql`select staff.create_fictional_member(${id}::uuid, ${"Morgan Staff"}, ${email}, ${clock.now()})`.execute(tx),
  );
  morgan = { id, name: "Morgan Staff", email, twoFactorEnabled: true };
  ({ termsId } = await publishReferralTerms(services, morgan, {
    label: `Terms ${randomUUID().slice(0, 8)}`,
    effectiveOn: today(),
    rate: "5",
    documentUploadId: await upload(files, MERCURIUS_FILES, pdf("terms"), "application/pdf"),
    documentFileName: "terms.pdf",
  }));
});

/**
 * A launched Association's Open Bid Request with two Scope Lines, a Candidate the
 * Manager added and Palmetto, referred from a Referral Request.
 */
async function referred() {
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Manager");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Lakeside Management", firmPhone: "(239) 555-0199" },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez" });
  const { bidRequestId, scopeLineIds } = await run(openBidRequest, manager, {
    associationId,
    title: "Common-area landscape maintenance",
    scope: "Weekly mowing and annual mulch of all common areas.",
    bidDueOn: day(14),
    desiredStartOn: day(60),
    competitiveBidsRequired: "yes",
    scopeLines: ["Mowing, edging, blowing", "Annual mulch"],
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
  const { referralRequestId } = await run(makeReferralRequest, manager, {
    associationId,
    bidRequestId,
    communityZip: "33913",
    sharedDocumentIds: [],
  });

  const { vendorId } = await addVendor(services, morgan, {
    marketplaceId: `MP-${randomUUID().slice(0, 8)}`,
    businessName: "Palmetto Edge Landscaping",
    contactName: "Marisol Vega",
    email: `bids-${randomUUID().slice(0, 8)}@palmetto.example.com`,
    phone: "(239) 555-0152",
    website: "",
    services: "Landscape maintenance",
  });
  await recordAcceptance(services, morgan, vendorId, {
    termsId,
    acceptedOn: today(),
    signerName: "Marisol Vega",
    signerTitle: "President",
    method: "signed_copy",
    fileUploadId: await upload(files, MERCURIUS_FILES, pdf("signed"), "application/pdf"),
    fileName: "signed.pdf",
  });
  const { candidateId: palmetto } = await makeReferral(services, morgan, referralRequestId, {
    vendorId,
    marketplaceActive: true,
    checklistCurrent: true,
    licenceExpiresOn: day(400),
    insuranceExpiresOn: day(300),
  });
  return {
    associationId,
    manager,
    bidRequestId,
    referralRequestId,
    caloosa,
    palmetto,
    mowing: scopeLineIds[0]!,
    mulch: scopeLineIds[1]!,
  };
}

/** Palmetto's Bid as received: $56,900 a year, mulch at extra cost. */
async function bid(associationId: string, mulch: string, change: Partial<BidForm> = {}): Promise<BidForm> {
  return {
    uploadId: await upload(files, associationId, pdf("Palmetto's Bid"), "application/pdf"),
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
    scopeLines: [{ scopeLineId: mulch, mark: "extra_cost", note: "$58 per cubic yard" }],
    priceTerms: "Billed monthly.",
    ...change,
  };
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(CommandRefused);
  return (error as CommandRefused).message;
}

async function versionsOf(associationId: string, bidRequestId: string, candidateId: string) {
  const bids = (await getCandidateBids(database, associationId, bidRequestId, candidateId))!;
  return [...bids.versions].reverse();
}

async function staffSee(referralRequestId: string) {
  return (await openReferralRequest(services, morgan, referralRequestId))!.referralsMade[0]!;
}

describe("staff recording a Bid from a Referral", () => {
  it("records it on the D-052 form, entered by the staff member, and the Manager sees it", async () => {
    const { associationId, bidRequestId, referralRequestId, palmetto, mowing, mulch } = await referred();

    const recorded = await recordReferralBid(services, morgan, referralRequestId, palmetto, await bid(associationId, mulch));
    expect(recorded.version).toBe(1);

    // The Manager's side: the version, entered by Morgan, and the Candidate's Bid received.
    const [v1] = await versionsOf(associationId, bidRequestId, palmetto);
    expect(v1).toMatchObject({
      version: 1,
      reason: null,
      enteredBy: { kind: "staff", name: "Morgan Staff" },
      receivedOn: today(),
      channel: "email",
      amountCents: 56_900_00,
      annualEquivalentCents: 56_900_00,
      priceTerms: "Billed monthly.",
      late: false,
      possibleDuplicateOf: null,
      marks: [
        { scopeLineId: mowing, mark: "not_stated", note: null },
        { scopeLineId: mulch, mark: "extra_cost", note: "$58 per cubic yard" },
      ],
    });
    const comparison = (await getBidComparison(database, associationId, bidRequestId, clock.now()))!;
    expect(comparison.comparison.vendors.map((vendor) => vendor.businessName)).toContain("Palmetto Edge Landscaping");

    // Staff's side: the version whole, with who entered it.
    const seen = await staffSee(referralRequestId);
    expect(seen.status).toBe("bid_received");
    expect(seen.bids).toEqual([
      expect.objectContaining({
        version: 1,
        enteredBy: { kind: "staff", name: "Morgan Staff" },
        amountCents: 56_900_00,
        termMonths: 12,
        marks: expect.arrayContaining([{ scopeLineId: mulch, mark: "extra_cost", note: "$58 per cubic yard" }]),
        late: false,
        possibleDuplicateOf: null,
      }),
    ]);

    // Mercurius activity: the Manager reads what staff recorded (D-114).
    const activity = await listMercuriusActivity(database, associationId);
    expect(activity.find((entry) => entry.command === "bid_request.record_bid")).toMatchObject({
      actor: { kind: "staff", name: "Morgan Staff" },
      detail: expect.objectContaining({
        businessName: "Palmetto Edge Landscaping",
        title: "Common-area landscape maintenance",
        version: 1,
        amountCents: 56_900_00,
      }),
    });
  });

  it("records a revised version with its reason, keeping the earlier file when none is attached", async () => {
    const { associationId, bidRequestId, referralRequestId, palmetto, mulch } = await referred();
    await recordReferralBid(services, morgan, referralRequestId, palmetto, await bid(associationId, mulch));

    const v2 = await bid(associationId, mulch, { uploadId: null, amountCents: 54_200_00, termMonths: 24, reason: "" });
    expect(await refusal(recordReferralBid(services, morgan, referralRequestId, palmetto, v2))).toBe(
      "The reason for version 2 of Palmetto Edge Landscaping's Bid is required.",
    );
    await recordReferralBid(services, morgan, referralRequestId, palmetto, {
      ...v2,
      reason: "Revised after site walk; mulch priced separately",
    });

    const [first, second] = await versionsOf(associationId, bidRequestId, palmetto);
    expect(second).toMatchObject({
      version: 2,
      reason: "Revised after site walk; mulch priced separately",
      enteredBy: { kind: "staff", name: "Morgan Staff" },
      amountCents: 54_200_00,
      fileId: first!.fileId,
      // The same day as version 1: flagged, both kept (D-108).
      possibleDuplicateOf: 1,
    });
  });

  it("flags a possible duplicate when the Manager and staff both record the Bid on one day", async () => {
    const { associationId, manager, bidRequestId, referralRequestId, palmetto, mulch } = await referred();
    await run(recordBid, manager, { associationId, bidRequestId, candidateId: palmetto, ...(await bid(associationId, mulch)) });
    await recordReferralBid(
      services,
      morgan,
      referralRequestId,
      palmetto,
      await bid(associationId, mulch, { reason: "Recorded from the e-mail Mercurius was copied on" }),
    );

    const versions = await versionsOf(associationId, bidRequestId, palmetto);
    expect(versions.map(({ version, enteredBy, possibleDuplicateOf }) => ({ version, enteredBy, possibleDuplicateOf }))).toEqual([
      { version: 1, enteredBy: { kind: "manager", name: "Dana Manager" }, possibleDuplicateOf: null },
      { version: 2, enteredBy: { kind: "staff", name: "Morgan Staff" }, possibleDuplicateOf: 1 },
    ]);
    // Staff see both versions, the Manager's included, with the same flag.
    expect((await staffSee(referralRequestId)).bids.map(({ enteredBy, possibleDuplicateOf }) => ({ enteredBy, possibleDuplicateOf }))).toEqual([
      { enteredBy: { kind: "manager", name: "Dana Manager" }, possibleDuplicateOf: null },
      { enteredBy: { kind: "staff", name: "Morgan Staff" }, possibleDuplicateOf: 1 },
    ]);
  });

  it("checks the form by the Manager's rules", async () => {
    const { associationId, referralRequestId, palmetto, mulch } = await referred();
    expect(
      await refusal(
        recordReferralBid(services, morgan, referralRequestId, palmetto, await bid(associationId, mulch, { receivedOn: day(1) })),
      ),
    ).toBe("The date received can't be after today.");
    expect(
      await refusal(
        recordReferralBid(
          services,
          morgan,
          referralRequestId,
          palmetto,
          await bid(associationId, mulch, { scopeLines: [{ scopeLineId: mulch, mark: "extra_cost", note: "" }] }),
        ),
      ),
    ).toBe("Give the extra cost for “Annual mulch”, such as “$65 per hour”.");
    expect(
      await refusal(recordReferralBid(services, morgan, referralRequestId, palmetto, await bid(associationId, mulch, { uploadId: null }))),
    ).toBe("Attach the original file of Palmetto Edge Landscaping's Bid.");
    expect(
      await refusal(
        recordReferralBid(
          services,
          morgan,
          referralRequestId,
          palmetto,
          await bid(associationId, mulch, { scopeLines: [{ scopeLineId: randomUUID(), mark: "included" }] }),
        ),
      ),
    ).toBe("A Scope Line marked on this Bid is not on the Bid Request. Reload the page.");
    expect((await staffSee(referralRequestId)).bids).toEqual([]);
  });

  it("records nothing for a Candidate the Manager added", async () => {
    const { associationId, bidRequestId, referralRequestId, caloosa, mulch } = await referred();
    expect(
      await refusal(recordReferralBid(services, morgan, referralRequestId, caloosa, await bid(associationId, mulch))),
    ).toBe("There is no such Referral on this Referral Request.");
    expect(await versionsOf(associationId, bidRequestId, caloosa)).toEqual([]);
  });

  it("records nothing after close, leaving corrections to the Manager", async () => {
    const { associationId, manager, bidRequestId, referralRequestId, palmetto, mulch } = await referred();
    await recordReferralBid(services, morgan, referralRequestId, palmetto, await bid(associationId, mulch));
    await run(closeBidding, manager, { associationId, bidRequestId, closedOn: today(), authorisingDirector: "Ruth Alvarez" });

    expect(
      await refusal(
        recordReferralBid(
          services,
          morgan,
          referralRequestId,
          palmetto,
          await bid(associationId, mulch, { reason: "Corrects the term" }),
        ),
      ),
    ).toBe("Mercurius Staff record Bids only while the Bid Request is Open. The Manager records any correction.");
    expect(await versionsOf(associationId, bidRequestId, palmetto)).toHaveLength(1);
  });

  it("records nothing once the Manager withdraws the Referral Request", async () => {
    const { associationId, manager, bidRequestId, referralRequestId, palmetto, mulch } = await referred();
    await run(withdrawReferralRequest, manager, { associationId, bidRequestId, reason: "Enough Bids now." });

    expect(
      await refusal(recordReferralBid(services, morgan, referralRequestId, palmetto, await bid(associationId, mulch))),
    ).toBe("The Manager withdrew this Referral Request, so the Manager records its Bids now.");
    expect(await versionsOf(associationId, bidRequestId, palmetto)).toEqual([]);
  });

  it("never shows staff the Manager's note on the Bid", async () => {
    const { associationId, manager, bidRequestId, referralRequestId, palmetto, mulch } = await referred();
    await recordReferralBid(services, morgan, referralRequestId, palmetto, await bid(associationId, mulch));
    await run(writeComparisonNote, manager, {
      associationId,
      bidRequestId,
      candidateId: palmetto,
      note: "Cheaper than Gulfline, but mulch is extra.",
    });

    const seen = await openReferralRequest(services, morgan, referralRequestId);
    expect(JSON.stringify(seen)).not.toContain("mulch is extra");
  });
});
