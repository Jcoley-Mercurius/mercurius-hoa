import { randomUUID } from "node:crypto";

import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { listMercuriusActivity } from "@/server/associations/queries";
import { recordBid } from "@/server/bid-requests/bids";
import { rebidContract } from "@/server/bid-requests/commands";
import { undoSelection } from "@/server/bid-requests/selection";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { correctContract, renewContract } from "@/server/contracts/commands";
import { getContract } from "@/server/contracts/queries";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { feeAmountCents, ledgerTotals, referralFeeCents } from "@/server/referrals/fee";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import {
  exportReferralFees,
  getReferralFee,
  listReferralFees,
  moveReferralFee,
  referralFeesOf,
} from "@/server/staff-console/referral-fees";
import { createStaffServices, type SignedInStaff } from "@/server/staff-console/services";
import { fictionalStaff, pdf, publishTerms, referralFeeSteps } from "../support/referral-fee";
import { upload } from "./support";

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

afterAll(async () => {
  await database.close();
  await staffDatabase.close();
});

let morgan: SignedInStaff;
/** This run's terms in effect, which each real Vendor accepts before its Referral: 7.25% at first. */
let termsId: string;
const world = { database, files, mailer, clock, run, services };
const { today, day, bid, bidding, select, attach, openReferralFee: contracted } = referralFeeSteps(world, {
  staff: () => morgan,
  termsId: () => termsId,
});

beforeAll(async () => {
  morgan = await fictionalStaff(world);
  termsId = await publishTerms(world, morgan);
});

async function refusal(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(CommandRefused);
  return (error as CommandRefused).message;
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
    termsId = await publishTerms(world, morgan, {
      label: `Later terms ${randomUUID().slice(0, 8)}`,
      rate: "9",
      fileName: "later.pdf",
    });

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
