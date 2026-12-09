import { sql } from "kysely";

import { bidListAwaitsPublish } from "@/server/bid-requests/bid-list";
import type { Database, Tx } from "@/server/db/database";
import { changedParts, publishedVersions, withdrawals, workingContent, type NoticeContent } from "@/server/notices/content";
import { checklistLines, dutyRecords, dutySettingsOf, firstAffidavits } from "@/server/notices/duty-checklist";
import {
  openReminders,
  reminderCounts,
  type DraftNotice,
  type LastActed,
  type Reminder,
  type ReminderSnapshot,
  type SnapshotAccessRequest,
  type SnapshotBidRequest,
  type SnapshotContract,
  type SnapshotNotice,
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
    return departure ? [] : openReminders(await loadSnapshot(tx, associationId, now), now);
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
export async function loadSnapshot(tx: Tx, associationId: string, now: Date): Promise<ReminderSnapshot> {
  const association = await tx
    .selectFrom("association")
    .select(["timeZone", "membersMeetingNoticeDays", "boardMeetingBylawsOwnRule", "declaredParcelCount"])
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();

  const [notices, bidRequests, contracts, accessRequests, onRoster, actions] = await Promise.all([
    loadNotices(tx, associationId, now),
    loadBidRequests(tx, associationId),
    loadContracts(tx, associationId),
    loadAccessRequests(tx, associationId),
    rosterParcelCount(tx, associationId),
    tx
      .selectFrom("reminderAction")
      .select(["kind", "subject", "recordedAt"])
      .where("associationId", "=", associationId)
      .execute(),
  ]);

  // Only a published Notice can be withdrawn, so every draft is among them (D-010).
  const draftNotices: DraftNotice[] = notices.filter((n) => !n.published).map((n) => ({ ...n.meeting, id: n.id }));

  const lastActed = new Map<string, LastActed>([
    ...(await lastManagerActions(tx, associationId, "noticeId", "notice", notices.map((n) => n.id))),
    ...(await lastManagerActions(tx, associationId, "bidRequestId", "bid_request", bidRequests.map((b) => b.id))),
    ...(await lastManagerActions(tx, associationId, "contractId", "contract", contracts.map((c) => c.id))),
    ...(await lastManagerActions(tx, associationId, "accessRequestId", "access_request", accessRequests.map((a) => a.id))),
    ...(await lastRosterAction(tx, associationId)),
  ]);

  return {
    associationId,
    timeZone: association.timeZone,
    noticeSettings: {
      membersMeetingNoticeDays: association.membersMeetingNoticeDays,
      boardMeetingBylawsOwnRule: association.boardMeetingBylawsOwnRule,
    },
    draftNotices,
    notices,
    bidRequests,
    contracts,
    accessRequests,
    parcelCounts: { declared: association.declaredParcelCount, onRoster },
    actions,
    lastActed,
  };
}

/**
 * Every Notice not withdrawn, drafts included: the meeting and agenda as last
 * published (or as drafted), its posted documents not yet Published (D-080), the
 * open lines of its notice duty checklist (D-079), and whether its agenda changed
 * since the latest Board Packet version sent (D-082).
 */
async function loadNotices(tx: Tx, associationId: string, now: Date): Promise<SnapshotNotice[]> {
  const [ids, versions, withdrawn, { timeZone, settings }, records, affidavits, waiting, sentPackets] = await Promise.all([
    tx.selectFrom("notice").select("id").where("associationId", "=", associationId).execute(),
    publishedVersions(tx, associationId),
    withdrawals(tx, associationId),
    dutySettingsOf(tx, associationId),
    dutyRecords(tx, associationId),
    firstAffidavits(tx, associationId),
    postedDocumentsWaiting(tx, associationId),
    latestSentPackets(tx, associationId),
  ]);
  const notices: SnapshotNotice[] = [];
  for (const { id } of ids) {
    if (withdrawn.has(id)) continue;
    const published = versions.get(id) ?? [];
    const latest = published.at(-1);
    const content: NoticeContent | null = latest?.content ?? (await workingContent(tx, id));
    if (!content) continue;
    const openDuties = latest
      ? checklistLines(latest, {
          timeZone,
          settings,
          records: records.get(id),
          affidavitUploadedAt: affidavits.get(id) ?? null,
          now,
        })
          .filter((line) => line.status.outcome === "open")
          .map((line) => ({ duty: line.duty, dueAt: line.dueAt }))
      : [];
    notices.push({
      id,
      meeting: content,
      published: latest !== undefined,
      agendaBidRequestIds: content.agenda.flatMap((item) => (item.bidRequestId ? [item.bidRequestId] : [])),
      postedDocumentsWaiting: waiting.get(id) ?? [],
      openDuties,
      agendaChangedSinceSent: agendaChangedSince(published, sentPackets.get(id)),
    });
  }
  return notices;
}

/**
 * The titles of documents on each Notice's agenda as drafted, posted to the
 * Owner Area, whose latest version isn't Published (D-080), by Notice id. Removed
 * documents, and documents on removed Agenda Items, are left out.
 */
async function postedDocumentsWaiting(tx: Tx, associationId: string): Promise<Map<string, string[]>> {
  const rows = await tx
    .selectFrom("agendaItemDocument as d")
    .innerJoin("agendaItem as i", "i.id", "d.agendaItemId")
    .innerJoin(
      (eb) =>
        eb
          .selectFrom("agendaItemDocumentVersion")
          .select(["id", "documentId", "title"])
          .distinctOn("documentId")
          .where("associationId", "=", associationId)
          .orderBy("documentId")
          .orderBy("version", "desc")
          .as("v"),
      (join) => join.onRef("v.documentId", "=", "d.id"),
    )
    .leftJoin("agendaItemDocumentPublication as p", "p.documentVersionId", "v.id")
    .select(["i.noticeId", "v.title"])
    .where("d.associationId", "=", associationId)
    .where("d.posted", "=", true)
    .where("d.removedAt", "is", null)
    .where("i.position", "is not", null)
    .where("p.documentVersionId", "is", null)
    .orderBy("i.position")
    .orderBy("d.attachedAt")
    .execute();
  const byNotice = new Map<string, string[]>();
  for (const row of rows) byNotice.set(row.noticeId, [...(byNotice.get(row.noticeId) ?? []), row.title]);
  return byNotice;
}

/** The Notice version printed by each Notice's latest Board Packet version that was sent: downloaded or shared (D-055). */
async function latestSentPackets(tx: Tx, associationId: string): Promise<Map<string, string>> {
  const rows = await tx
    .selectFrom("boardPacketVersion as b")
    .select(["b.noticeId", "b.noticeVersionId"])
    .distinctOn("b.noticeId")
    .where("b.associationId", "=", associationId)
    .where((eb) =>
      eb.or([
        eb.exists(eb.selectFrom("boardPacketDownload as d").select("d.id").whereRef("d.boardPacketVersionId", "=", "b.id")),
        eb.exists(eb.selectFrom("boardPacketShareLink as l").select("l.id").whereRef("l.boardPacketVersionId", "=", "b.id")),
      ]),
    )
    .orderBy("b.noticeId")
    .orderBy("b.version", "desc")
    .execute();
  return new Map(rows.map((row) => [row.noticeId, row.noticeVersionId]));
}

/**
 * When the agenda was first corrected after the sent packet's Notice version, if
 * the agenda as last published still differs from the one it prints (D-082).
 */
function agendaChangedSince(
  versions: readonly { id: string; publishedAt: Date; content: NoticeContent }[],
  printedVersionId: string | undefined,
): Date | null {
  const index = versions.findIndex((version) => version.id === printedVersionId);
  if (index < 0) return null;
  const printed = versions[index]!.content;
  const differs = (content: NoticeContent) => changedParts(printed, content).includes("agenda");
  if (!differs(versions.at(-1)!.content)) return null;
  return versions.slice(index + 1).find((version) => differs(version.content))!.publishedAt;
}

/**
 * Every Bid Request, with the latest Referral or "No Marketplace Vendor fits" to
 * arrive on it (D-109), its Referral Request, its Bid List waiting to be
 * Published (D-046), and when it was Cancelled.
 */
async function loadBidRequests(tx: Tx, associationId: string): Promise<SnapshotBidRequest[]> {
  const [requests, referrals, noFits, referralRequests, bidLists, cancellations] = await Promise.all([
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
    tx
      .selectFrom("referralRequest as r")
      .leftJoin("referralRequestWithdrawal as w", "w.referralRequestId", "r.id")
      .leftJoin("referralNoFit as n", "n.referralRequestId", "r.id")
      .select((eb) => [
        "r.bidRequestId",
        "w.withdrawnAt",
        "n.answeredAt as noFitAt",
        eb
          .selectFrom("referral")
          .select((count) => count.fn.countAll<string>().as("count"))
          .whereRef("referral.referralRequestId", "=", "r.id")
          .as("referrals"),
      ])
      .where("r.associationId", "=", associationId)
      .execute(),
    tx
      .selectFrom("bidListVersion as v")
      .leftJoin("bidListPublication as p", "p.bidListVersionId", "v.id")
      .select(["v.bidRequestId", "v.closedOn", "p.publishedAt"])
      .distinctOn("v.bidRequestId")
      .where("v.associationId", "=", associationId)
      .orderBy("v.bidRequestId")
      .orderBy("v.version", "desc")
      .execute(),
    tx
      .selectFrom("biddingEvent")
      .select(["bidRequestId", (eb) => eb.fn.max("occurredAt").as("at")])
      .where("associationId", "=", associationId)
      .where("kind", "=", "cancelled")
      .groupBy("bidRequestId")
      .execute(),
  ]);
  const arrivals = new Map<string, SnapshotBidRequest["lastArrival"]>();
  const note = (bidRequestId: string, kind: "referral" | "no_fit", at: Date) => {
    const current = arrivals.get(bidRequestId);
    if (!current || at > current.at) arrivals.set(bidRequestId, { kind, at });
  };
  for (const row of referrals) note(row.bidRequestId, "referral", new Date(row.at));
  for (const row of noFits) note(row.bidRequestId, "no_fit", new Date(row.at));
  const referralRequestOf = new Map(
    referralRequests.map((row) => [
      row.bidRequestId,
      { referrals: Number(row.referrals ?? 0), withdrawn: row.withdrawnAt !== null, noFit: row.noFitAt !== null },
    ]),
  );
  const bidListOf = new Map(bidLists.map((row) => [row.bidRequestId, row]));
  const cancelledAt = new Map(cancellations.map((row) => [row.bidRequestId, new Date(row.at)]));
  return requests.map((request) => {
    const bidList = bidListOf.get(request.id);
    return {
      ...request,
      lastArrival: arrivals.get(request.id) ?? null,
      referralRequest: referralRequestOf.get(request.id) ?? null,
      bidListWaiting:
        bidList && bidListAwaitsPublish(request.state, { published: bidList.publishedAt }) ? { closedOn: bidList.closedOn } : null,
      cancelledAt: request.state === "cancelled" ? (cancelledAt.get(request.id) ?? null) : null,
    };
  });
}

/**
 * Every Contract with an end date, as its latest version stands, and whether a
 * re-bid linked to it was opened since its latest renewal and isn't Cancelled
 * (D-049, D-136).
 */
async function loadContracts(tx: Tx, associationId: string): Promise<SnapshotContract[]> {
  const [latest, renewals, rebids] = await Promise.all([
    tx
      .selectFrom("contractVersion")
      .select(["contractId", "party", "subject", "endsOn"])
      .distinctOn("contractId")
      .where("associationId", "=", associationId)
      .orderBy("contractId")
      .orderBy("version", "desc")
      .execute(),
    tx
      .selectFrom("contractVersion")
      .select(["contractId", (eb) => eb.fn.max("recordedAt").as("at")])
      .where("associationId", "=", associationId)
      .where("change", "=", "renewed")
      .groupBy("contractId")
      .execute(),
    tx
      .selectFrom("bidRequest")
      .select(["rebidOfContractId", "createdAt"])
      .where("associationId", "=", associationId)
      .where("rebidOfContractId", "is not", null)
      .where("state", "!=", "cancelled")
      .execute(),
  ]);
  const renewedAt = new Map(renewals.map((row) => [row.contractId, new Date(row.at)]));
  return latest.flatMap((row) => {
    if (row.endsOn === null) return [];
    const since = renewedAt.get(row.contractId);
    const rebidOpen = rebids.some(
      (rebid) => rebid.rebidOfContractId === row.contractId && (!since || rebid.createdAt.getTime() > since.getTime()),
    );
    return [{ id: row.contractId, party: row.party, subject: row.subject, endsOn: row.endsOn, rebidOpen }];
  });
}

/** Access Requests whose latest decision is neither a grant nor a refusal: waiting, or held (D-058). */
async function loadAccessRequests(tx: Tx, associationId: string): Promise<SnapshotAccessRequest[]> {
  const [requests, decisions] = await Promise.all([
    tx
      .selectFrom("accessRequest")
      .select(["id", "name", "receivedOn"])
      .where("associationId", "=", associationId)
      .execute(),
    tx
      .selectFrom("accessRequestDecision")
      .select(["accessRequestId", "outcome"])
      .distinctOn("accessRequestId")
      .where("associationId", "=", associationId)
      .orderBy("accessRequestId")
      .orderBy("decidedAt", "desc")
      .orderBy("sequence", "desc")
      .execute(),
  ]);
  const outcome = new Map(decisions.map((row) => [row.accessRequestId, row.outcome]));
  return requests.flatMap((request) => {
    const latest = outcome.get(request.id);
    if (latest === "granted" || latest === "refused") return [];
    return [{ id: request.id, name: request.name, receivedOn: request.receivedOn, held: latest === "held" }];
  });
}

/** Parcels on the Roster, or null while there is no Roster: none was ever recorded (D-070). */
async function rosterParcelCount(tx: Tx, associationId: string): Promise<number | null> {
  const roster = await tx
    .selectFrom("rosterParcel")
    .select((eb) => [
      eb.fn.countAll<string>().as("ever"),
      eb.fn.count<string>("id").filterWhere("removedAt", "is", null).as("current"),
    ])
    .where("associationId", "=", associationId)
    .executeTakeFirstOrThrow();
  return Number(roster.ever) === 0 ? null : Number(roster.current);
}

/**
 * Who last acted on each record, from the audit log: the latest Manager entry
 * naming it (D-134). Recording that a Manager opened it doesn't count.
 */
async function lastManagerActions(
  tx: Tx,
  associationId: string,
  detailKey: "noticeId" | "bidRequestId" | "contractId" | "accessRequestId",
  kind: "notice" | "bid_request" | "contract" | "access_request",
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

/** Who last changed the Roster: the latest Manager entry from a Roster command, an export aside (D-134). */
async function lastRosterAction(tx: Tx, associationId: string): Promise<[string, LastActed][]> {
  const row = await tx
    .selectFrom("auditLog")
    .select(["actorName", "occurredAt"])
    .where("associationId", "=", associationId)
    .where("actorKind", "=", "manager")
    .where("command", "like", "roster.%")
    .where("command", "!=", "roster.export")
    .orderBy("occurredAt", "desc")
    .orderBy("id", "desc")
    .limit(1)
    .executeTakeFirst();
  return row ? [[`roster:${associationId}`, { name: row.actorName, at: row.occurredAt }]] : [];
}
