import { randomUUID } from "node:crypto";

import { clockTime, localDate } from "@/server/clock/calendar";
import { CommandRefused, defineCommand } from "@/server/commands/command";
import { isCalendarDate, optionalText, requiredText } from "@/server/commands/fields";
import { createContract, type ContractDetails } from "@/server/contracts/commands";
import type { DocumentUpload } from "@/server/association-documents/commands";
import type { Tx } from "@/server/db/database";
import type { MeetingKind, PriceBasis } from "@/server/db/schema.generated";
import { formatDollars } from "@/lib/money";
import { selectionCloseDate, selectionWarnings } from "./bid-maths";
import { recordClose } from "./closing";
import { bidRequestOf } from "./commands";

/**
 * The Board's Selection and the signed Contract (D-012, D-045, D-047, D-082,
 * D-149, D-171 to D-174): the end of part (C) of D-005.
 *
 * - The Manager records the Selection: a Candidate with a Bid, the meeting date
 *   and the first-year Contract value, kept apart from the Bid because the
 *   Board may negotiate. The meeting is picked from the Board Meetings whose
 *   Notice carries this Bid Request on its agenda, or its date is typed; a
 *   linked Notice's date follows its current version. The app never tallies
 *   votes or asks why the lowest Bid was not chosen.
 * - A meeting after today is recorded with the warning "This meeting is in the
 *   future" and never refused (D-149). So is a Candidate marked Not considered,
 *   whose Bid is in neither the Bid Comparison nor the Bid List (D-110).
 * - Bidding must be closed. Recording one on an Open Bid Request closes bidding
 *   in the same step when the Manager says so, as of the meeting date (or today,
 *   for a meeting still to come), with the director authorising the close.
 * - A failed Selection is undone with a reason, back to Bidding closed. The
 *   Selection and its undoing stay in the history, and another can be recorded.
 * - Attaching the signed Contract creates the Contract, linked to the Selection,
 *   and the Bid Request becomes Contracted, which is terminal. The Contract then
 *   appears on the executory-contracts list from its start to its end date.
 */

// ---------------------------------------------------------------------------
// Recording the Selection (D-012, D-045, D-082, D-149)
// ---------------------------------------------------------------------------

export interface SelectionInput {
  associationId: string;
  bidRequestId: string;
  /** The Candidate the Board chose: it must have a Bid on this Bid Request. */
  candidateId: string;
  /** The meeting's Notice, one of meetingNoticesFor's; or none, with the date typed. */
  noticeId?: string | null;
  /** YYYY-MM-DD, typed when no Notice is chosen. */
  meetingOn?: string | null;
  /** In whole cents, above zero. */
  firstYearValueCents: number | null;
  /**
   * On an Open Bid Request, the Manager's go-ahead to close bidding in the same
   * step, with the director authorising the close (D-044, D-045). Ignored once
   * bidding is closed.
   */
  closeBidding?: { authorisingDirector: string } | null;
}

export const recordSelection = defineCommand<
  SelectionInput,
  { selectionId: string; warnings: string[]; closedOn: string | null }
>({
  name: "bid_request.record_selection",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, actor, associationId } = context;
    const request = isId(input.bidRequestId) ? await bidRequestOf(tx, this.name, input.bidRequestId) : null;
    if (!request) throw new CommandRefused(this.name, "There is no such Bid Request.");
    switch (request.state) {
      case "selected":
        throw new CommandRefused(this.name, "The Board's Selection is already recorded. Undo it, with a reason, to record another.");
      case "contracted":
        throw new CommandRefused(this.name, "This Bid Request is Contracted: its Selection and Contract are recorded.");
      case "cancelled":
        throw new CommandRefused(this.name, "This Bid Request is Cancelled.");
    }

    const candidate = await chosenCandidate(tx, this.name, input.bidRequestId, input.candidateId, request.state === "open");
    const meeting = await meetingOf(tx, this.name, associationId, input);
    const value = input.firstYearValueCents;
    if (value === null || !Number.isSafeInteger(value) || value <= 0) {
      throw new CommandRefused(this.name, "The first-year Contract value is required: an amount above $0, such as 58,800.");
    }
    const today = localDate(now, await timeZoneOf(tx, associationId));
    const warnings = selectionWarnings(meeting.meetingOn, today, candidate.notConsideredAt !== null);

    let closed: Awaited<ReturnType<typeof recordClose>> | null = null;
    if (request.state === "open") {
      if (!input.closeBidding) {
        throw new CommandRefused(
          this.name,
          "Bidding is still open. A Selection needs bidding closed: close it as of the meeting date in the same step.",
        );
      }
      closed = await recordClose(this.name, context, {
        bidRequestId: input.bidRequestId,
        openedAt: request.createdAt,
        closedOn: selectionCloseDate(meeting.meetingOn, today),
        authorisingDirector: input.closeBidding.authorisingDirector,
      });
    }

    const selectionId = randomUUID();
    await tx
      .insertInto("selection")
      .values({
        id: selectionId,
        associationId,
        bidRequestId: input.bidRequestId,
        recordedAt: now,
        candidateId: candidate.id,
        bidVersionId: candidate.bid.id,
        meetingOn: meeting.meetingOn,
        noticeId: meeting.noticeId,
        firstYearValueCents: value,
        warnings,
        recordedById: actor.id,
        recordedByName: actor.name,
      })
      .execute();
    await tx.updateTable("bidRequest").set({ state: "selected" }).where("id", "=", input.bidRequestId).execute();

    return {
      output: { selectionId, warnings, closedOn: closed?.closedOn ?? null },
      audit: {
        bidRequestId: input.bidRequestId,
        selectionId,
        candidateId: candidate.id,
        vendor: candidate.businessName,
        bidVersion: candidate.bid.version,
        meetingOn: meeting.meetingOn,
        noticeId: meeting.noticeId ?? undefined,
        noticeVersion: meeting.noticeVersion ?? undefined,
        firstYearValueCents: value,
        warnings: warnings.length > 0 ? warnings : undefined,
        closedBidding: closed ?? undefined,
      },
    };
  },
});

/** The chosen Candidate and the latest version of its Bid: a Selection must be a Candidate with a Bid (D-045). */
async function chosenCandidate(tx: Tx, command: string, bidRequestId: string, candidateId: string, open: boolean) {
  const candidate = isId(candidateId)
    ? await tx
        .selectFrom("candidate")
        .select(["id", "businessName", "notConsideredAt"])
        .where("id", "=", candidateId)
        .where("bidRequestId", "=", bidRequestId)
        .executeTakeFirst()
    : undefined;
  if (!candidate) throw new CommandRefused(command, "Choose the Candidate the Board selected.");
  const bid = await tx
    .selectFrom("bidVersion")
    .select(["id", "version"])
    .where("candidateId", "=", candidate.id)
    .orderBy("version", "desc")
    .executeTakeFirst();
  if (!bid) {
    throw new CommandRefused(
      command,
      `${candidate.businessName} has no Bid on this Bid Request, and a Selection must be a Candidate with a Bid. ` +
        (open ? "Record its Bid first." : "Reopen bidding, with a reason, to record its Bid first."),
    );
  }
  return { ...candidate, bid };
}

/** The meeting: a Notice offered for this Bid Request, whose date it takes, or a typed date (D-082). */
async function meetingOf(
  tx: Tx,
  command: string,
  associationId: string,
  input: Pick<SelectionInput, "bidRequestId" | "noticeId" | "meetingOn">,
): Promise<{ meetingOn: string; noticeId: string | null; noticeVersion: number | null }> {
  const noticeId = optionalText(input.noticeId);
  if (noticeId) {
    const notice = (await meetingNoticesFor(tx, associationId, input.bidRequestId)).find((offered) => offered.noticeId === noticeId);
    if (!notice) {
      throw new CommandRefused(command, "Choose a Board Meeting whose Notice carries this Bid Request, or type the meeting date.");
    }
    return { meetingOn: notice.meetingDate, noticeId, noticeVersion: notice.version };
  }
  const typed = optionalText(input.meetingOn);
  if (!typed) throw new CommandRefused(command, "Choose the meeting's Notice, or type the meeting date.");
  if (!isCalendarDate(typed)) throw new CommandRefused(command, "The meeting date must be a date such as 2026-12-15.");
  return { meetingOn: typed, noticeId: null, noticeVersion: null };
}

// ---------------------------------------------------------------------------
// Undoing a failed Selection (D-045)
// ---------------------------------------------------------------------------

export const undoSelection = defineCommand<{ associationId: string; bidRequestId: string; reason: string }, void>({
  name: "bid_request.undo_selection",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    const selection = await standingSelection(tx, this.name, input.bidRequestId);
    const reason = requiredText(this.name, "The reason for undoing the Selection", input.reason);

    await tx
      .insertInto("selectionUndo")
      .values({
        selectionId: selection.id,
        associationId,
        bidRequestId: input.bidRequestId,
        undoneAt: now,
        reason,
        undoneById: actor.id,
        undoneByName: actor.name,
      })
      .execute();
    await tx.updateTable("bidRequest").set({ state: "bidding_closed" }).where("id", "=", input.bidRequestId).execute();
    return {
      output: undefined,
      audit: { bidRequestId: input.bidRequestId, selectionId: selection.id, vendor: selection.businessName, reason },
    };
  },
});

// ---------------------------------------------------------------------------
// Attaching the signed Contract (D-047)
// ---------------------------------------------------------------------------

/**
 * Creates the Contract from the Selection and makes the Bid Request Contracted.
 * The form starts from the Selection: its Vendor as the party, the Bid Request's
 * title as the subject, and its first-year value, which is required here because
 * the Contract came from a Bid Request (D-099).
 */
export const attachSignedContract = defineCommand<
  { associationId: string; bidRequestId: string; signedFile: DocumentUpload } & ContractDetails,
  { contractId: string }
>({
  name: "bid_request.attach_contract",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const selection = await standingSelection(context.tx, this.name, input.bidRequestId);
    if (input.firstYearValueCents === null || input.firstYearValueCents === undefined) {
      throw new CommandRefused(
        this.name,
        `The first-year value is required for a Contract from a Bid Request. The Selection recorded ${formatDollars(selection.firstYearValueCents)}.`,
      );
    }

    const { contractId, details, signedFile } = await createContract(this.name, context, input, selection.id);
    await context.tx.updateTable("bidRequest").set({ state: "contracted" }).where("id", "=", input.bidRequestId).execute();
    return {
      output: { contractId },
      audit: { bidRequestId: input.bidRequestId, selectionId: selection.id, contractId, ...details, signedFile },
    };
  },
});

/** The Selection standing on a Selected Bid Request: the one not undone. */
async function standingSelection(tx: Tx, command: string, bidRequestId: string) {
  const request = isId(bidRequestId) ? await bidRequestOf(tx, command, bidRequestId) : null;
  if (!request) throw new CommandRefused(command, "There is no such Bid Request.");
  switch (request.state) {
    case "open":
    case "bidding_closed":
      throw new CommandRefused(command, "No Selection is recorded on this Bid Request.");
    case "contracted":
      throw new CommandRefused(command, "This Bid Request is Contracted: its signed Contract is attached.");
    case "cancelled":
      throw new CommandRefused(command, "This Bid Request is Cancelled.");
  }
  const selection = await tx
    .selectFrom("selection")
    .innerJoin("candidate", "candidate.id", "selection.candidateId")
    .leftJoin("selectionUndo", "selectionUndo.selectionId", "selection.id")
    .select(["selection.id", "selection.firstYearValueCents", "candidate.businessName"])
    .where("selection.bidRequestId", "=", bidRequestId)
    .where("selectionUndo.selectionId", "is", null)
    .executeTakeFirstOrThrow();
  return { ...selection, firstYearValueCents: Number(selection.firstYearValueCents) };
}

// ---------------------------------------------------------------------------
// Reading Selections and the meetings to pick from
// ---------------------------------------------------------------------------

/** A Board Meeting whose published Notice carries the Bid Request on its agenda, as of its current version. */
export interface MeetingNotice {
  noticeId: string;
  version: number;
  meetingKind: MeetingKind;
  /** YYYY-MM-DD. */
  meetingDate: string;
  /** HH:MM, as the Notice's other readers give it. */
  startTime: string;
}

/**
 * The meetings a Selection's picker offers first (D-082): Board Meetings whose
 * current published version carries this Bid Request on its agenda, and which
 * have not been withdrawn. Latest meeting first.
 */
export async function meetingNoticesFor(tx: Tx, associationId: string, bidRequestId: string): Promise<MeetingNotice[]> {
  const carrying = await tx
    .selectFrom("noticeVersionAgendaItem")
    .select("noticeVersionId")
    .where("associationId", "=", associationId)
    .where("bidRequestId", "=", bidRequestId)
    .execute();
  if (carrying.length === 0) return [];
  const carries = new Set(carrying.map((item) => item.noticeVersionId));
  const current = await tx
    .selectFrom("noticeVersion")
    .select(["id", "noticeId", "version", "meetingType", "meetingKind", "meetingDate", "startTime"])
    .distinctOn("noticeId")
    .where("associationId", "=", associationId)
    .orderBy("noticeId")
    .orderBy("version", "desc")
    .execute();
  const withdrawn = new Set(
    (await tx.selectFrom("noticeWithdrawal").select("noticeId").where("associationId", "=", associationId).execute()).map(
      (row) => row.noticeId,
    ),
  );
  return current
    .filter((version) => version.meetingType === "board_meeting" && carries.has(version.id) && !withdrawn.has(version.noticeId))
    .map(({ noticeId, version, meetingKind, meetingDate, startTime }) => ({
      noticeId,
      version,
      meetingKind,
      meetingDate,
      startTime: clockTime(startTime),
    }))
    .sort((a, b) => (b.meetingDate + b.startTime).localeCompare(a.meetingDate + a.startTime));
}

/** A Selection as recorded, with its undoing and its Contract when it has them. */
export interface SelectionView {
  id: string;
  recordedAt: Date;
  /** The Manager who recorded it. */
  recordedBy: string;
  candidateId: string;
  vendor: string;
  /** The Bid version the Board had when it chose. */
  bid: { version: number; amountCents: number | null; priceBasis: PriceBasis };
  /** The meeting's date: a linked Notice's current one, otherwise as typed. */
  meetingOn: string;
  /** The meeting's Notice, as it now stands (D-082). */
  notice: { noticeId: string; version: number; withdrawn: boolean } | null;
  firstYearValueCents: number;
  /** What it was recorded with a warning for: a future meeting (D-149), a Candidate marked Not considered (D-110). */
  warnings: string[];
  undone: { at: Date; by: string; reason: string } | null;
  contract: { contractId: string; party: string; subject: string } | null;
}

/** Every Selection on a Bid Request, oldest first. At most the last one stands. */
export async function selectionsOf(tx: Tx, associationId: string, bidRequestId: string): Promise<SelectionView[]> {
  const rows = await tx
    .selectFrom("selection")
    .innerJoin("candidate", "candidate.id", "selection.candidateId")
    .innerJoin("bidVersion", "bidVersion.id", "selection.bidVersionId")
    .leftJoin("selectionUndo", "selectionUndo.selectionId", "selection.id")
    .leftJoin("contract", "contract.selectionId", "selection.id")
    .select([
      "selection.id",
      "selection.recordedAt",
      "selection.recordedByName",
      "selection.candidateId",
      "candidate.businessName",
      "bidVersion.version as bidVersion",
      "bidVersion.amountCents",
      "bidVersion.priceBasis",
      "selection.meetingOn",
      "selection.noticeId",
      "selection.firstYearValueCents",
      "selection.warnings",
      "selectionUndo.undoneAt",
      "selectionUndo.undoneByName",
      "selectionUndo.reason",
      "contract.id as contractId",
    ])
    .where("selection.associationId", "=", associationId)
    .where("selection.bidRequestId", "=", bidRequestId)
    .orderBy("selection.recordedAt")
    .orderBy("selection.sequence")
    .execute();
  if (rows.length === 0) return [];

  const noticeIds = [...new Set(rows.flatMap((row) => (row.noticeId ? [row.noticeId] : [])))];
  const notices =
    noticeIds.length === 0
      ? new Map<string, { version: number; meetingDate: string }>()
      : new Map(
          (
            await tx
              .selectFrom("noticeVersion")
              .select(["noticeId", "version", "meetingDate"])
              .distinctOn("noticeId")
              .where("noticeId", "in", noticeIds)
              .orderBy("noticeId")
              .orderBy("version", "desc")
              .execute()
          ).map((version) => [version.noticeId, version]),
        );
  const withdrawn =
    noticeIds.length === 0
      ? new Set<string>()
      : new Set(
          (await tx.selectFrom("noticeWithdrawal").select("noticeId").where("noticeId", "in", noticeIds).execute()).map(
            (row) => row.noticeId,
          ),
        );
  const contractIds = rows.flatMap((row) => (row.contractId ? [row.contractId] : []));
  const contracts =
    contractIds.length === 0
      ? new Map<string, { party: string; subject: string }>()
      : new Map(
          (
            await tx
              .selectFrom("contractVersion")
              .select(["contractId", "party", "subject"])
              .distinctOn("contractId")
              .where("contractId", "in", contractIds)
              .orderBy("contractId")
              .orderBy("version", "desc")
              .execute()
          ).map((version) => [version.contractId, version]),
        );

  return rows.map((row) => {
    const notice = row.noticeId ? notices.get(row.noticeId) : undefined;
    const contract = row.contractId ? contracts.get(row.contractId) : undefined;
    return {
      id: row.id,
      recordedAt: row.recordedAt,
      recordedBy: row.recordedByName,
      candidateId: row.candidateId,
      vendor: row.businessName,
      bid: {
        version: row.bidVersion,
        amountCents: row.amountCents === null ? null : Number(row.amountCents),
        priceBasis: row.priceBasis,
      },
      meetingOn: notice?.meetingDate ?? row.meetingOn,
      notice:
        row.noticeId && notice
          ? { noticeId: row.noticeId, version: notice.version, withdrawn: withdrawn.has(row.noticeId) }
          : null,
      firstYearValueCents: Number(row.firstYearValueCents),
      warnings: row.warnings,
      undone:
        row.undoneAt && row.undoneByName && row.reason
          ? { at: row.undoneAt, by: row.undoneByName, reason: row.reason }
          : null,
      contract: row.contractId && contract ? { contractId: row.contractId, ...contract } : null,
    };
  });
}

// ---------------------------------------------------------------------------

async function timeZoneOf(tx: Tx, associationId: string): Promise<string> {
  const { timeZone } = await tx
    .selectFrom("association")
    .select("timeZone")
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  return timeZone;
}

function isId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}
