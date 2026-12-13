import { afterAll, describe, expect, it } from "vitest";

import { editAssociationRecord, recordBudget } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import {
  addCandidate,
  addScopeLine,
  editBidRequest,
  editScopeLine,
  markNotConsidered,
  moveScopeLine,
  openBidRequest,
  removeScopeLine,
  setCandidateOutcome,
  type ManualOutcome,
} from "@/server/bid-requests/commands";
import { competitiveBidsFigureNow, getBidRequest, listBidRequests } from "@/server/bid-requests/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import { createTestAssociation, invitedManager } from "./support";

/**
 * Ticket 07: a Manager opens a Bid Request with Scope Lines and Candidates
 * (D-021, D-042, D-043, D-051, D-110). It is Open; its Scope Lines are edited
 * while Open; Candidates show their source; outcomes are tracked; a Candidate can
 * be marked Not considered with a reason; and the 10% figure comes from the
 * current fiscal year's budget and is only shown (L-4).
 */

const database = createDatabase();
// R: Monday 16 November 2026, 2:00 pm EST.
const R = new Date("2026-11-16T19:00:00Z");
const clock = new FakeClock(R);
const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock, mailer });

afterAll(() => database.close());

const LANDSCAPE = {
  title: "Common-area landscape maintenance, 2027",
  scope: "Weekly mowing, edging and blowing of all common areas; shrub and hedge trimming; annual mulch.",
  bidDueOn: "2026-12-15",
  desiredStartOn: "2027-01-16",
  incumbentContractEndsOn: "2027-01-15",
  competitiveBidsRequired: "yes" as const,
};
const LINES = ["Mowing, edging, blowing", "Shrub and hedge trimming", "Annual mulch"];

async function association() {
  clock.set(R);
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Test Manager");
  return { associationId, manager };
}

async function opened(associationId: string, manager: Actor, lines = LINES) {
  const { bidRequestId, scopeLineIds } = await run(openBidRequest, manager, {
    associationId,
    ...LANDSCAPE,
    scopeLines: lines,
  });
  return { bidRequestId, scopeLineIds };
}

const detail = (associationId: string, bidRequestId: string) =>
  getBidRequest(database, associationId, bidRequestId, clock.now()).then((found) => found!);

const lines = async (associationId: string, bidRequestId: string) =>
  (await detail(associationId, bidRequestId)).scopeLines.map((line) => [line.position, line.description]);

describe("opening a Bid Request", () => {
  it("records it Open, with its details and Scope Lines in order, and audits who opened it", async () => {
    const { associationId, manager } = await association();
    const { bidRequestId } = await run(openBidRequest, manager, {
      associationId,
      ...LANDSCAPE,
      // Blank lines and stray spaces from a pasted list are dropped.
      scopeLines: ["  Mowing, edging, blowing ", "", "Shrub and hedge trimming", "   ", "Annual mulch"],
    });

    expect(await detail(associationId, bidRequestId)).toMatchObject({
      state: "open",
      createdAt: R,
      ...LANDSCAPE,
      scopeLines: [
        { position: 1, description: "Mowing, edging, blowing" },
        { position: 2, description: "Shrub and hedge trimming" },
        { position: 3, description: "Annual mulch" },
      ],
      candidates: [],
    });
    expect(await listBidRequests(database, associationId)).toEqual([
      { id: bidRequestId, createdAt: R, state: "open", title: LANDSCAPE.title, bidDueOn: "2026-12-15", candidateCount: 0, bidListAwaitsPublish: false },
    ]);

    const entry = (await listAuditEntries(database, associationId)).find((e) => e.command === "bid_request.open");
    expect(entry).toMatchObject({ actor: { name: "Test Manager" }, occurredAt: R });
    expect(entry?.detail).toMatchObject({ bidRequestId, ...LANDSCAPE, scopeLines: LINES });
  });

  it("needs only the bid due date among the dates", async () => {
    const { associationId, manager } = await association();
    const { bidRequestId } = await run(openBidRequest, manager, {
      associationId,
      title: "Pool resurfacing",
      scope: "Resurface the main pool.",
      bidDueOn: "2026-12-01",
      desiredStartOn: "",
      incumbentContractEndsOn: null,
      competitiveBidsRequired: "unsure",
      scopeLines: ["Resurfacing"],
    });
    expect(await detail(associationId, bidRequestId)).toMatchObject({
      desiredStartOn: null,
      incumbentContractEndsOn: null,
      competitiveBidsRequired: "unsure",
    });
  });

  it.each([
    [{ title: " " }, "The title is required."],
    [{ scope: "" }, "The scope is required."],
    [{ bidDueOn: "" }, "The bid due date is required."],
    [{ bidDueOn: "2026-02-30" }, "The bid due date must be a date such as 2026-12-15."],
    [{ desiredStartOn: "next spring" }, "The desired start date must be a date such as 2026-12-15."],
    [{ incumbentContractEndsOn: "15/01/2027" }, "The Incumbent's contract end date must be a date such as 2026-12-15."],
    [{ competitiveBidsRequired: "" }, "Answer “Competitive Bids required?”: yes, no or unsure."],
    [{ scopeLines: ["", "  "] }, "Write at least one Scope Line. Each Bid is marked against them."],
  ])("refuses %j", async (change, message) => {
    const { associationId, manager } = await association();
    await expect(
      run(openBidRequest, manager, { associationId, ...LANDSCAPE, scopeLines: LINES, ...(change as object) }),
    ).rejects.toThrow(new CommandRefused("bid_request.open", message));
    expect(await listBidRequests(database, associationId)).toEqual([]);
  });

  it("is refused to a Manager of another Association", async () => {
    const { associationId } = await association();
    const { manager: stranger } = await association();
    await expect(run(openBidRequest, stranger, { associationId, ...LANDSCAPE, scopeLines: LINES })).rejects.toThrow(
      "Test Manager is not a Manager of this Association.",
    );
  });

  it("edits its details while Open, auditing what changed", async () => {
    const { associationId, manager } = await association();
    const { bidRequestId } = await opened(associationId, manager);
    await run(editBidRequest, manager, {
      associationId,
      bidRequestId,
      changes: { bidDueOn: "2026-12-18", competitiveBidsRequired: "unsure" },
    });
    expect(await detail(associationId, bidRequestId)).toMatchObject({ bidDueOn: "2026-12-18", competitiveBidsRequired: "unsure" });
    const entry = (await listAuditEntries(database, associationId)).find((e) => e.command === "bid_request.edit");
    expect(entry?.detail).toEqual({
      bidRequestId,
      changes: {
        bidDueOn: { from: "2026-12-15", to: "2026-12-18" },
        competitiveBidsRequired: { from: "yes", to: "unsure" },
      },
    });

    await expect(
      run(editBidRequest, manager, { associationId, bidRequestId, changes: { bidDueOn: "2026-12-18" } }),
    ).rejects.toThrow("Nothing would change.");
  });
});

describe("Scope Lines while Open (D-051)", () => {
  it("adds, rewords, reorders and removes lines, keeping the list numbered", async () => {
    const { associationId, manager } = await association();
    const { bidRequestId, scopeLineIds } = await opened(associationId, manager);
    const [mowing, , mulch] = scopeLineIds;
    const ids = { associationId, bidRequestId };

    const { scopeLineId: debris } = await run(addScopeLine, manager, { ...ids, description: "Debris removal" });
    await run(editScopeLine, manager, { ...ids, scopeLineId: mulch!, description: "Annual mulch of all beds" });
    await run(moveScopeLine, manager, { ...ids, scopeLineId: debris, direction: "up" });
    await run(removeScopeLine, manager, { ...ids, scopeLineId: mowing! });

    expect(await lines(associationId, bidRequestId)).toEqual([
      [1, "Shrub and hedge trimming"],
      [2, "Debris removal"],
      [3, "Annual mulch of all beds"],
    ]);
    const audit = (await listAuditEntries(database, associationId)).filter((e) => e.command.includes("scope_line"));
    expect(audit.map((e) => e.command)).toEqual([
      "bid_request.add_scope_line",
      "bid_request.edit_scope_line",
      "bid_request.move_scope_line",
      "bid_request.remove_scope_line",
    ]);
    expect(audit[3]?.detail).toEqual({ bidRequestId, scopeLineId: mowing, position: 1, description: "Mowing, edging, blowing" });
  });

  it("refuses moving past either end, an empty line, a line no longer listed and taking off the last one", async () => {
    const { associationId, manager } = await association();
    const { bidRequestId, scopeLineIds } = await opened(associationId, manager, ["Mowing", "Mulch"]);
    const [mowing, mulch] = scopeLineIds as [string, string];
    const ids = { associationId, bidRequestId };

    await expect(run(moveScopeLine, manager, { ...ids, scopeLineId: mowing, direction: "up" })).rejects.toThrow(
      '"Mowing" is already first.',
    );
    await expect(run(moveScopeLine, manager, { ...ids, scopeLineId: mulch, direction: "down" })).rejects.toThrow(
      '"Mulch" is already last.',
    );
    await expect(run(addScopeLine, manager, { ...ids, description: "  " })).rejects.toThrow("The Scope Line is required.");
    await expect(run(editScopeLine, manager, { ...ids, scopeLineId: mulch, description: "Mulch" })).rejects.toThrow(
      "Nothing would change.",
    );

    await run(removeScopeLine, manager, { ...ids, scopeLineId: mowing });
    await expect(run(editScopeLine, manager, { ...ids, scopeLineId: mowing, description: "Mowing" })).rejects.toThrow(
      "That Scope Line is not on this Bid Request.",
    );
    await expect(run(removeScopeLine, manager, { ...ids, scopeLineId: mulch })).rejects.toThrow(
      "A Bid Request keeps at least one Scope Line. Add its replacement first.",
    );
    expect(await lines(associationId, bidRequestId)).toEqual([[1, "Mulch"]]);
  });

  it("won't touch another Bid Request's line", async () => {
    const { associationId, manager } = await association();
    const first = await opened(associationId, manager);
    const second = await opened(associationId, manager);
    await expect(
      run(editScopeLine, manager, {
        associationId,
        bidRequestId: second.bidRequestId,
        scopeLineId: first.scopeLineIds[0]!,
        description: "Moved across",
      }),
    ).rejects.toThrow("That Scope Line is not on this Bid Request.");
  });
});

describe("Candidates (D-021, D-043, D-110)", () => {
  it("adds the Manager's own contacts and the Incumbent, each showing its source, awaiting", async () => {
    const { associationId, manager } = await association();
    const { bidRequestId } = await opened(associationId, manager);
    const ids = { associationId, bidRequestId };

    clock.set(new Date(R.getTime() + 60_000));
    await run(addCandidate, manager, {
      ...ids,
      source: "manager",
      businessName: " Caloosa Turf & Tree Co. ",
      contactName: "Rosa Diaz",
      email: " Bids@Caloosaturf.Example.com ",
      phone: "(239) 555-0171",
    });
    await run(addCandidate, manager, { ...ids, source: "incumbent", businessName: "Gulfline Grounds LLC" });

    const { candidates, candidateCount } = await detail(associationId, bidRequestId);
    expect(candidateCount).toBe(2);
    expect(candidates).toEqual([
      {
        id: expect.any(String),
        addedAt: new Date(R.getTime() + 60_000),
        source: "manager",
        businessName: "Caloosa Turf & Tree Co.",
        contactName: "Rosa Diaz",
        email: "bids@caloosaturf.example.com",
        phone: "(239) 555-0171",
        outcome: "awaiting",
        declinedReason: null,
        notConsidered: null,
        // Added by the Manager, so no Referral (ticket 36).
        referral: null,
        // No Bid until one is recorded (ticket 08).
        bid: null,
      },
      expect.objectContaining({ source: "incumbent", businessName: "Gulfline Grounds LLC", contactName: null, outcome: "awaiting" }),
    ]);
    const entry = (await listAuditEntries(database, associationId)).find((e) => e.command === "bid_request.add_candidate");
    expect(entry?.detail).toMatchObject({ bidRequestId, source: "manager", businessName: "Caloosa Turf & Tree Co." });
  });

  it("refuses a second Incumbent, the same Vendor twice, a bad e-mail address and a missing name", async () => {
    const { associationId, manager } = await association();
    const { bidRequestId } = await opened(associationId, manager);
    const ids = { associationId, bidRequestId };
    await run(addCandidate, manager, { ...ids, source: "incumbent", businessName: "Gulfline Grounds LLC" });

    await expect(run(addCandidate, manager, { ...ids, source: "incumbent", businessName: "Other Grounds" })).rejects.toThrow(
      "Gulfline Grounds LLC is already the Incumbent on this Bid Request.",
    );
    await expect(run(addCandidate, manager, { ...ids, source: "manager", businessName: "gulfline  grounds llc" })).rejects.toThrow(
      "Gulfline Grounds LLC is already a Candidate on this Bid Request.",
    );
    await expect(
      run(addCandidate, manager, { ...ids, source: "manager", businessName: "Big Cypress Grounds", email: "office at bigcypress" }),
    ).rejects.toThrow("The e-mail address must be an address such as bids@example.com.");
    await expect(run(addCandidate, manager, { ...ids, source: "manager", businessName: "" })).rejects.toThrow(
      "The business name is required.",
    );
    await expect(
      run(addCandidate, manager, { ...ids, source: "referral" as "manager", businessName: "Palmetto Edge Landscaping Inc." }),
    ).rejects.toThrow("A Candidate the Manager adds is from their own contacts or the Incumbent.");

    expect((await detail(associationId, bidRequestId)).candidateCount).toBe(1);
  });

  it("matches the same Vendor by D-193's rule, naming the Candidate it matched (D-243)", async () => {
    const { associationId, manager } = await association();
    const { bidRequestId } = await opened(associationId, manager);
    const ids = { associationId, bidRequestId };
    await run(addCandidate, manager, { ...ids, source: "manager", businessName: "Palmetto Edge" });

    await expect(run(addCandidate, manager, { ...ids, source: "manager", businessName: "The Palmetto Edge, LLC" })).rejects.toThrow(
      "Palmetto Edge is already a Candidate on this Bid Request.",
    );
    // No e-mail or phone to match on, and a name of its own.
    await run(addCandidate, manager, { ...ids, source: "manager", businessName: "Palmetto Edge Landscaping" });

    expect((await detail(associationId, bidRequestId)).candidates.map((c) => c.businessName).sort()).toEqual([
      "Palmetto Edge",
      "Palmetto Edge Landscaping",
    ]);
  });

  it("tracks each Candidate's outcome, with Bid received left to recording the Bid", async () => {
    const { associationId, manager } = await association();
    const { bidRequestId } = await opened(associationId, manager);
    const ids = { associationId, bidRequestId };
    const { candidateId } = await run(addCandidate, manager, { ...ids, source: "manager", businessName: "Sunrise Lawn Pros" });
    const outcome = async () => (await detail(associationId, bidRequestId)).candidates[0]?.outcome;

    await run(setCandidateOutcome, manager, { ...ids, candidateId, outcome: "declined" });
    expect(await outcome()).toBe("declined");
    await run(setCandidateOutcome, manager, { ...ids, candidateId, outcome: "no_response" });
    expect(await outcome()).toBe("no_response");
    await run(setCandidateOutcome, manager, { ...ids, candidateId, outcome: "awaiting" });
    expect(await outcome()).toBe("awaiting");

    await expect(
      run(setCandidateOutcome, manager, { ...ids, candidateId, outcome: "bid_received" as ManualOutcome }),
    ).rejects.toThrow("A Candidate's outcome becomes Bid received when its Bid is recorded.");
    await expect(run(setCandidateOutcome, manager, { ...ids, candidateId, outcome: "awaiting" })).rejects.toThrow(
      "Nothing would change.",
    );

    const audit = (await listAuditEntries(database, associationId)).filter((e) => e.command === "bid_request.set_candidate_outcome");
    expect(audit.map((e) => e.detail)).toEqual([
      { bidRequestId, candidateId, from: "awaiting", to: "declined" },
      { bidRequestId, candidateId, from: "declined", to: "no_response" },
      { bidRequestId, candidateId, from: "no_response", to: "awaiting" },
    ]);
  });

  it("keeps the reason a declined Candidate gave, and clears it when the outcome moves away (D-242)", async () => {
    const { associationId, manager } = await association();
    const { bidRequestId } = await opened(associationId, manager);
    const ids = { associationId, bidRequestId };
    const { candidateId } = await run(addCandidate, manager, { ...ids, source: "manager", businessName: "Sunrise Lawn Pros" });
    const sunrise = async () => {
      const [candidate] = (await detail(associationId, bidRequestId)).candidates;
      return [candidate?.outcome, candidate?.declinedReason];
    };

    await run(setCandidateOutcome, manager, { ...ids, candidateId, outcome: "declined", reason: "  Fully booked  " });
    expect(await sunrise()).toEqual(["declined", "Fully booked"]);
    // Changing only the reason is a change.
    await run(setCandidateOutcome, manager, { ...ids, candidateId, outcome: "declined", reason: "Fully booked for next year" });
    expect(await sunrise()).toEqual(["declined", "Fully booked for next year"]);
    await expect(
      run(setCandidateOutcome, manager, { ...ids, candidateId, outcome: "declined", reason: "Fully booked for next year" }),
    ).rejects.toThrow("Nothing would change.");
    await run(setCandidateOutcome, manager, { ...ids, candidateId, outcome: "awaiting" });
    expect(await sunrise()).toEqual(["awaiting", null]);

    await expect(
      run(setCandidateOutcome, manager, { ...ids, candidateId, outcome: "no_response", reason: "Never called back" }),
    ).rejects.toThrow("Only a declined Candidate carries a reason.");
    expect(await sunrise()).toEqual(["awaiting", null]);
    // Blank is no reason at all.
    await run(setCandidateOutcome, manager, { ...ids, candidateId, outcome: "declined", reason: "   " });
    expect(await sunrise()).toEqual(["declined", null]);

    const audit = (await listAuditEntries(database, associationId)).filter((e) => e.command === "bid_request.set_candidate_outcome");
    expect(audit.map((e) => e.detail)).toEqual([
      { bidRequestId, candidateId, from: "awaiting", to: "declined", reason: { from: null, to: "Fully booked" } },
      { bidRequestId, candidateId, from: "declined", to: "declined", reason: { from: "Fully booked", to: "Fully booked for next year" } },
      { bidRequestId, candidateId, from: "declined", to: "awaiting", reason: { from: "Fully booked for next year", to: null } },
      { bidRequestId, candidateId, from: "awaiting", to: "declined" },
    ]);
  });

  it("marks a Candidate Not considered with a reason, keeping it on the Bid Request", async () => {
    const { associationId, manager } = await association();
    const { bidRequestId } = await opened(associationId, manager);
    const ids = { associationId, bidRequestId };
    const { candidateId } = await run(addCandidate, manager, { ...ids, source: "manager", businessName: "Big Cypress Grounds" });

    await expect(run(markNotConsidered, manager, { ...ids, candidateId, reason: "  " })).rejects.toThrow(
      "Give the reason Big Cypress Grounds is not considered.",
    );

    clock.set(new Date(R.getTime() + 3_600_000));
    await run(markNotConsidered, manager, { ...ids, candidateId, reason: "No workers' compensation cover." });
    expect((await detail(associationId, bidRequestId)).candidates).toEqual([
      expect.objectContaining({
        businessName: "Big Cypress Grounds",
        outcome: "awaiting",
        notConsidered: { at: new Date(R.getTime() + 3_600_000), reason: "No workers' compensation cover." },
      }),
    ]);
    await expect(run(markNotConsidered, manager, { ...ids, candidateId, reason: "Again" })).rejects.toThrow(
      "Big Cypress Grounds is already marked Not considered.",
    );
    const entry = (await listAuditEntries(database, associationId)).find((e) => e.command === "bid_request.mark_not_considered");
    expect(entry?.detail).toEqual({ bidRequestId, candidateId, reason: "No workers' compensation cover." });
  });

  it("won't act on a Candidate through another Bid Request", async () => {
    const { associationId, manager } = await association();
    const first = await opened(associationId, manager);
    const second = await opened(associationId, manager);
    const { candidateId } = await run(addCandidate, manager, {
      associationId,
      bidRequestId: first.bidRequestId,
      source: "manager",
      businessName: "Caloosa Turf & Tree Co.",
    });
    await expect(
      run(setCandidateOutcome, manager, { associationId, bidRequestId: second.bidRequestId, candidateId, outcome: "declined" }),
    ).rejects.toThrow("That Candidate is not on this Bid Request.");
  });
});

describe("the 10% figure (D-042, L-4)", () => {
  it("is 10% of the current fiscal year's budget as last recorded, and is only shown", async () => {
    const { associationId, manager } = await association();
    await run(recordBudget, manager, { associationId, fiscalYear: 2025, amountCents: 398_500_00 });
    await run(recordBudget, manager, { associationId, fiscalYear: 2026, amountCents: 400_000_00 });
    // A corrected figure is a new row; the latest counts.
    await run(recordBudget, manager, { associationId, fiscalYear: 2026, amountCents: 412_000_00 });
    await run(recordBudget, manager, { associationId, fiscalYear: 2027, amountCents: 430_000_00 });

    // Answering "no" for work well above the figure is the Manager's call (L-4): nothing checks it.
    const { bidRequestId } = await run(openBidRequest, manager, {
      associationId,
      ...LANDSCAPE,
      competitiveBidsRequired: "no",
      scopeLines: LINES,
    });
    expect((await detail(associationId, bidRequestId)).competitiveBids).toEqual({
      fiscalYear: 2026,
      governingChapter: "720",
      percent: 10,
      budgetCents: 412_000_00,
      thresholdCents: 41_200_00,
    });

    // From 1 January 2027 in the Association's time zone, the figure follows the new year's budget.
    clock.set(new Date("2027-01-01T05:00:00Z"));
    expect(await competitiveBidsFigureNow(database, associationId, clock.now())).toEqual({
      fiscalYear: 2027,
      governingChapter: "720",
      percent: 10,
      budgetCents: 430_000_00,
      thresholdCents: 43_000_00,
    });
  });

  it("follows a fiscal year that starts mid-year, and says when no budget is on file", async () => {
    const { associationId, manager } = await association();
    await run(editAssociationRecord, manager, { associationId, changes: { fiscalYearStartMonth: 7 } });
    await run(recordBudget, manager, { associationId, fiscalYear: 2025, amountCents: 250_000_05 });

    // November 2026 falls in fiscal year 2026 (July 2026 to June 2027), which has no budget yet.
    expect(await competitiveBidsFigureNow(database, associationId, R)).toEqual({
      fiscalYear: 2026,
      governingChapter: "720",
      percent: 10,
      budgetCents: null,
      thresholdCents: null,
    });
    // June 2026 falls in fiscal year 2025; 10% rounds to the nearest cent.
    expect(await competitiveBidsFigureNow(database, associationId, new Date("2026-06-15T16:00:00Z"))).toEqual({
      fiscalYear: 2025,
      governingChapter: "720",
      percent: 10,
      budgetCents: 250_000_05,
      thresholdCents: 25_000_01,
    });
  });
});
