import { afterAll, describe, expect, it } from "vitest";

import { listAuditEntries } from "@/server/associations/queries";
import { recordBid, type BidForm } from "@/server/bid-requests/bids";
import { addCandidate, markNotConsidered, openBidRequest, setCandidateOutcome } from "@/server/bid-requests/commands";
import { writeComparisonNote } from "@/server/bid-requests/notes";
import { getBidComparison, getCandidateBids } from "@/server/bid-requests/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { createTestAssociation, invitedManager, STAFF, upload } from "./support";

/**
 * Ticket 09: the Bid Comparison as the Workspace reads it, and the Manager's
 * notes, one per Bid and one overall, each labelled with the Manager who wrote
 * it (D-045, D-053). A note never makes a new version of the Vendor's Bid.
 */

const database = createDatabase();
// R: Monday 16 November 2026, 2:00 pm EST. Bids are due the day before.
const R = new Date("2026-11-16T19:00:00Z");
const clock = new FakeClock(R);
const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

function aBid(amountCents: number, receivedOn = "2026-11-04"): Omit<BidForm, "uploadId"> {
  return {
    receivedOn,
    channel: "email",
    amountCents,
    priceBasis: "per_year",
    thirtyDayCancellation: "yes",
    generalLiability: "on_file",
    workersComp: "on_file",
    scopeLines: [],
  };
}

/** A Bid Request with five Candidates: two Bids, one declined, one awaiting, one Not considered. */
async function landscape() {
  clock.set(R);
  const { associationId } = await createTestAssociation(run);
  const dana = await invitedManager({ run, mailer }, associationId, "Dana Whitfield");
  const sam = await invitedManager({ run, mailer }, associationId, "Sam Egret");
  const { bidRequestId } = await run(openBidRequest, dana, {
    associationId,
    title: "Common-area landscape maintenance, 2027",
    scope: "Weekly mowing and annual mulch of all common areas.",
    bidDueOn: "2026-11-15",
    competitiveBidsRequired: "yes",
    scopeLines: ["Mowing, edging, blowing", "Annual mulch"],
  });
  const ids: Record<string, string> = {};
  for (const [businessName, source] of [
    ["Gulfline Grounds LLC", "incumbent"],
    ["Caloosa Turf & Tree Co.", "manager"],
    ["Sunrise Lawn Care", "manager"],
    ["Big Cypress Grounds", "manager"],
    ["Anchor Grounds", "manager"],
  ] as const) {
    ({ candidateId: ids[businessName] } = await run(addCandidate, dana, { associationId, bidRequestId, source, businessName }));
  }
  for (const [name, amount] of [
    ["Gulfline Grounds LLC", 58_800_00],
    ["Caloosa Turf & Tree Co.", 54_600_00],
    ["Anchor Grounds", 40_000_00],
  ] as const) {
    await run(recordBid, dana, {
      associationId,
      bidRequestId,
      candidateId: ids[name]!,
      uploadId: await upload(files, associationId, pdf(name), "application/pdf"),
      ...aBid(amount),
    });
  }
  await run(setCandidateOutcome, dana, { associationId, bidRequestId, candidateId: ids["Sunrise Lawn Care"]!, outcome: "declined" });
  await run(markNotConsidered, dana, {
    associationId,
    bidRequestId,
    candidateId: ids["Anchor Grounds"]!,
    reason: "No workers' compensation cover",
  });
  return { associationId, bidRequestId, dana, sam, ids };
}

const comparisonOf = (associationId: string, bidRequestId: string, now = clock.now()) =>
  getBidComparison(database, associationId, bidRequestId, now).then((found) => found!);

const noteRow = (rows: { key: string; cells: unknown[] }[]) => rows.find((row) => row.key === "managerNote")!.cells;

// Each test sets up two Managers, five Candidates and three uploaded Bids.
describe("the Bid Comparison", { timeout: 30_000 }, () => {
  it("lays out the Bids alphabetically, stamped open as of today, with Candidates without a Bid below", async () => {
    const { associationId, bidRequestId } = await landscape();
    const { bidRequest, comparison } = await comparisonOf(associationId, bidRequestId);

    expect(bidRequest).toMatchObject({ title: "Common-area landscape maintenance, 2027", state: "open" });
    expect(comparison.stamp).toBe("Bidding open as of November 16, 2026");
    // Caloosa was added after Gulfline and is cheaper; neither changes the order.
    expect(comparison.vendors.map((v) => [v.businessName, v.source])).toEqual([
      ["Caloosa Turf & Tree Co.", "Added by the Manager"],
      ["Gulfline Grounds LLC", "Incumbent"],
    ]);
    expect(comparison.scopeRows.map((row) => row.label)).toEqual(["1. Mowing, edging, blowing", "2. Annual mulch"]);
    expect(comparison.summaryRows.find((row) => row.key === "amount")!.cells.map((c) => c.lines[0])).toEqual([
      "$54,600 per year",
      "$58,800 per year",
    ]);
    expect(comparison.withoutBids.map((c) => [c.businessName, c.response])).toEqual([
      ["Big Cypress Grounds", "Awaiting"],
      ["Sunrise Lawn Care", "Declined"],
    ]);
    // Not considered, though it has the lowest price (D-110).
    expect(JSON.stringify(comparison)).not.toContain("Anchor Grounds");
  });

  it("is stamped with the date in the Association's time zone, not UTC", async () => {
    const { associationId, bidRequestId } = await landscape();
    // 11:30 pm EST on 16 November is already 17 November in UTC.
    const lateEvening = new Date("2026-11-17T04:30:00Z");
    expect((await comparisonOf(associationId, bidRequestId, lateEvening)).comparison.stamp).toBe(
      "Bidding open as of November 16, 2026",
    );
  });

  it("is only for its own Association", async () => {
    const { bidRequestId } = await landscape();
    const { associationId: other } = await createTestAssociation(run);
    expect(await getBidComparison(database, other, bidRequestId, R)).toBeNull();
  });
});

describe("the Manager's notes", { timeout: 30_000 }, () => {
  it("labels a Bid's note with the Manager who wrote it, and the overall note with theirs", async () => {
    const { associationId, bidRequestId, dana, sam, ids } = await landscape();
    const gulfline = ids["Gulfline Grounds LLC"]!;

    await run(writeComparisonNote, dana, {
      associationId,
      bidRequestId,
      candidateId: gulfline,
      note: "  Incumbent since 2023; crews have been reliable.  ",
    });
    clock.set(new Date(R.getTime() + 60_000));
    await run(writeComparisonNote, sam, { associationId, bidRequestId, note: "Big Cypress says a Bid is coming." });

    const { comparison, bidNotes } = await comparisonOf(associationId, bidRequestId);
    expect(noteRow(comparison.summaryRows)).toEqual([
      { lines: ["No note"], flags: [] },
      { lines: ["Incumbent since 2023; crews have been reliable."], flags: [], writtenBy: "Dana Whitfield" },
    ]);
    expect(comparison.overallNote).toEqual({
      text: "Big Cypress says a Bid is coming.",
      writtenBy: "Sam Egret",
      writtenAt: new Date(R.getTime() + 60_000),
    });
    expect(bidNotes.get(gulfline)?.writtenBy).toBe("Dana Whitfield");

    // The Bid's own page shows the same note.
    const bids = await getCandidateBids(database, associationId, bidRequestId, gulfline);
    expect(bids?.note).toMatchObject({ text: "Incumbent since 2023; crews have been reliable.", writtenBy: "Dana Whitfield" });
  });

  it("credits a changed note to the Manager who changed it, keeps every wording, and can clear it", async () => {
    const { associationId, bidRequestId, dana, sam, ids } = await landscape();
    const caloosa = ids["Caloosa Turf & Tree Co."]!;

    await run(writeComparisonNote, dana, { associationId, bidRequestId, candidateId: caloosa, note: "First wording." });
    clock.set(new Date(R.getTime() + 60_000));
    await run(writeComparisonNote, sam, { associationId, bidRequestId, candidateId: caloosa, note: "Second wording." });
    expect((await comparisonOf(associationId, bidRequestId)).bidNotes.get(caloosa)).toMatchObject({
      text: "Second wording.",
      writtenBy: "Sam Egret",
    });

    clock.set(new Date(R.getTime() + 120_000));
    await run(writeComparisonNote, dana, { associationId, bidRequestId, candidateId: caloosa, note: "   " });
    const { comparison, bidNotes } = await comparisonOf(associationId, bidRequestId);
    expect(bidNotes.has(caloosa)).toBe(false);
    expect(noteRow(comparison.summaryRows)[0]).toEqual({ lines: ["No note"], flags: [] });

    // Insert-only: every wording, and the clearing, is kept (D-122).
    const kept = await database.inAssociation(associationId, (tx) =>
      tx
        .selectFrom("bidComparisonNote")
        .select(["body", "writtenByName"])
        .where("candidateId", "=", caloosa)
        .orderBy("sequence")
        .execute(),
    );
    expect(kept).toEqual([
      { body: "First wording.", writtenByName: "Dana Whitfield" },
      { body: "Second wording.", writtenByName: "Sam Egret" },
      { body: null, writtenByName: "Dana Whitfield" },
    ]);

    const audit = (await listAuditEntries(database, associationId)).filter((e) => e.command === "bid_request.write_note");
    expect(audit.map((e) => [e.actor.name, e.detail])).toEqual([
      [
        "Dana Whitfield",
        expect.objectContaining({ on: { candidateId: caloosa, businessName: "Caloosa Turf & Tree Co." }, from: null, to: "First wording." }),
      ],
      ["Sam Egret", expect.objectContaining({ from: "First wording.", to: "Second wording." })],
      ["Dana Whitfield", expect.objectContaining({ from: "Second wording.", to: null })],
    ]);
  });

  it("never makes a new version of the Bid", async () => {
    const { associationId, bidRequestId, dana, ids } = await landscape();
    const gulfline = ids["Gulfline Grounds LLC"]!;
    await run(writeComparisonNote, dana, { associationId, bidRequestId, candidateId: gulfline, note: "A note." });
    await run(writeComparisonNote, dana, { associationId, bidRequestId, candidateId: gulfline, note: "Another." });
    const bids = await getCandidateBids(database, associationId, bidRequestId, gulfline);
    expect(bids?.versions).toHaveLength(1);
    expect(bids?.versions[0]).toMatchObject({ version: 1, possibleDuplicateOf: null });
  });

  it.each<[string, (ids: Record<string, string>) => { candidateId?: string; note: string }, string]>([
    [
      "a note on a Candidate with no Bid",
      (ids) => ({ candidateId: ids["Big Cypress Grounds"], note: "Chased twice." }),
      "There is no Bid from Big Cypress Grounds to note yet. Record its Bid first.",
    ],
    ["clearing a note that isn't there", () => ({ note: "" }), "There is no note to clear."],
  ])("refuses %s", async (_case, given, problem) => {
    const { associationId, bidRequestId, dana, ids } = await landscape();
    await expect(run(writeComparisonNote, dana, { associationId, bidRequestId, ...given(ids) })).rejects.toThrow(
      new CommandRefused("bid_request.write_note", problem),
    );
  });

  it("refuses the same wording again, a Candidate from another Bid Request, and Mercurius Staff", async () => {
    const { associationId, bidRequestId, dana, ids } = await landscape();
    await run(writeComparisonNote, dana, { associationId, bidRequestId, note: "Overall." });
    await expect(run(writeComparisonNote, dana, { associationId, bidRequestId, note: " Overall. " })).rejects.toThrow(
      "Nothing would change.",
    );

    const other = await run(openBidRequest, dana, {
      associationId,
      title: "Pool resurfacing",
      scope: "Resurface the pool.",
      bidDueOn: "2026-12-15",
      competitiveBidsRequired: "no",
      scopeLines: ["Resurfacing"],
    });
    await expect(
      run(writeComparisonNote, dana, {
        associationId,
        bidRequestId: other.bidRequestId,
        candidateId: ids["Gulfline Grounds LLC"],
        note: "Wrong request.",
      }),
    ).rejects.toThrow("That Candidate is not on this Bid Request.");

    // Only a Manager writes the Manager's notes; Mercurius Staff never see the comparison (ADR-0001).
    await expect(run(writeComparisonNote, STAFF, { associationId, bidRequestId, note: "Staff." })).rejects.toThrow();
  });
});
