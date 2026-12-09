import { randomUUID } from "node:crypto";

import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { addCalendarDays } from "@/lib/calendar-date";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listMercuriusActivity } from "@/server/associations/queries";
import { recordBid, type BidForm } from "@/server/bid-requests/bids";
import { addCandidate, openBidRequest, rebidContract } from "@/server/bid-requests/commands";
import { attachSignedContract, recordSelection, undoSelection } from "@/server/bid-requests/selection";
import { localDate } from "@/server/clock/calendar";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner, type Actor } from "@/server/commands/command";
import { correctContract, renewContract } from "@/server/contracts/commands";
import { getContract } from "@/server/contracts/queries";
import { createDatabase } from "@/server/db/database";
import { createFileStore, MERCURIUS_FILES } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { feeAmountCents, ledgerTotals, referralFeeCents } from "@/server/referrals/fee";
import { makeReferralRequest } from "@/server/referrals/referral-requests";
import { MERCURIUS_TIME_ZONE } from "@/server/referrals/terms";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { addFictionalStaffMember } from "@/server/staff-console/logins";
import { recordReferralBid } from "@/server/staff-console/referral-bids";
import {
  exportReferralFees,
  getReferralFee,
  listReferralFees,
  moveReferralFee,
  referralFeesOf,
} from "@/server/staff-console/referral-fees";
import { makeReferral } from "@/server/staff-console/referrals";
import { createStaffServices, type SignedInStaff } from "@/server/staff-console/services";
import { addVendor, publishReferralTerms, recordAcceptance, referableVendors } from "@/server/staff-console/vendors";
import { MORGAN_REYES, MORGAN_REYES_EMAIL } from "@/seed/heron-reach";
import { seedDemoReferralSide } from "@/seed/heron-reach-vendors";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 38: the Referral Fee ledger (D-029, D-032, D-112, D-113, D-152). When a
 * referred Selection becomes Contracted, an entry opens owed, at the rate in the
 * Referral Terms the Vendor had accepted at the Referral times the Contract's
 * first-year value, and follows corrections of that value while owed. None opens
 * for a Candidate the Manager added, an undone Selection, a renewal or an
 * Incumbent re-bid. Staff move entries to invoiced, paid or Written off, each
 * logged; demo entries stay out of the totals and export. The Manager sees only
 * that a fee exists. The database tests prove the Workspace role can't read it.
 */

vi.setConfig({ testTimeout: 120_000 });

const database = createDatabase();
const staffDatabase = createStaffConsoleDatabase();
const files = createFileStore();

/**
 * Referral Terms are Mercurius-wide and never deleted, so each run works on a day
 * of its own far ahead, as the other Referral tests do, on days none of theirs
 * uses in practice.
 */
const RUN_DAY = new Date(
  Date.UTC(2200, 0, 1) + (Math.floor((Date.now() - Date.UTC(2026, 0, 1)) / 60_000) * 4 + 3) * 86_400_000,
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
/** This run's terms in effect, which each real Vendor accepts before its Referral: 7.25% at first. */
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
    rate: "7.25",
    documentUploadId: await upload(files, MERCURIUS_FILES, pdf("terms"), "application/pdf"),
    documentFileName: "terms.pdf",
  }));
});

async function refusal(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(CommandRefused);
  return (error as CommandRefused).message;
}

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
  const { candidateId: palmetto } = await makeReferral(services, morgan, referralRequestId, {
    vendorId,
    marketplaceActive: true,
    checklistCurrent: true,
    licenceExpiresOn: day(400),
    insuranceExpiresOn: day(300),
  });
  await recordReferralBid(services, morgan, referralRequestId, palmetto, await bid(associationId, { amountCents: 54_200_00 }));
  return { associationId, manager, bidRequestId, caloosa, palmetto };
}

/** A real Vendor that has accepted this run's terms. */
async function realVendor(): Promise<string> {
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

async function select(context: { associationId: string; manager: Actor; bidRequestId: string }, candidateId: string, value: number) {
  return run(recordSelection, context.manager, {
    associationId: context.associationId,
    bidRequestId: context.bidRequestId,
    candidateId,
    meetingOn: today(),
    firstYearValueCents: value,
    closeBidding: { authorisingDirector: "Ruth Alvarez" },
  });
}

async function attach(context: { associationId: string; manager: Actor; bidRequestId: string }, party: string, value: number) {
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

/** Palmetto selected and its Contract signed at $54,200: the fee is owed. */
async function contracted({ demo = false } = {}) {
  const context = await bidding({ demo });
  await select(context, context.palmetto, 54_200_00);
  const { contractId } = await attach(context, "Palmetto Edge Landscaping", 54_200_00);
  const [fee] = await referralFeesOf(services, context.associationId);
  return { ...context, contractId, feeId: fee!.id };
}

async function feeLog(feeId: string) {
  return staffDatabase.transaction((tx) =>
    tx
      .selectFrom("mercurius.auditLog")
      .select(["command", "actorName", "detail"])
      .where(sql<boolean>`detail ->> 'feeId' = ${feeId}`)
      .orderBy("id")
      .execute(),
  );
}

describe("opening a Referral Fee entry", () => {
  it("opens one owed when a referred Selection becomes Contracted, at the accepted terms' rate times the first-year value", async () => {
    const context = await bidding();
    await select(context, context.palmetto, 54_200_00);
    // Selected is not Contracted: nothing is owed yet.
    expect(await referralFeesOf(services, context.associationId)).toEqual([]);

    // New terms at 9% take effect after the Referral: the fee keeps the rate Palmetto had accepted (D-112).
    // Published a minute later, they are the ones in effect, and later Vendors here accept them.
    clock.advance(60_000);
    ({ termsId } = await publishReferralTerms(services, morgan, {
      label: `Later terms ${randomUUID().slice(0, 8)}`,
      effectiveOn: today(),
      rate: "9",
      documentUploadId: await upload(files, MERCURIUS_FILES, pdf("later terms"), "application/pdf"),
      documentFileName: "later.pdf",
    }));

    const { contractId } = await attach(context, "Palmetto Edge Landscaping", 54_200_00);
    const fees = await referralFeesOf(services, context.associationId);
    expect(fees).toEqual([
      expect.objectContaining({
        demo: false,
        associationName: "Test Lakes",
        bidRequestTitle: "Common-area landscape maintenance",
        businessName: "Palmetto Edge Landscaping",
        rateBasisPoints: 725,
        firstYearValueCents: 54_200_00,
        valuesRecorded: 1,
        status: "owed",
      }),
    ]);
    expect(feeAmountCents(fees[0]!)).toBe(3_929_50);
    expect((await listReferralFees(services)).map((fee) => fee.id)).toContain(fees[0]!.id);

    // Logged on the Mercurius side, as the Manager's doing.
    expect(await feeLog(fees[0]!.id)).toEqual([
      expect.objectContaining({
        command: "referral_fee.open",
        actorName: "Dana Manager",
        detail: expect.objectContaining({ contractId, rateBasisPoints: 725, firstYearValueCents: 54_200_00, by: "manager" }),
      }),
    ]);

    // The Manager sees only that a fee exists: never the rate or the amount (D-030, D-113; L-10).
    const detail = (await getContract(database, context.associationId, contractId, clock.now()))!;
    expect(detail.referralFee).toBe(true);
    const seen = JSON.stringify(detail);
    expect(seen).not.toMatch(/rate|basisPoints|392950|3929\.5/i);
    // Nor is it Mercurius activity (D-114).
    expect((await listMercuriusActivity(database, context.associationId)).map((entry) => entry.command)).not.toContainEqual(
      expect.stringMatching(/^referral_fee/),
    );
  });

  it("opens none when the Board selects a Candidate the Manager added", async () => {
    const context = await bidding();
    await select(context, context.caloosa, 56_900_00);
    const { contractId } = await attach(context, "Caloosa Turf & Tree Co.", 56_900_00);

    expect(await referralFeesOf(services, context.associationId)).toEqual([]);
    expect((await getContract(database, context.associationId, contractId, clock.now()))!.referralFee).toBe(false);
  });

  it("opens none for an undone Selection of a referred Candidate", async () => {
    const context = await bidding();
    await select(context, context.palmetto, 54_200_00);
    await run(undoSelection, context.manager, {
      associationId: context.associationId,
      bidRequestId: context.bidRequestId,
      reason: "Palmetto withdrew before signing",
    });
    await select(context, context.caloosa, 56_900_00);
    await attach(context, "Caloosa Turf & Tree Co.", 56_900_00);

    expect(await referralFeesOf(services, context.associationId)).toEqual([]);
  });

  it("opens none for a renewal, nor for a re-bid the Incumbent wins", async () => {
    const context = await contracted();
    await run(renewContract, context.manager, {
      associationId: context.associationId,
      contractId: context.contractId,
      endsOn: day(759),
      signedOn: today(),
      firstYearValueCents: 58_000_00,
      thirtyDayCancellation: true,
      authorisingDirector: "Ruth Alvarez",
      signedFile: { uploadId: await upload(files, context.associationId, pdf("renewal"), "application/pdf"), fileName: "renewal.pdf" },
    });

    // A renewal's value is a new term's, not a correction: the fee stays as signed.
    const fees = await referralFeesOf(services, context.associationId);
    expect(fees).toEqual([expect.objectContaining({ id: context.feeId, firstYearValueCents: 54_200_00, valuesRecorded: 1 })]);

    // Nor does a correction after the renewal touch it: it corrects the renewed term.
    await run(correctContract, context.manager, {
      associationId: context.associationId,
      contractId: context.contractId,
      changes: { firstYearValueCents: 57_500_00 },
    });
    expect((await getReferralFee(services, context.feeId))!.firstYearValueCents).toBe(54_200_00);

    // The re-bid: Palmetto is now the Incumbent, and wins again.
    const rebid = await run(rebidContract, context.manager, {
      associationId: context.associationId,
      contractId: context.contractId,
      title: "Common-area landscape maintenance (re-bid)",
      scope: "Weekly mowing and annual mulch of all common areas.",
      bidDueOn: day(14),
      desiredStartOn: day(60),
      competitiveBidsRequired: "yes",
      scopeLines: ["Mowing, edging, blowing"],
    });
    const again = { ...context, bidRequestId: rebid.bidRequestId };
    await run(recordBid, context.manager, {
      associationId: context.associationId,
      bidRequestId: rebid.bidRequestId,
      candidateId: rebid.incumbentCandidateId,
      ...(await bid(context.associationId)),
    });
    await select(again, rebid.incumbentCandidateId, 59_000_00);
    const { contractId } = await attach(again, "Palmetto Edge Landscaping", 59_000_00);

    expect((await referralFeesOf(services, context.associationId)).map((fee) => fee.id)).toEqual([context.feeId]);
    expect((await getContract(database, context.associationId, contractId, clock.now()))!.referralFee).toBe(false);
  });
});

describe("recalculating while owed", () => {
  it("follows a correction of the first-year value while owed, and stops once invoiced", async () => {
    const { associationId, manager, contractId, feeId } = await contracted();

    // A correction of something else leaves it alone.
    await run(correctContract, manager, { associationId, contractId, changes: { subject: "Landscape maintenance" } });
    expect((await getReferralFee(services, feeId))!.values).toHaveLength(1);

    await run(correctContract, manager, { associationId, contractId, changes: { firstYearValueCents: 56_000_00 } });
    const recalculated = (await getReferralFee(services, feeId))!;
    expect(recalculated).toMatchObject({ status: "owed", firstYearValueCents: 56_000_00, valuesRecorded: 2 });
    expect(recalculated.values.map((value) => [value.contractVersion, value.firstYearValueCents, value.recordedByName])).toEqual([
      [1, 54_200_00, "Dana Manager"],
      [3, 56_000_00, "Dana Manager"],
    ]);
    expect(feeAmountCents(recalculated)).toBe(referralFeeCents(56_000_00, recalculated.rateBasisPoints));
    expect((await feeLog(feeId)).at(-1)).toMatchObject({
      command: "referral_fee.recalculate",
      actorName: "Dana Manager",
      detail: { firstYearValueCents: { from: 54_200_00, to: 56_000_00 }, contractVersion: 3 },
    });

    // The value can't be taken away: the fee is worked out from it (D-173).
    expect(
      await refusal(run(correctContract, manager, { associationId, contractId, changes: { firstYearValueCents: null } })),
    ).toBe("The first-year value is required for a Contract from a Bid Request.");

    await moveReferralFee(services, morgan, feeId, { to: "invoiced", invoicedOn: today(), reference: "INV-1042" });
    await run(correctContract, manager, { associationId, contractId, changes: { firstYearValueCents: 60_000_00 } });
    expect((await getReferralFee(services, feeId))!).toMatchObject({ status: "invoiced", firstYearValueCents: 56_000_00, valuesRecorded: 2 });
  });
});

describe("moving an entry", () => {
  it("moves owed to invoiced to paid, each logged with who moved it", async () => {
    const { feeId } = await contracted();

    expect(await refusal(moveReferralFee(services, morgan, feeId, { to: "paid", paidOn: today() }))).toBe(
      "Only an invoiced fee can be marked paid.",
    );
    expect(
      await refusal(moveReferralFee(services, morgan, feeId, { to: "invoiced", invoicedOn: day(1), reference: "INV-1" })),
    ).toBe("The invoice date can't be in the future.");
    expect(
      await refusal(moveReferralFee(services, morgan, feeId, { to: "invoiced", invoicedOn: day(-1), reference: "INV-1" })),
    ).toBe(`The invoice date can't be before the fee was owed, on ${today()}.`);

    await moveReferralFee(services, morgan, feeId, { to: "invoiced", invoicedOn: today(), reference: " INV-1043 " });
    expect(
      await refusal(moveReferralFee(services, morgan, feeId, { to: "invoiced", invoicedOn: today(), reference: "INV-2" })),
    ).toBe("Only an owed fee can be invoiced.");

    clock.advance(3 * 86_400_000);
    await moveReferralFee(services, morgan, feeId, { to: "paid", paidOn: today() });

    const paid = (await getReferralFee(services, feeId))!;
    expect(paid).toMatchObject({ status: "paid", invoicedOn: day(-3), invoiceReference: "INV-1043", paidOn: today() });
    expect(paid.moves.map((move) => [move.status, move.staffName])).toEqual([
      ["invoiced", "Morgan Staff"],
      ["paid", "Morgan Staff"],
    ]);
    expect(await refusal(moveReferralFee(services, morgan, feeId, { to: "written_off", reason: "Too late" }))).toBe(
      "Only an owed or invoiced fee can be Written off.",
    );
    expect((await feeLog(feeId)).map((entry) => [entry.command, entry.actorName])).toEqual([
      ["referral_fee.open", "Dana Manager"],
      ["referral_fee.invoice", "Morgan Staff"],
      ["referral_fee.pay", "Morgan Staff"],
    ]);
  });

  it("Writes off an owed fee with a reason, and nothing moves it after", async () => {
    const { feeId } = await contracted();

    expect(await refusal(moveReferralFee(services, morgan, feeId, { to: "written_off", reason: " " }))).toBe(
      "Say why the fee is being Written off.",
    );
    await moveReferralFee(services, morgan, feeId, { to: "written_off", reason: "Vendor ceased trading" });

    expect((await getReferralFee(services, feeId))!).toMatchObject({ status: "written_off", writeOffReason: "Vendor ceased trading" });
    expect(
      await refusal(moveReferralFee(services, morgan, feeId, { to: "invoiced", invoicedOn: today(), reference: "INV-3" })),
    ).toBe("Only an owed fee can be invoiced.");
    expect((await feeLog(feeId)).at(-1)).toMatchObject({
      command: "referral_fee.write_off",
      detail: { from: "owed", to: "written_off", reason: "Vendor ceased trading" },
    });
  });
});

describe("demo entries", () => {
  it("open for a demo Association, but stay out of the ledger, its totals and its export, and aren't moved", async () => {
    const real = await contracted();
    const demo = await contracted({ demo: true });

    const entry = (await getReferralFee(services, demo.feeId))!;
    expect(entry).toMatchObject({ demo: true, marketplaceId: "DEMO-0001", rateBasisPoints: 500, firstYearValueCents: 54_200_00 });
    // It shows with its demo Association, and only there.
    expect((await referralFeesOf(services, demo.associationId)).map((fee) => fee.id)).toEqual([demo.feeId]);

    const ledger = await listReferralFees(services);
    expect(ledger.map((fee) => fee.id)).toContain(real.feeId);
    expect(ledger.some((fee) => fee.demo)).toBe(false);
    // Totals leave it out even when handed it.
    expect(ledgerTotals([entry])).toMatchObject({ owed: { entries: 0, amountCents: 0 } });

    const { csv, fileName } = await exportReferralFees(services);
    expect(fileName).toBe(`referral-fees-${today()}.csv`);
    expect(csv).not.toContain("DEMO-0001");
    expect(csv.split("\r\n")[0]).toMatch(/^Owed since,Association,Bid Request,Vendor,Marketplace ID/);
    expect(csv.split("\r\n").length).toBe(ledger.length + 2);

    expect(await refusal(moveReferralFee(services, morgan, demo.feeId, { to: "written_off", reason: "Demo" }))).toBe(
      "Demo fee entries belong to the demo, so they aren't moved in the Staff Console.",
    );
  });
});
