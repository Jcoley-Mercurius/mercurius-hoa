import { afterAll, describe, expect, it } from "vitest";

import { FUTURE_MEETING_WARNING, NOT_CONSIDERED_WARNING } from "@/lib/bid-requests";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { recordBid } from "@/server/bid-requests/bids";
import { cancelBidRequest, closeBidding, reopenBidding } from "@/server/bid-requests/closing";
import { addCandidate, markNotConsidered, openBidRequest, setCandidateOutcome } from "@/server/bid-requests/commands";
import { getBidRequest } from "@/server/bid-requests/queries";
import { attachSignedContract, recordSelection, undoSelection } from "@/server/bid-requests/selection";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner, type Actor } from "@/server/commands/command";
import { getContract } from "@/server/contracts/queries";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { addAgendaItem, createNotice, editNotice, publishNotice, withdrawNotice } from "@/server/notices/commands";
import { ownerContracts } from "@/server/owner-area/contracts";
import { fictionalPdf } from "@/seed/pdf";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 29: the Selection and the signed Contract (D-012, D-045, D-047, D-082,
 * D-149). The Manager records the Board's Selection, a Candidate with a Bid, the
 * meeting date from the meeting's Notice or typed, and the first-year Contract
 * value. A future meeting is warned about, never refused. Recording from Open
 * closes bidding in the same step. A failed Selection is undone with a reason,
 * back to Bidding closed. Attaching the signed Contract makes the Bid Request
 * Contracted and puts the Contract on the owners' executory-contracts list.
 */

const database = createDatabase();
// Tuesday 10 November 2026, 10:00 am EST: the Bid Request is opened, Bids due 15 November.
const OPENED = new Date("2026-11-10T15:00:00Z");
// Saturday 14 November 2026, 10:00 am EST: the Bids are in.
const BIDS_IN = new Date("2026-11-14T15:00:00Z");
// Friday 20 November 2026, 10:00 am EST: the Notice of the 3 December meeting is published.
const NOTICED = new Date("2026-11-20T15:00:00Z");
// Monday 7 December 2026, 10:00 am EST.
const NOW = new Date("2026-12-07T15:00:00Z");
const TODAY = "2026-12-07";
const clock = new FakeClock(OPENED);
const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);
const SIGNED = fictionalPdf({ title: "Landscape maintenance agreement", paragraphs: ["Caloosa maintains the common areas."] });

/**
 * A launched Association with a landscape Bid Request: Gulfline and Caloosa
 * with Bids, Sunrise declined and Big Cypress still awaiting. Bidding is closed
 * as of 1 December unless asked to stay Open.
 */
async function landscape({ open = false } = {}) {
  clock.set(OPENED);
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Whitfield");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Lakeside Management", firmPhone: "(239) 555-0199" },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez" });
  const { bidRequestId } = await run(openBidRequest, manager, {
    associationId,
    title: "Common-area landscape maintenance, 2027",
    scope: "Weekly mowing, irrigation and annual mulch of all common areas.",
    bidDueOn: "2026-11-15",
    competitiveBidsRequired: "yes",
    scopeLines: ["Mowing, edging, blowing"],
  });
  const add = async (businessName: string) =>
    (await run(addCandidate, manager, { associationId, bidRequestId, source: "manager", businessName })).candidateId;
  const ids = {
    gulfline: await add("Gulfline Grounds LLC"),
    caloosa: await add("Caloosa Landscape Co."),
    sunrise: await add("Sunrise Lawn Pros"),
    bigCypress: await add("Big Cypress Grounds"),
  };
  clock.set(BIDS_IN);
  for (const [candidateId, amountCents] of [
    [ids.gulfline, 58_800_00],
    [ids.caloosa, 61_500_00],
  ] as const) {
    await run(recordBid, manager, {
      associationId,
      bidRequestId,
      candidateId,
      uploadId: await upload(files, associationId, pdf(candidateId), "application/pdf"),
      receivedOn: "2026-11-12",
      channel: "email",
      amountCents,
      priceBasis: "per_year",
      thirtyDayCancellation: "yes",
      generalLiability: "on_file",
      workersComp: "on_file",
      scopeLines: [],
    });
  }
  await run(setCandidateOutcome, manager, { associationId, bidRequestId, candidateId: ids.sunrise, outcome: "declined" });
  clock.set(NOW);
  if (!open) {
    await run(closeBidding, manager, { associationId, bidRequestId, closedOn: "2026-12-01", authorisingDirector: "Ruth Alvarez" });
  }
  return { associationId, manager, bidRequestId, ids };
}

/** A published Board Meeting Notice, carrying the Bid Request on its agenda unless told otherwise. */
async function boardMeeting(
  { associationId, manager, bidRequestId }: { associationId: string; manager: Actor; bidRequestId: string },
  meetingDate: string,
  { publishedAt = NOW, carries = true } = {},
) {
  const before = clock.now();
  clock.set(publishedAt);
  const { noticeId } = await run(createNotice, manager, {
    associationId,
    meetingType: "board_meeting",
    details: { meetingDate, startTime: "18:30", place: "Clubhouse, 1 Heron Way", authorisingDirector: "Ruth Alvarez" },
  });
  await run(
    addAgendaItem,
    manager,
    carries
      ? { associationId, noticeId, title: "", kind: "bid_request", bidRequestId }
      : { associationId, noticeId, title: "Approve the minutes" },
  );
  await run(publishNotice, manager, { associationId, noticeId });
  clock.set(before);
  return noticeId;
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

const signedFile = async (associationId: string) => ({
  uploadId: await upload(files, associationId, SIGNED, "application/pdf"),
  fileName: "caloosa-signed.pdf",
});

describe("recording the Selection", { timeout: 30_000 }, () => {
  it("refuses a Candidate without a Bid, and anything that isn't a Candidate here", async () => {
    const { associationId, manager, bidRequestId, ids } = await landscape();
    const select = (candidateId: string) =>
      run(recordSelection, manager, {
        associationId,
        bidRequestId,
        candidateId,
        meetingOn: "2026-12-03",
        firstYearValueCents: 58_800_00,
      });

    expect(await refusal(select(ids.sunrise))).toBe(
      "Sunrise Lawn Pros has no Bid on this Bid Request, and a Selection must be a Candidate with a Bid. " +
        "Reopen bidding, with a reason, to record its Bid first.",
    );
    expect(await refusal(select(ids.bigCypress))).toMatch(/^Big Cypress Grounds has no Bid/);
    expect(await refusal(select("not-a-candidate"))).toBe("Choose the Candidate the Board selected.");

    const other = await landscape();
    expect(await refusal(select(other.ids.gulfline))).toBe("Choose the Candidate the Board selected.");
    expect((await detail(associationId, bidRequestId)).state).toBe("bidding_closed");
    expect((await detail(associationId, bidRequestId)).selections).toEqual([]);
  });

  it("records the Vendor, its Bid, the meeting and the first-year value, never a vote", async () => {
    const { associationId, manager, bidRequestId, ids } = await landscape();
    const { warnings, closedOn } = await run(recordSelection, manager, {
      associationId,
      bidRequestId,
      candidateId: ids.caloosa,
      meetingOn: "2026-12-03",
      // Negotiated below the Bid.
      firstYearValueCents: 60_000_00,
    });
    expect({ warnings, closedOn }).toEqual({ warnings: [], closedOn: null });

    const request = await detail(associationId, bidRequestId);
    expect(request.state).toBe("selected");
    expect(request.selections).toEqual([
      expect.objectContaining({
        vendor: "Caloosa Landscape Co.",
        recordedBy: "Dana Whitfield",
        bid: { version: 1, amountCents: 61_500_00, priceBasis: "per_year" },
        meetingOn: "2026-12-03",
        notice: null,
        firstYearValueCents: 60_000_00,
        warnings: [],
        undone: null,
        contract: null,
      }),
    ]);

    const [entry] = (await listAuditEntries(database, associationId)).filter((e) => e.command === "bid_request.record_selection");
    expect(entry?.actor.name).toBe("Dana Whitfield");
    expect(entry?.detail).toMatchObject({
      vendor: "Caloosa Landscape Co.",
      bidVersion: 1,
      meetingOn: "2026-12-03",
      firstYearValueCents: 60_000_00,
    });
  });

  it("needs the meeting and a first-year value above zero", async () => {
    const { associationId, manager, bidRequestId, ids } = await landscape();
    const select = (input: { meetingOn?: string; noticeId?: string; firstYearValueCents: number | null }) =>
      run(recordSelection, manager, { associationId, bidRequestId, candidateId: ids.gulfline, ...input });

    expect(await refusal(select({ firstYearValueCents: 58_800_00 }))).toBe(
      "Choose the meeting's Notice, or type the meeting date.",
    );
    expect(await refusal(select({ meetingOn: "3 December", firstYearValueCents: 58_800_00 }))).toBe(
      "The meeting date must be a date such as 2026-12-15.",
    );
    expect(await refusal(select({ meetingOn: "2026-12-03", firstYearValueCents: null }))).toBe(
      "The first-year Contract value is required: an amount above $0, such as 58,800.",
    );
    expect(await refusal(select({ meetingOn: "2026-12-03", firstYearValueCents: 0 }))).toMatch(/^The first-year Contract value/);
  });

  it("succeeds for a meeting in the future, with the warning recorded (D-149)", async () => {
    const { associationId, manager, bidRequestId, ids } = await landscape();
    const { warnings } = await run(recordSelection, manager, {
      associationId,
      bidRequestId,
      candidateId: ids.gulfline,
      meetingOn: "2026-12-14",
      firstYearValueCents: 58_800_00,
    });
    expect(warnings).toEqual([FUTURE_MEETING_WARNING]);
    expect(FUTURE_MEETING_WARNING).toBe("This meeting is in the future");

    const request = await detail(associationId, bidRequestId);
    expect(request.state).toBe("selected");
    expect(request.selections[0]).toMatchObject({ meetingOn: "2026-12-14", warnings: [FUTURE_MEETING_WARNING] });
    const [entry] = (await listAuditEntries(database, associationId)).filter((e) => e.command === "bid_request.record_selection");
    expect(entry?.detail).toMatchObject({ warnings: [FUTURE_MEETING_WARNING] });
  });

  it("succeeds for a Candidate marked Not considered, with the warning recorded (D-110)", async () => {
    const { associationId, manager, bidRequestId, ids } = await landscape({ open: true });
    await run(markNotConsidered, manager, {
      associationId,
      bidRequestId,
      candidateId: ids.caloosa,
      reason: "Its Bid left out the irrigation lines.",
    });
    const { warnings } = await run(recordSelection, manager, {
      associationId,
      bidRequestId,
      candidateId: ids.caloosa,
      meetingOn: "2026-12-03",
      firstYearValueCents: 61_500_00,
      closeBidding: { authorisingDirector: "Ruth Alvarez" },
    });
    expect(warnings).toEqual([NOT_CONSIDERED_WARNING]);

    const request = await detail(associationId, bidRequestId);
    expect(request.state).toBe("selected");
    expect(request.selections[0]).toMatchObject({ vendor: "Caloosa Landscape Co.", warnings: [NOT_CONSIDERED_WARNING] });
    const [entry] = (await listAuditEntries(database, associationId)).filter((e) => e.command === "bid_request.record_selection");
    expect(entry?.detail).toMatchObject({ warnings: [NOT_CONSIDERED_WARNING] });
  });

  it("can't be recorded twice, or on a Cancelled Bid Request", async () => {
    const { associationId, manager, bidRequestId, ids } = await landscape();
    const select = () =>
      run(recordSelection, manager, {
        associationId,
        bidRequestId,
        candidateId: ids.gulfline,
        meetingOn: "2026-12-03",
        firstYearValueCents: 58_800_00,
      });
    await select();
    expect(await refusal(select())).toBe(
      "The Board's Selection is already recorded. Undo it, with a reason, to record another.",
    );
    expect(await refusal(run(reopenBidding, manager, { associationId, bidRequestId, reason: "One more Bid" }))).toBe(
      "The Board's Selection is recorded. Undo it, with a reason, before reopening bidding.",
    );

    await run(cancelBidRequest, manager, { associationId, bidRequestId, reason: "The Board dropped the work." });
    expect(await refusal(select())).toBe("This Bid Request is Cancelled.");
  });
});

describe("the meeting picker (D-082)", { timeout: 30_000 }, () => {
  it("offers the Board Meetings whose current Notice carries this Bid Request, and the link follows a correction", async () => {
    const context = await landscape();
    const { associationId, manager, bidRequestId, ids } = context;
    const past = await boardMeeting(context, "2026-12-03", { publishedAt: NOTICED });
    const next = await boardMeeting(context, "2026-12-14");
    await boardMeeting(context, "2026-12-10", { carries: false });
    const withdrawn = await boardMeeting(context, "2026-12-11");
    await run(withdrawNotice, manager, { associationId, noticeId: withdrawn, reason: "Rescheduled." });

    expect((await detail(associationId, bidRequestId)).meetingNotices).toEqual([
      { noticeId: next, version: 1, meetingKind: "regular", meetingDate: "2026-12-14", startTime: "18:30:00" },
      { noticeId: past, version: 1, meetingKind: "regular", meetingDate: "2026-12-03", startTime: "18:30:00" },
    ]);

    // A Notice not offered is refused.
    expect(
      await refusal(
        run(recordSelection, manager, {
          associationId,
          bidRequestId,
          candidateId: ids.gulfline,
          noticeId: withdrawn,
          firstYearValueCents: 58_800_00,
        }),
      ),
    ).toBe("Choose a Board Meeting whose Notice carries this Bid Request, or type the meeting date.");

    const { warnings } = await run(recordSelection, manager, {
      associationId,
      bidRequestId,
      candidateId: ids.gulfline,
      noticeId: next,
      // A typed date is ignored once a Notice is chosen.
      meetingOn: "2026-12-01",
      firstYearValueCents: 58_800_00,
    });
    expect(warnings).toEqual([FUTURE_MEETING_WARNING]);
    expect((await detail(associationId, bidRequestId)).selections[0]).toMatchObject({
      meetingOn: "2026-12-14",
      notice: { noticeId: next, version: 1, withdrawn: false },
    });

    // The meeting moves a day; the Selection's link follows the corrected Notice.
    await run(editNotice, manager, { associationId, noticeId: next, changes: { meetingDate: "2026-12-15" } });
    await run(publishNotice, manager, { associationId, noticeId: next });
    expect((await detail(associationId, bidRequestId)).selections[0]).toMatchObject({
      meetingOn: "2026-12-15",
      notice: { noticeId: next, version: 2 },
    });
  });
});

describe("recording the Selection while bidding is Open (D-045)", { timeout: 30_000 }, () => {
  it("is refused until the Manager agrees to close bidding in the same step", async () => {
    const { associationId, manager, bidRequestId, ids } = await landscape({ open: true });
    expect(
      await refusal(
        run(recordSelection, manager, {
          associationId,
          bidRequestId,
          candidateId: ids.gulfline,
          meetingOn: "2026-12-03",
          firstYearValueCents: 58_800_00,
        }),
      ),
    ).toBe("Bidding is still open. A Selection needs bidding closed: close it as of the meeting date in the same step.");
    expect(
      await refusal(
        run(recordSelection, manager, {
          associationId,
          bidRequestId,
          candidateId: ids.gulfline,
          meetingOn: "2026-12-03",
          firstYearValueCents: 58_800_00,
          closeBidding: { authorisingDirector: "  " },
        }),
      ),
    ).toBe("The authorising director is required.");

    const request = await detail(associationId, bidRequestId);
    expect(request.state).toBe("open");
    expect(request.history).toEqual([]);
    expect(request.selections).toEqual([]);
  });

  it("closes bidding as of the meeting date, with the Bid List prepared", async () => {
    const { associationId, manager, bidRequestId, ids } = await landscape({ open: true });
    const { closedOn } = await run(recordSelection, manager, {
      associationId,
      bidRequestId,
      candidateId: ids.gulfline,
      meetingOn: "2026-12-03",
      firstYearValueCents: 58_800_00,
      closeBidding: { authorisingDirector: "Ruth Alvarez" },
    });
    expect(closedOn).toBe("2026-12-03");

    const request = await detail(associationId, bidRequestId);
    expect(request.state).toBe("selected");
    expect(request.closedOn).toBe("2026-12-03");
    expect(request.history).toEqual([
      expect.objectContaining({ kind: "closed", closedOn: "2026-12-03", authorisingDirector: "Ruth Alvarez", by: "Dana Whitfield" }),
    ]);
    expect(request.bidLists).toHaveLength(1);
    expect(request.bidListAwaitsPublish).toBe(true);
    expect(request.candidates.find((candidate) => candidate.id === ids.bigCypress)?.outcome).toBe("no_response");

    const [entry] = (await listAuditEntries(database, associationId)).filter((e) => e.command === "bid_request.record_selection");
    expect(entry?.detail).toMatchObject({
      closedBidding: { closedOn: "2026-12-03", authorisingDirector: "Ruth Alvarez", noResponse: ["Big Cypress Grounds"] },
    });
  });

  it("closes bidding as of today for a meeting still to come", async () => {
    const { associationId, manager, bidRequestId, ids } = await landscape({ open: true });
    const { closedOn, warnings } = await run(recordSelection, manager, {
      associationId,
      bidRequestId,
      candidateId: ids.gulfline,
      meetingOn: "2026-12-14",
      firstYearValueCents: 58_800_00,
      closeBidding: { authorisingDirector: "Ruth Alvarez" },
    });
    expect({ closedOn, warnings }).toEqual({ closedOn: TODAY, warnings: [FUTURE_MEETING_WARNING] });
    expect((await detail(associationId, bidRequestId)).closedOn).toBe(TODAY);
  });
});

describe("undoing a failed Selection", { timeout: 30_000 }, () => {
  it("records the reason, goes back to Bidding closed and keeps the history", async () => {
    const { associationId, manager, bidRequestId, ids } = await landscape();
    expect(await refusal(run(undoSelection, manager, { associationId, bidRequestId, reason: "Never signed." }))).toBe(
      "No Selection is recorded on this Bid Request.",
    );
    await run(recordSelection, manager, {
      associationId,
      bidRequestId,
      candidateId: ids.caloosa,
      meetingOn: "2026-12-03",
      firstYearValueCents: 61_500_00,
    });
    expect(await refusal(run(undoSelection, manager, { associationId, bidRequestId, reason: " " }))).toBe(
      "The reason for undoing the Selection is required.",
    );

    await run(undoSelection, manager, { associationId, bidRequestId, reason: "Caloosa wouldn't sign at that price." });
    let request = await detail(associationId, bidRequestId);
    expect(request.state).toBe("bidding_closed");
    expect(request.selections).toEqual([
      expect.objectContaining({
        vendor: "Caloosa Landscape Co.",
        undone: { at: NOW, by: "Dana Whitfield", reason: "Caloosa wouldn't sign at that price." },
      }),
    ]);
    const [entry] = (await listAuditEntries(database, associationId)).filter((e) => e.command === "bid_request.undo_selection");
    expect(entry?.detail).toMatchObject({ vendor: "Caloosa Landscape Co.", reason: "Caloosa wouldn't sign at that price." });

    // The Board chooses again; the undone Selection stays in the history.
    await run(recordSelection, manager, {
      associationId,
      bidRequestId,
      candidateId: ids.gulfline,
      meetingOn: "2026-12-07",
      firstYearValueCents: 58_800_00,
    });
    request = await detail(associationId, bidRequestId);
    expect(request.state).toBe("selected");
    expect(request.selections.map((selection) => [selection.vendor, selection.undone === null])).toEqual([
      ["Caloosa Landscape Co.", false],
      ["Gulfline Grounds LLC", true],
    ]);
  });
});

describe("attaching the signed Contract (D-047)", { timeout: 30_000 }, () => {
  it("reaches Contracted and puts the Contract on the owners' executory-contracts list from its start date", async () => {
    const { associationId, manager, bidRequestId, ids } = await landscape();
    const attach = async (overrides: { firstYearValueCents?: number | null } = {}) =>
      run(attachSignedContract, manager, {
        associationId,
        bidRequestId,
        party: "Caloosa Landscape Co.",
        subject: "Common-area landscape maintenance",
        signedOn: "2026-12-07",
        startsOn: "2027-01-01",
        endsOn: "2027-12-31",
        firstYearValueCents: 60_000_00,
        thirtyDayCancellation: true,
        signedFile: await signedFile(associationId),
        ...overrides,
      });

    expect(await refusal(attach())).toBe("No Selection is recorded on this Bid Request.");
    await run(recordSelection, manager, {
      associationId,
      bidRequestId,
      candidateId: ids.caloosa,
      meetingOn: "2026-12-03",
      firstYearValueCents: 60_000_00,
    });
    expect(await refusal(attach({ firstYearValueCents: null }))).toBe(
      "The first-year value is required for a Contract from a Bid Request. The Selection recorded $60,000.",
    );

    const { contractId } = await attach();
    const request = await detail(associationId, bidRequestId);
    expect(request.state).toBe("contracted");
    expect(request.selections[0]?.contract).toEqual({
      contractId,
      party: "Caloosa Landscape Co.",
      subject: "Common-area landscape maintenance",
    });
    const contract = (await getContract(database, associationId, contractId, clock.now()))!;
    expect(contract.contract).toMatchObject({ party: "Caloosa Landscape Co.", firstYearValueCents: 60_000_00, endsOn: "2027-12-31" });
    expect(contract.fromBidRequest).toEqual({ bidRequestId, title: "Common-area landscape maintenance, 2027" });
    const [entry] = (await listAuditEntries(database, associationId)).filter((e) => e.command === "bid_request.attach_contract");
    expect(entry?.detail).toMatchObject({ contractId, party: "Caloosa Landscape Co.", signedFile: { fileName: "caloosa-signed.pdf" } });

    // Owners see it from its start date, without its value.
    expect(await ownerContracts(database, associationId, clock.now())).toEqual([]);
    const listed = await ownerContracts(database, associationId, new Date("2027-01-01T15:00:00Z"));
    expect(listed).toEqual([
      expect.objectContaining({
        contractId,
        party: "Caloosa Landscape Co.",
        startsOn: "2027-01-01",
        endsOn: "2027-12-31",
        thirtyDayCancellation: true,
      }),
    ]);
    expect(JSON.stringify(listed)).not.toContain("6000000");
  });

  it("is terminal: nothing undoes, reopens, cancels or adds to a Contracted Bid Request", async () => {
    const { associationId, manager, bidRequestId, ids } = await landscape();
    await run(recordSelection, manager, {
      associationId,
      bidRequestId,
      candidateId: ids.gulfline,
      meetingOn: "2026-12-03",
      firstYearValueCents: 58_800_00,
    });
    await run(attachSignedContract, manager, {
      associationId,
      bidRequestId,
      party: "Gulfline Grounds LLC",
      subject: "Common-area landscape maintenance",
      signedOn: "2026-12-07",
      startsOn: "2026-12-07",
      firstYearValueCents: 58_800_00,
      thirtyDayCancellation: true,
      signedFile: await signedFile(associationId),
    });

    const contracted = "This Bid Request is Contracted: its signed Contract is attached.";
    expect(await refusal(run(undoSelection, manager, { associationId, bidRequestId, reason: "Changed our minds." }))).toBe(contracted);
    expect(
      await refusal(
        run(attachSignedContract, manager, {
          associationId,
          bidRequestId,
          party: "Gulfline Grounds LLC",
          subject: "Again",
          signedOn: "2026-12-07",
          startsOn: "2026-12-07",
          firstYearValueCents: 58_800_00,
          thirtyDayCancellation: true,
          signedFile: await signedFile(associationId),
        }),
      ),
    ).toBe(contracted);
    expect(
      await refusal(
        run(recordSelection, manager, {
          associationId,
          bidRequestId,
          candidateId: ids.caloosa,
          meetingOn: "2026-12-03",
          firstYearValueCents: 61_500_00,
        }),
      ),
    ).toBe("This Bid Request is Contracted: its Selection and Contract are recorded.");
    expect(await refusal(run(reopenBidding, manager, { associationId, bidRequestId, reason: "More Bids" }))).toBe(
      "A Contracted Bid Request can't be reopened.",
    );
    expect(await refusal(run(cancelBidRequest, manager, { associationId, bidRequestId, reason: "No" }))).toBe(
      "This Bid Request is Contracted: its Contract is signed, so it can't be cancelled.",
    );
    expect(await refusal(run(closeBidding, manager, { associationId, bidRequestId, closedOn: TODAY, authorisingDirector: "Ruth Alvarez" }))).toBe(
      "Bidding is already closed.",
    );
    expect((await detail(associationId, bidRequestId)).state).toBe("contracted");
  });
});
