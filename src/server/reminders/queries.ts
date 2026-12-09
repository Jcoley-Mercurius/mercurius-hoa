import { sql } from "kysely";

import type { Database, Tx } from "@/server/db/database";
import { workingContent } from "@/server/notices/content";
import {
  openReminders,
  reminderCounts,
  type DraftNotice,
  type LastActed,
  type Reminder,
  type ReminderSnapshot,
  type SnapshotBidRequest,
} from "./reminders";

/**
 * Reads an Association's records into the Reminders module's snapshot (D-131,
 * D-133). Nothing here decides anything: the module does.
 */

/**
 * Every open Reminder for an Association at `now`, most urgent first. One that
 * has left Mercurius HOA has none: its records are read-only (D-073).
 */
export async function listReminders(database: Database, associationId: string, now: Date): Promise<Reminder[]> {
  return database.inAssociation(associationId, async (tx) => {
    const departure = await tx
      .selectFrom("associationDeparture")
      .select("associationId")
      .where("associationId", "=", associationId)
      .executeTakeFirst();
    return departure ? [] : openReminders(await loadSnapshot(tx, associationId), now);
  });
}

/** The overdue count beside each Association in the switcher (D-134), by Association. */
export async function overdueCounts(
  database: Database,
  associationIds: readonly string[],
  now: Date,
): Promise<Map<string, number>> {
  const counts = await Promise.all(
    associationIds.map(async (id) => [id, reminderCounts(await listReminders(database, id, now)).overdue] as const),
  );
  return new Map(counts);
}

/** The records, stored actions and last actors the Reminders are worked out from. */
export async function loadSnapshot(tx: Tx, associationId: string): Promise<ReminderSnapshot> {
  const association = await tx
    .selectFrom("association")
    .select(["timeZone", "membersMeetingNoticeDays", "boardMeetingBylawsOwnRule"])
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();

  const [draftNotices, bidRequests, actions] = await Promise.all([
    loadDraftNotices(tx, associationId),
    loadBidRequests(tx, associationId),
    tx
      .selectFrom("reminderAction")
      .select(["kind", "subject", "recordedAt"])
      .where("associationId", "=", associationId)
      .execute(),
  ]);

  const lastActed = new Map<string, LastActed>([
    ...(await lastManagerActions(tx, associationId, "noticeId", "notice", draftNotices.map((n) => n.id))),
    ...(await lastManagerActions(tx, associationId, "bidRequestId", "bid_request", bidRequests.map((b) => b.id))),
  ]);

  return {
    associationId,
    timeZone: association.timeZone,
    noticeSettings: {
      membersMeetingNoticeDays: association.membersMeetingNoticeDays,
      boardMeetingBylawsOwnRule: association.boardMeetingBylawsOwnRule,
    },
    draftNotices,
    bidRequests,
    actions,
    lastActed,
  };
}

/** Notices with no published version: drafts (D-010). */
async function loadDraftNotices(tx: Tx, associationId: string): Promise<DraftNotice[]> {
  const rows = await tx
    .selectFrom("notice")
    .select("id")
    .where("associationId", "=", associationId)
    .where(({ not, exists, selectFrom }) =>
      not(exists(selectFrom("noticeVersion").select("id").whereRef("noticeVersion.noticeId", "=", "notice.id"))),
    )
    .execute();
  const drafts: DraftNotice[] = [];
  for (const { id } of rows) {
    const working = await workingContent(tx, id);
    if (working) drafts.push({ ...working, id });
  }
  return drafts;
}

/** Every Bid Request, with the latest Referral or "No Marketplace Vendor fits" to arrive on it (D-109). */
async function loadBidRequests(tx: Tx, associationId: string): Promise<SnapshotBidRequest[]> {
  const [requests, referrals, noFits] = await Promise.all([
    tx
      .selectFrom("bidRequest")
      .select(["id", "title", "state", "bidDueOn"])
      .where("associationId", "=", associationId)
      .execute(),
    tx
      .selectFrom("referral")
      .select(["bidRequestId", (eb) => eb.fn.max("madeAt").as("at")])
      .where("associationId", "=", associationId)
      .groupBy("bidRequestId")
      .execute(),
    tx
      .selectFrom("referralNoFit")
      .innerJoin("referralRequest", "referralRequest.id", "referralNoFit.referralRequestId")
      .select(["referralRequest.bidRequestId", "referralNoFit.answeredAt as at"])
      .where("referralNoFit.associationId", "=", associationId)
      .execute(),
  ]);
  const arrivals = new Map<string, SnapshotBidRequest["lastArrival"]>();
  const note = (bidRequestId: string, kind: "referral" | "no_fit", at: Date) => {
    const current = arrivals.get(bidRequestId);
    if (!current || at > current.at) arrivals.set(bidRequestId, { kind, at });
  };
  for (const row of referrals) note(row.bidRequestId, "referral", new Date(row.at));
  for (const row of noFits) note(row.bidRequestId, "no_fit", new Date(row.at));
  return requests.map((request) => ({ ...request, lastArrival: arrivals.get(request.id) ?? null }));
}

/**
 * Who last acted on each record, from the audit log: the latest Manager entry
 * naming it (D-134). Recording that a Manager opened it doesn't count.
 */
async function lastManagerActions(
  tx: Tx,
  associationId: string,
  detailKey: "noticeId" | "bidRequestId",
  kind: "notice" | "bid_request",
  ids: readonly string[],
): Promise<[string, LastActed][]> {
  if (ids.length === 0) return [];
  const recordId = sql<string>`detail->>${detailKey}`;
  const rows = await tx
    .selectFrom("auditLog")
    .select([recordId.as("recordId"), "actorName", "occurredAt"])
    .where("associationId", "=", associationId)
    .where("actorKind", "=", "manager")
    .where("command", "not like", "reminder.%")
    .where(recordId, "in", [...ids])
    .orderBy("occurredAt", "desc")
    .orderBy("id", "desc")
    .execute();
  const latest = new Map<string, LastActed>();
  for (const row of rows) {
    const key = `${kind}:${row.recordId}`;
    if (!latest.has(key)) latest.set(key, { name: row.actorName, at: row.occurredAt });
  }
  return [...latest];
}
