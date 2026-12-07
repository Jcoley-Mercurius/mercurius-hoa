import { randomUUID } from "node:crypto";

import { localDate } from "@/server/clock/calendar";
import { CommandRefused, defineCommand, type CommandContext } from "@/server/commands/command";
import { isCalendarDate, optionalText, requiredText } from "@/server/commands/fields";
import type { Tx } from "@/server/db/database";
import type { BidListCause } from "@/server/db/schema.generated";
import { formatCalendarDate } from "@/lib/format";
import { prepareBidList, type BidListCandidate } from "./bid-list";
import { bidRequestOf } from "./commands";

/**
 * The Bid Request past Open (D-042, D-044, D-046).
 *
 * - The Manager closes bidding explicitly, with the close date and the typed
 *   authorising director. The app prompts once the due date has passed but never
 *   closes by itself. Candidates still awaiting become no response; no new
 *   Candidates or Bids can be added, and the Scope Lines lock.
 * - Closing prepares the Bid List. It reads as ready, not yet published, until
 *   the Manager Publishes it (that comes with the Owner Area).
 * - Reopening is a recorded action with a reason, not an undo: the close and its
 *   Bid List stay on record, and no outcome is changed back.
 * - A Bid corrected after close is a new version with its reason, and the Bid
 *   List gets a new version (recordBid calls prepareBidListVersion).
 * - Cancelling, with a reason, from any state before Contracted, closes bidding.
 *   A Bid List is still prepared when there are Bids for it.
 */

export const closeBidding = defineCommand<
  { associationId: string; bidRequestId: string; closedOn: string; authorisingDirector: string },
  { bidListVersion: number | null }
>({
  name: "bid_request.close_bidding",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const request = await bidRequestOf(context.tx, this.name, input.bidRequestId);
    if (request.state === "cancelled") throw new CommandRefused(this.name, "This Bid Request is Cancelled.");
    if (request.state !== "open") throw new CommandRefused(this.name, "Bidding is already closed.");

    const closed = await recordClose(this.name, context, {
      bidRequestId: input.bidRequestId,
      openedAt: request.createdAt,
      closedOn: input.closedOn,
      authorisingDirector: input.authorisingDirector,
    });
    return {
      output: { bidListVersion: closed.bidList?.version ?? null },
      audit: { bidRequestId: input.bidRequestId, ...closed },
    };
  },
});

/**
 * Closes an Open Bid Request's bidding as of a date, authorised by a typed
 * director: awaiting Candidates become no response, the state moves to Bidding
 * closed, the close is recorded and the Bid List prepared. Closing bidding and
 * recording a Selection from Open (D-045) both close this way.
 */
export async function recordClose(
  command: string,
  { tx, now, actor, associationId }: CommandContext,
  input: { bidRequestId: string; openedAt: Date; closedOn: string; authorisingDirector: string },
) {
  const timeZone = await timeZoneOf(tx, associationId);
  const closedOn = await closeDate(tx, command, input.bidRequestId, input.closedOn, {
    today: localDate(now, timeZone),
    openedOn: localDate(input.openedAt, timeZone),
  });
  const authorisingDirector = requiredText(command, "The authorising director", input.authorisingDirector);

  const noResponse = await awaitingBecomeNoResponse(tx, input.bidRequestId);
  await tx.updateTable("bidRequest").set({ state: "bidding_closed" }).where("id", "=", input.bidRequestId).execute();
  await tx
    .insertInto("biddingEvent")
    .values({
      id: randomUUID(),
      associationId,
      bidRequestId: input.bidRequestId,
      occurredAt: now,
      kind: "closed",
      actorId: actor.id,
      actorName: actor.name,
      closedOn,
      authorisingDirector,
    })
    .execute();
  const bidList = await prepareBidListVersion(tx, {
    associationId,
    bidRequestId: input.bidRequestId,
    now,
    closedOn,
    cause: "bidding_closed",
  });
  return { closedOn, authorisingDirector, noResponse, bidList };
}

export const reopenBidding = defineCommand<{ associationId: string; bidRequestId: string; reason: string }, void>({
  name: "bid_request.reopen_bidding",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    const request = await bidRequestOf(tx, this.name, input.bidRequestId);
    if (request.state === "open") throw new CommandRefused(this.name, "Bidding is already open.");
    if (request.state === "cancelled") throw new CommandRefused(this.name, "A Cancelled Bid Request can't be reopened.");
    if (request.state === "contracted") throw new CommandRefused(this.name, "A Contracted Bid Request can't be reopened.");
    if (request.state === "selected") {
      throw new CommandRefused(this.name, "The Board's Selection is recorded. Undo it, with a reason, before reopening bidding.");
    }
    const reason = requiredText(this.name, "The reason for reopening bidding", input.reason);

    await tx.updateTable("bidRequest").set({ state: "open" }).where("id", "=", input.bidRequestId).execute();
    await tx
      .insertInto("biddingEvent")
      .values({
        id: randomUUID(),
        associationId,
        bidRequestId: input.bidRequestId,
        occurredAt: now,
        kind: "reopened",
        actorId: actor.id,
        actorName: actor.name,
        reason,
      })
      .execute();
    return {
      output: undefined,
      audit: { bidRequestId: input.bidRequestId, reason, closedOn: await currentCloseDate(tx, input.bidRequestId) },
    };
  },
});

export const cancelBidRequest = defineCommand<
  { associationId: string; bidRequestId: string; reason: string },
  { bidListVersion: number | null }
>({
  name: "bid_request.cancel",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    // Any state before Contracted, which is terminal (D-042).
    const request = await bidRequestOf(tx, this.name, input.bidRequestId);
    if (request.state === "cancelled") throw new CommandRefused(this.name, "This Bid Request is already Cancelled.");
    if (request.state === "contracted") {
      throw new CommandRefused(this.name, "This Bid Request is Contracted: its Contract is signed, so it can't be cancelled.");
    }
    const reason = requiredText(this.name, "The reason for cancelling", input.reason);

    // Cancelling an Open Bid Request closes bidding as of today.
    const closesBidding = request.state === "open";
    const closedOn = closesBidding ? localDate(now, await timeZoneOf(tx, associationId)) : null;
    const noResponse = closesBidding ? await awaitingBecomeNoResponse(tx, input.bidRequestId) : [];

    await tx.updateTable("bidRequest").set({ state: "cancelled" }).where("id", "=", input.bidRequestId).execute();
    await tx
      .insertInto("biddingEvent")
      .values({
        id: randomUUID(),
        associationId,
        bidRequestId: input.bidRequestId,
        occurredAt: now,
        kind: "cancelled",
        actorId: actor.id,
        actorName: actor.name,
        closedOn,
        reason,
      })
      .execute();
    // Once closed, the Bid List was prepared at close and nothing about it changes.
    const bidList = closedOn
      ? await prepareBidListVersion(tx, { associationId, bidRequestId: input.bidRequestId, now, closedOn, cause: "cancelled" })
      : null;

    return {
      output: { bidListVersion: bidList?.version ?? null },
      audit: { bidRequestId: input.bidRequestId, reason, from: request.state, closedOn, noResponse, bidList },
    };
  },
});

// ---------------------------------------------------------------------------
// The Bid List (D-046)
// ---------------------------------------------------------------------------

/**
 * Prepares the next Bid List version from each Candidate's latest Bid. With no
 * Bid to list, none is prepared, unless an earlier version needs replacing.
 * Returns the version and what it lists, for the audit entry.
 */
export async function prepareBidListVersion(
  tx: Tx,
  input: {
    associationId: string;
    bidRequestId: string;
    now: Date;
    closedOn: string;
    cause: BidListCause;
    /** The Bid version a correction recorded. */
    bidVersionId?: string;
  },
): Promise<{ version: number; vendors: string[] } | null> {
  const entries = prepareBidList(await bidListCandidates(tx, input.bidRequestId));
  const previous = await tx
    .selectFrom("bidListVersion")
    .select("version")
    .where("bidRequestId", "=", input.bidRequestId)
    .orderBy("version", "desc")
    .executeTakeFirst();
  if (entries.length === 0 && !previous) return null;

  const id = randomUUID();
  const version = (previous?.version ?? 0) + 1;
  await tx
    .insertInto("bidListVersion")
    .values({
      id,
      associationId: input.associationId,
      bidRequestId: input.bidRequestId,
      version,
      preparedAt: input.now,
      closedOn: input.closedOn,
      cause: input.cause,
      bidVersionId: input.bidVersionId ?? null,
    })
    .execute();
  if (entries.length > 0) {
    await tx
      .insertInto("bidListEntry")
      .values(
        entries.map((entry, index) => ({
          associationId: input.associationId,
          bidRequestId: input.bidRequestId,
          bidListVersionId: id,
          position: index + 1,
          candidateId: entry.candidateId,
          bidVersionId: entry.bidVersionId,
        })),
      )
      .execute();
  }
  return { version, vendors: entries.map((entry) => entry.businessName) };
}

/** Each Candidate with the latest version of its Bid, for Bid List preparation. */
async function bidListCandidates(tx: Tx, bidRequestId: string): Promise<BidListCandidate[]> {
  const candidates = await tx
    .selectFrom("candidate")
    .select(["id", "businessName", "outcome", "notConsideredAt", "notConsideredReason"])
    .where("bidRequestId", "=", bidRequestId)
    .execute();
  const latest = await tx
    .selectFrom("bidVersion")
    .select(["id", "candidateId", "amountCents", "priceBasis", "receivedOn"])
    .distinctOn("candidateId")
    .where("bidRequestId", "=", bidRequestId)
    .orderBy("candidateId")
    .orderBy("version", "desc")
    .execute();
  const bidOf = new Map(latest.map((bid) => [bid.candidateId, bid]));
  return candidates.map((candidate) => {
    const bid = bidOf.get(candidate.id);
    return {
      id: candidate.id,
      businessName: candidate.businessName,
      outcome: candidate.outcome,
      notConsidered:
        candidate.notConsideredAt && candidate.notConsideredReason
          ? { at: candidate.notConsideredAt, reason: candidate.notConsideredReason }
          : null,
      bid: bid
        ? {
            latest: {
              id: bid.id,
              amountCents: bid.amountCents === null ? null : Number(bid.amountCents),
              priceBasis: bid.priceBasis,
              receivedOn: bid.receivedOn,
            },
          }
        : null,
    };
  });
}

/** The date bidding was last closed, by closing or by cancelling an Open Bid Request; null if never. */
export async function currentCloseDate(tx: Tx, bidRequestId: string): Promise<string | null> {
  const close = await tx
    .selectFrom("biddingEvent")
    .select("closedOn")
    .where("bidRequestId", "=", bidRequestId)
    .where("closedOn", "is not", null)
    .orderBy("occurredAt", "desc")
    .orderBy("sequence", "desc")
    .executeTakeFirst();
  return close?.closedOn ?? null;
}

// ---------------------------------------------------------------------------

/** Anyone still awaiting at close becomes no response (D-043). Returns their names. */
async function awaitingBecomeNoResponse(tx: Tx, bidRequestId: string): Promise<string[]> {
  const rows = await tx
    .updateTable("candidate")
    .set({ outcome: "no_response" })
    .where("bidRequestId", "=", bidRequestId)
    .where("outcome", "=", "awaiting")
    .returning("businessName")
    .execute();
  return rows.map((row) => row.businessName).sort();
}

/**
 * The close date: on the Association's calendar, not after today, not before the
 * Bid Request was opened, and not before a Bid already recorded was received.
 */
async function closeDate(
  tx: Tx,
  command: string,
  bidRequestId: string,
  value: string,
  { today, openedOn }: { today: string; openedOn: string },
): Promise<string> {
  const closedOn = optionalText(value);
  if (!closedOn) throw new CommandRefused(command, "The close date is required.");
  if (!isCalendarDate(closedOn)) throw new CommandRefused(command, "The close date must be a date such as 2026-12-15.");
  if (closedOn > today) throw new CommandRefused(command, "The close date can't be after today.");
  if (closedOn < openedOn) {
    throw new CommandRefused(
      command,
      `The close date can't be before the Bid Request was opened, on ${formatCalendarDate(openedOn)}.`,
    );
  }
  const later = await tx
    .selectFrom("bidVersion")
    .innerJoin("candidate", "candidate.id", "bidVersion.candidateId")
    .select(["candidate.businessName", "bidVersion.receivedOn"])
    .where("bidVersion.bidRequestId", "=", bidRequestId)
    .where("bidVersion.receivedOn", ">", closedOn)
    .orderBy("bidVersion.receivedOn", "desc")
    .executeTakeFirst();
  if (later) {
    throw new CommandRefused(
      command,
      `${later.businessName}'s Bid was received on ${formatCalendarDate(later.receivedOn)}, after that close date.`,
    );
  }
  return closedOn;
}

async function timeZoneOf(tx: Tx, associationId: string): Promise<string> {
  const { timeZone } = await tx
    .selectFrom("association")
    .select("timeZone")
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  return timeZone;
}
