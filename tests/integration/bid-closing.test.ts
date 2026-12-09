import { afterAll, describe, expect, it } from "vitest";

import { listAuditEntries } from "@/server/associations/queries";
import { recordBid, type BidForm } from "@/server/bid-requests/bids";
import { cancelBidRequest, closeBidding, reopenBidding } from "@/server/bid-requests/closing";
import {
  addCandidate,
  addScopeLine,
  editBidRequest,
  markNotConsidered,
  openBidRequest,
  setCandidateOutcome,
} from "@/server/bid-requests/commands";
import { getBidComparison, getBidRequest } from "@/server/bid-requests/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 10: the Bid Request past Open (D-044 to D-046). The Manager closes
 * bidding with a close date and a typed authorising director; the app prompts
 * after the due date but never closes by itself. Closing turns awaiting
 * Candidates into no response, stops new Candidates and Bids, locks the Scope
 * Lines and prepares the Bid List. Reopening is a recorded event; a Bid corrected
 * after close is a new version and a new Bid List version; cancelling closes
 * bidding and still prepares a Bid List when there are Bids.
 */

const database = createDatabase();
// Opened Tuesday 10 November 2026, 10:00 am EST; Bids due Sunday 15 November.
const OPENED = new Date("2026-11-10T15:00:00Z");
// Saturday 14 November 2026, 10:00 am EST: the Bids are in.
const BIDS_IN = new Date("2026-11-14T15:00:00Z");
// Tuesday 17 November 2026, 10:00 am EST.
const AFTER_DUE = new Date("2026-11-17T15:00:00Z");
const clock = new FakeClock(OPENED);
const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

function bidForm(scopeLineIds: string[], overrides: Partial<BidForm> = {}): Omit<BidForm, "uploadId"> {
  return {
    receivedOn: "2026-11-12",
    channel: "email",
    amountCents: 58_800_00,
    priceBasis: "per_year",
    thirtyDayCancellation: "yes",
    generalLiability: "on_file",
    workersComp: "on_file",
    scopeLines: scopeLineIds.map((scopeLineId) => ({ scopeLineId, mark: "included" as const })),
    ...overrides,
  };
}

/**
 * An Open Bid Request with one Candidate of each kind the Bid List treats
 * differently: two with Bids, one declined, one still awaiting, and one with a
 * Bid marked Not considered.
 */
async function bidRequest() {
  clock.set(OPENED);
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Whitfield");
  const { bidRequestId, scopeLineIds } = await run(openBidRequest, manager, {
    associationId,
    title: "Common-area landscape maintenance, 2027",
    scope: "Weekly mowing, irrigation and annual mulch of all common areas.",
    bidDueOn: "2026-11-15",
    competitiveBidsRequired: "yes",
    scopeLines: ["Mowing, edging, blowing", "Irrigation repairs"],
  });
  const add = async (businessName: string, source: "manager" | "incumbent" = "manager") =>
    (await run(addCandidate, manager, { associationId, bidRequestId, source, businessName })).candidateId;
  const ids = {
    gulfline: await add("Gulfline Grounds LLC", "incumbent"),
    bayside: await add("Bayside Turf Co."),
    coastal: await add("Coastal Mowing"),
    driftwood: await add("Driftwood Lawn"),
    evergreen: await add("Evergreen Outdoor"),
  };
  const bid = (candidateId: string, overrides: Partial<BidForm> = {}) =>
    recordBidFor(manager, associationId, bidRequestId, candidateId, scopeLineIds, overrides);

  clock.set(BIDS_IN);
  await bid(ids.gulfline, { receivedOn: "2026-11-12", amountCents: 58_800_00 });
  await bid(ids.bayside, { receivedOn: "2026-11-13", amountCents: 4_750_00, priceBasis: "per_month" });
  await bid(ids.evergreen, { receivedOn: "2026-11-11", amountCents: 39_000_00 });
  await run(markNotConsidered, manager, {
    associationId,
    bidRequestId,
    candidateId: ids.evergreen,
    reason: "No workers' compensation cover",
  });
  await run(setCandidateOutcome, manager, { associationId, bidRequestId, candidateId: ids.coastal, outcome: "declined" });
  return { associationId, manager, bidRequestId, scopeLineIds, ids, bid };
}

async function recordBidFor(
  manager: Actor,
  associationId: string,
  bidRequestId: string,
  candidateId: string,
  scopeLineIds: string[],
  overrides: Partial<BidForm> = {},
) {
  return run(recordBid, manager, {
    associationId,
    bidRequestId,
    candidateId,
    uploadId: await upload(files, associationId, pdf(candidateId), "application/pdf"),
    ...bidForm(scopeLineIds, overrides),
  });
}

const detail = async (associationId: string, bidRequestId: string) =>
  (await getBidRequest(database, associationId, bidRequestId, clock.now()))!;

const refusal = (work: Promise<unknown>) =>
  work.then(
    () => {
      throw new Error("The command was not refused.");
    },
    (error: unknown) => {
      if (error instanceof CommandRefused) return error.message;
      throw error;
    },
  );

describe("the prompt to close bidding", () => {
  it("appears only once the due date has passed on the Association's calendar, and never closes bidding", async () => {
    const { associationId, bidRequestId } = await bidRequest();

    // The due date itself, late in the evening in Florida: not yet.
    clock.set(new Date("2026-11-16T04:30:00Z")); // Sunday 15 November, 11:30 pm EST
    expect(await detail(associationId, bidRequestId)).toMatchObject({ today: "2026-11-15", closePrompt: false });

    // Just after midnight in Florida, though still the 16th in UTC either way.
    clock.set(new Date("2026-11-16T05:30:00Z")); // Monday 16 November, 12:30 am EST
    expect(await detail(associationId, bidRequestId)).toMatchObject({ today: "2026-11-16", closePrompt: true });

    // Weeks later, still prompted and still Open: the app never closes by itself.
    clock.set(new Date("2026-12-20T15:00:00Z"));
    expect(await detail(associationId, bidRequestId)).toMatchObject({ state: "open", closePrompt: true, closedOn: null });
  });

  it("goes away once the Manager closes bidding", async () => {
    const { associationId, manager, bidRequestId } = await bidRequest();
    clock.set(AFTER_DUE);
    await run(closeBidding, manager, { associationId, bidRequestId, closedOn: "2026-11-17", authorisingDirector: "Ruth Alvarez" });
    expect(await detail(associationId, bidRequestId)).toMatchObject({ state: "bidding_closed", closePrompt: false });
  });
});

describe("closing bidding", () => {
  it("records the close, turns awaiting into no response and prepares the Bid List from the latest Bids", async () => {
    const { associationId, manager, bidRequestId, ids, bid } = await bidRequest();
    // Bayside revises its price; the Bid List takes the latest version.
    await bid(ids.bayside, { receivedOn: "2026-11-14", amountCents: 4_600_00, priceBasis: "per_month", reason: "Revised price" });

    clock.set(AFTER_DUE);
    const closed = await run(closeBidding, manager, {
      associationId,
      bidRequestId,
      closedOn: "2026-11-16",
      authorisingDirector: "  Ruth Alvarez ",
    });
    expect(closed).toEqual({ bidListVersion: 1 });

    const request = await detail(associationId, bidRequestId);
    expect(request).toMatchObject({ state: "bidding_closed", closedOn: "2026-11-16" });
    expect(request.history).toEqual([
      {
        kind: "closed",
        at: AFTER_DUE,
        by: "Dana Whitfield",
        closedOn: "2026-11-16",
        authorisingDirector: "Ruth Alvarez",
        reason: null,
      },
    ]);
    expect(Object.fromEntries(request.candidates.map((c) => [c.businessName, c.outcome]))).toEqual({
      "Gulfline Grounds LLC": "bid_received",
      "Bayside Turf Co.": "bid_received",
      "Coastal Mowing": "declined",
      "Driftwood Lawn": "no_response",
      "Evergreen Outdoor": "bid_received",
    });

    // Alphabetical; declined, no response and Not considered are left out.
    expect(request.bidLists).toEqual([
      {
        id: expect.any(String),
        version: 1,
        preparedAt: AFTER_DUE,
        closedOn: "2026-11-16",
        cause: "bidding_closed",
        correctedBid: null,
        published: null,
        entries: [
          {
            candidateId: ids.bayside,
            businessName: "Bayside Turf Co.",
            amountCents: 4_600_00,
            priceBasis: "per_month",
            receivedOn: "2026-11-14",
            referred: false,
          },
          {
            candidateId: ids.gulfline,
            businessName: "Gulfline Grounds LLC",
            amountCents: 58_800_00,
            priceBasis: "per_year",
            receivedOn: "2026-11-12",
            referred: false,
          },
        ],
      },
    ]);

    const [entry] = (await listAuditEntries(database, associationId)).filter(
      (e) => e.command === "bid_request.close_bidding",
    );
    expect(entry?.actor.name).toBe("Dana Whitfield");
    expect(entry?.detail).toEqual({
      bidRequestId,
      closedOn: "2026-11-16",
      authorisingDirector: "Ruth Alvarez",
      noResponse: ["Driftwood Lawn"],
      bidList: { version: 1, vendors: ["Bayside Turf Co.", "Gulfline Grounds LLC"] },
    });

    // The comparison now gives the close date instead of "open as of".
    const comparison = await getBidComparison(database, associationId, bidRequestId, clock.now());
    expect(comparison?.comparison.stamp).toBe("Bidding closed November 16, 2026");
  });

  it("stops new Candidates and Bids, locks the Scope Lines and the details, and fixes each outcome", async () => {
    const { associationId, manager, bidRequestId, ids, bid } = await bidRequest();
    clock.set(AFTER_DUE);
    await run(closeBidding, manager, { associationId, bidRequestId, closedOn: "2026-11-17", authorisingDirector: "Ruth Alvarez" });
    const closed = "Bidding on this Bid Request is closed. Reopen bidding, with a reason, to change it.";

    expect(
      await refusal(run(addCandidate, manager, { associationId, bidRequestId, source: "manager", businessName: "Late Lawn Co." })),
    ).toBe(closed);
    // A first Bid from a Candidate that never sent one is a new Bid, not a correction.
    expect(await refusal(bid(ids.driftwood, { receivedOn: "2026-11-17" }))).toBe(
      "Bidding is closed, so no new Bid can be added. Reopen bidding, with a reason, to record Driftwood Lawn's Bid.",
    );
    expect(await refusal(run(addScopeLine, manager, { associationId, bidRequestId, description: "Tree trimming" }))).toBe(
      closed,
    );
    expect(
      await refusal(run(editBidRequest, manager, { associationId, bidRequestId, changes: { title: "Something else" } })),
    ).toBe(closed);
    expect(
      await refusal(
        run(setCandidateOutcome, manager, { associationId, bidRequestId, candidateId: ids.driftwood, outcome: "awaiting" }),
      ),
    ).toBe(closed);

    const request = await detail(associationId, bidRequestId);
    expect(request.candidates.map((c) => c.businessName)).not.toContain("Late Lawn Co.");
    expect(request.candidates.find((c) => c.id === ids.driftwood)?.bid).toBeNull();
    expect(request.bidLists).toHaveLength(1);
  });

  it("refuses a close without a director, a close date in the future, before opening or before a Bid was received", async () => {
    const { associationId, manager, bidRequestId } = await bidRequest();
    clock.set(AFTER_DUE);
    const close = (closedOn: string, authorisingDirector = "Ruth Alvarez") =>
      refusal(run(closeBidding, manager, { associationId, bidRequestId, closedOn, authorisingDirector }));

    expect(await close("2026-11-17", "  ")).toBe("The authorising director is required.");
    expect(await close("")).toBe("The close date is required.");
    expect(await close("17/11/2026")).toBe("The close date must be a date such as 2026-12-15.");
    expect(await close("2026-11-18")).toBe("The close date can't be after today.");
    expect(await close("2026-11-09")).toBe(
      "The close date can't be before the Bid Request was opened, on November 10, 2026.",
    );
    expect(await close("2026-11-12")).toBe("Bayside Turf Co.'s Bid was received on November 13, 2026, after that close date.");

    // Nothing was written by any of them.
    expect(await detail(associationId, bidRequestId)).toMatchObject({ state: "open", history: [], bidLists: [] });

    await run(closeBidding, manager, { associationId, bidRequestId, closedOn: "2026-11-13", authorisingDirector: "Ruth Alvarez" });
    expect(await close("2026-11-17")).toBe("Bidding is already closed.");
  });

  it("prepares no Bid List when no Bid was received", async () => {
    clock.set(OPENED);
    const { associationId } = await createTestAssociation(run);
    const manager = await invitedManager({ run, mailer }, associationId, "Dana Whitfield");
    const { bidRequestId } = await run(openBidRequest, manager, {
      associationId,
      title: "Pool resurfacing",
      scope: "Resurface the community pool.",
      bidDueOn: "2026-11-15",
      competitiveBidsRequired: "unsure",
      scopeLines: ["Resurface"],
    });
    await run(addCandidate, manager, { associationId, bidRequestId, source: "manager", businessName: "Aqua Pools" });

    clock.set(AFTER_DUE);
    expect(
      await run(closeBidding, manager, { associationId, bidRequestId, closedOn: "2026-11-17", authorisingDirector: "Ruth Alvarez" }),
    ).toEqual({ bidListVersion: null });
    expect(await detail(associationId, bidRequestId)).toMatchObject({ state: "bidding_closed", bidLists: [] });
  });
});

describe("reopening bidding", () => {
  it("is a recorded event with a reason, not an undo: the close, its Bid List and every outcome stay", async () => {
    const { associationId, manager, bidRequestId, ids, bid } = await bidRequest();
    clock.set(AFTER_DUE);
    await run(closeBidding, manager, { associationId, bidRequestId, closedOn: "2026-11-17", authorisingDirector: "Ruth Alvarez" });

    expect(await refusal(run(reopenBidding, manager, { associationId, bidRequestId, reason: " " }))).toBe(
      "The reason for reopening bidding is required.",
    );
    const reopenedAt = new Date(AFTER_DUE.getTime() + 60 * 60 * 1000);
    clock.set(reopenedAt);
    await run(reopenBidding, manager, {
      associationId,
      bidRequestId,
      reason: "Driftwood Lawn's Bid arrived by post, dated before the close",
    });

    let request = await detail(associationId, bidRequestId);
    expect(request).toMatchObject({ state: "open", closedOn: "2026-11-17" });
    expect(request.history.map((event) => [event.kind, event.reason])).toEqual([
      ["closed", null],
      ["reopened", "Driftwood Lawn's Bid arrived by post, dated before the close"],
    ]);
    // Not an undo: Driftwood stays no response until its Bid is recorded, and the first Bid List stays.
    expect(request.candidates.find((c) => c.id === ids.driftwood)?.outcome).toBe("no_response");
    expect(request.bidLists.map((list) => list.version)).toEqual([1]);
    expect(await refusal(run(reopenBidding, manager, { associationId, bidRequestId, reason: "Again" }))).toBe(
      "Bidding is already open.",
    );

    // Open again: the Bid is recorded, and closing again prepares the next Bid List version.
    await bid(ids.driftwood, { receivedOn: "2026-11-16", amountCents: 52_000_00 });
    await run(closeBidding, manager, { associationId, bidRequestId, closedOn: "2026-11-17", authorisingDirector: "Ruth Alvarez" });
    request = await detail(associationId, bidRequestId);
    expect(request.history.map((event) => event.kind)).toEqual(["closed", "reopened", "closed"]);
    expect(request.bidLists.map((list) => [list.version, list.cause, list.entries.map((e) => e.businessName)])).toEqual([
      [2, "bidding_closed", ["Bayside Turf Co.", "Driftwood Lawn", "Gulfline Grounds LLC"]],
      [1, "bidding_closed", ["Bayside Turf Co.", "Gulfline Grounds LLC"]],
    ]);

    const [entry] = (await listAuditEntries(database, associationId)).filter(
      (e) => e.command === "bid_request.reopen_bidding",
    );
    expect(entry?.detail).toEqual({
      bidRequestId,
      reason: "Driftwood Lawn's Bid arrived by post, dated before the close",
      closedOn: "2026-11-17",
    });
  });
});

describe("correcting a Bid after close", () => {
  it("records a new version with its reason and prepares a new Bid List version", async () => {
    const { associationId, manager, bidRequestId, ids, bid } = await bidRequest();
    clock.set(AFTER_DUE);
    await run(closeBidding, manager, { associationId, bidRequestId, closedOn: "2026-11-17", authorisingDirector: "Ruth Alvarez" });

    // A correction is a later version, so it needs its reason.
    expect(await refusal(bid(ids.gulfline, { amountCents: 56_800_00 }))).toBe(
      "The reason for version 2 of Gulfline Grounds LLC's Bid is required.",
    );
    const corrected = await bid(ids.gulfline, {
      amountCents: 56_800_00,
      reason: "Typed $58,800; the Bid says $56,800",
    });
    expect(corrected.version).toBe(2);

    const request = await detail(associationId, bidRequestId);
    expect(request.state).toBe("bidding_closed");
    expect(request.candidates.find((c) => c.id === ids.gulfline)?.bid).toMatchObject({
      versionCount: 2,
      latest: { version: 2, amountCents: 56_800_00, reason: "Typed $58,800; the Bid says $56,800" },
    });
    expect(request.bidLists).toMatchObject([
      {
        version: 2,
        cause: "bid_corrected",
        closedOn: "2026-11-17",
        correctedBid: { businessName: "Gulfline Grounds LLC", version: 2, reason: "Typed $58,800; the Bid says $56,800" },
        entries: [{ businessName: "Bayside Turf Co." }, { businessName: "Gulfline Grounds LLC", amountCents: 56_800_00 }],
      },
      {
        version: 1,
        cause: "bidding_closed",
        correctedBid: null,
        entries: [{ businessName: "Bayside Turf Co." }, { businessName: "Gulfline Grounds LLC", amountCents: 58_800_00 }],
      },
    ]);

    const entries = (await listAuditEntries(database, associationId)).filter((e) => e.command === "bid_request.record_bid");
    expect(entries.at(-1)?.detail).toMatchObject({
      version: 2,
      afterClose: { state: "bidding_closed", bidList: { version: 2, vendors: ["Bayside Turf Co.", "Gulfline Grounds LLC"] } },
    });
  });

  it("never puts a Candidate on the Bid List: a declined Candidate's Bid corrected after close stays off it", async () => {
    const { associationId, manager, bidRequestId, ids, bid } = await bidRequest();
    // Bayside's Bid is on record, then Bayside withdraws it before close.
    await run(setCandidateOutcome, manager, { associationId, bidRequestId, candidateId: ids.bayside, outcome: "declined" });
    clock.set(AFTER_DUE);
    await run(closeBidding, manager, { associationId, bidRequestId, closedOn: "2026-11-17", authorisingDirector: "Ruth Alvarez" });

    await bid(ids.bayside, { receivedOn: "2026-11-13", amountCents: 4_700_00, priceBasis: "per_month", reason: "Typo in amount" });
    const request = await detail(associationId, bidRequestId);
    expect(request.candidates.find((c) => c.id === ids.bayside)?.outcome).toBe("declined");
    expect(request.bidLists[0]?.entries.map((e) => e.businessName)).toEqual(["Gulfline Grounds LLC"]);
  });
});

describe("cancelling a Bid Request", () => {
  it("from Open closes bidding as of today and still prepares a Bid List from the Bids received", async () => {
    const { associationId, manager, bidRequestId, ids } = await bidRequest();
    clock.set(AFTER_DUE);

    expect(await refusal(run(cancelBidRequest, manager, { associationId, bidRequestId, reason: "" }))).toBe(
      "The reason for cancelling is required.",
    );
    const cancelled = await run(cancelBidRequest, manager, {
      associationId,
      bidRequestId,
      reason: "The Board decided to keep the current Contract another year",
    });
    expect(cancelled).toEqual({ bidListVersion: 1 });

    const request = await detail(associationId, bidRequestId);
    expect(request).toMatchObject({ state: "cancelled", closedOn: "2026-11-17", closePrompt: false });
    expect(request.history).toEqual([
      {
        kind: "cancelled",
        at: AFTER_DUE,
        by: "Dana Whitfield",
        closedOn: "2026-11-17",
        authorisingDirector: null,
        reason: "The Board decided to keep the current Contract another year",
      },
    ]);
    expect(request.candidates.find((c) => c.id === ids.driftwood)?.outcome).toBe("no_response");
    expect(request.bidLists).toMatchObject([
      { version: 1, cause: "cancelled", closedOn: "2026-11-17", entries: [{ businessName: "Bayside Turf Co." }, { businessName: "Gulfline Grounds LLC" }] },
    ]);
    const comparison = await getBidComparison(database, associationId, bidRequestId, clock.now());
    expect(comparison?.comparison.stamp).toBe("Cancelled. Bidding closed November 17, 2026");

    // Cancelled is the end: nothing reopens it or adds to it, and it can't be cancelled twice.
    expect(await refusal(run(reopenBidding, manager, { associationId, bidRequestId, reason: "Changed our minds" }))).toBe(
      "A Cancelled Bid Request can't be reopened.",
    );
    expect(
      await refusal(run(addCandidate, manager, { associationId, bidRequestId, source: "manager", businessName: "Late Lawn Co." })),
    ).toBe("This Bid Request is Cancelled.");
    expect(await refusal(run(cancelBidRequest, manager, { associationId, bidRequestId, reason: "Again" }))).toBe(
      "This Bid Request is already Cancelled.",
    );
    const [entry] = (await listAuditEntries(database, associationId)).filter((e) => e.command === "bid_request.cancel");
    expect(entry?.detail).toEqual({
      bidRequestId,
      reason: "The Board decided to keep the current Contract another year",
      from: "open",
      closedOn: "2026-11-17",
      noResponse: ["Driftwood Lawn"],
      bidList: { version: 1, vendors: ["Bayside Turf Co.", "Gulfline Grounds LLC"] },
    });
  });

  it("after close keeps the close date and the Bid List prepared at close", async () => {
    const { associationId, manager, bidRequestId } = await bidRequest();
    clock.set(AFTER_DUE);
    await run(closeBidding, manager, { associationId, bidRequestId, closedOn: "2026-11-16", authorisingDirector: "Ruth Alvarez" });
    clock.set(new Date("2026-11-24T15:00:00Z"));
    expect(await run(cancelBidRequest, manager, { associationId, bidRequestId, reason: "Scope rewritten" })).toEqual({
      bidListVersion: null,
    });

    const request = await detail(associationId, bidRequestId);
    expect(request).toMatchObject({ state: "cancelled", closedOn: "2026-11-16" });
    expect(request.history.map((event) => [event.kind, event.closedOn])).toEqual([
      ["closed", "2026-11-16"],
      ["cancelled", null],
    ]);
    expect(request.bidLists.map((list) => [list.version, list.cause])).toEqual([[1, "bidding_closed"]]);
  });
});
