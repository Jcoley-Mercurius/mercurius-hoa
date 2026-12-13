import { sql } from "kysely";

import { inCatalog } from "@/lib/association-documents";
import { wordsFor } from "@/lib/words";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import {
  associationCalendar,
  associationDocumentsIn,
  isClosed,
  standingNoneConfirmations,
  type WorkspaceDocument,
} from "@/server/association-documents/queries";
import { ALL_CHECKLIST_SECTIONS, reconfirmsNone, type ChecklistSection } from "@/server/association-documents/section-status";
import { condominiumLines, contractsTicked, liveLaunch } from "@/server/associations/launch-checklist";
import { rosterParcelCount } from "@/server/associations/roster-count";
import { bidListAwaitsPublish } from "@/server/bid-requests/bid-list";
import { localInstant } from "@/server/clock/calendar";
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
import type { SnapshotDocuments } from "./documents";

/**
 * Reads an Association's records into the Reminders module's snapshot (D-131,
 * D-133). Nothing here decides anything: the module does.
 */

/**
 * Every open Reminder for an Association at `now`, most urgent first. One that
 * has left Mercurius HOA, or a demo archived by a reset, has none: its records
 * are read-only (D-073, D-157).
 */
export async function listReminders(database: Database, associationId: string, now: Date): Promise<Reminder[]> {
  return database.inAssociation(associationId, async (tx) => {
    const { rows } = await sql<{ readOnly: boolean }>`
      select public.association_read_only(${associationId}::uuid) as "readOnly"
    `.execute(tx);
    return rows[0]?.readOnly ? [] : openReminders(await loadSnapshot(tx, associationId, now), now);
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
    .select(["timeZone", "membersMeetingNoticeDays", "boardMeetingBylawsOwnRule", "declaredParcelCount", "governingChapter"])
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();

  const [notices, bidRequests, contracts, accessRequests, onRoster, documents, actions] = await Promise.all([
    loadNotices(tx, associationId, now),
    loadBidRequests(tx, associationId),
    loadContracts(tx, associationId),
    loadAccessRequests(tx, associationId),
    rosterParcelCount(tx, associationId),
    loadDocuments(tx, associationId, now, association.timeZone),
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
    ...(await lastManagerActions(tx, associationId, "contractId", "contract", [
      ...contracts.map((c) => c.id),
      ...documents.flaggedContracts.map((c) => c.id),
    ])),
    ...(await lastManagerActions(tx, associationId, "accessRequestId", "access_request", accessRequests.map((a) => a.id))),
    ...(await lastManagerActions(tx, associationId, "section", "document_section", ALL_CHECKLIST_SECTIONS)),
    ...(await lastManagerActions(tx, associationId, "documentId", "association_document", [
      ...documents.policies.map((p) => p.documentId),
      ...documents.openDuties.map((d) => d.documentId),
      ...documents.awaitingPosting.map((d) => d.documentId),
    ])),
    ...(await lastManagerActions(tx, associationId, "directorEntryId", "director", documents.directors.map((d) => d.id))),
    ...(await lastManagerCommand(tx, associationId, `roster:${associationId}`, ["roster.%"], ["roster.export"])),
    ...(await lastManagerCommand(tx, associationId, `unsorted:${associationId}`, [
      "association_document.upload_unsorted",
      "association_document.sort_unsorted",
    ])),
    ...(await lastManagerCommand(tx, associationId, `contracts:${associationId}`, [
      "contract.%",
      "association.tick_launch_contracts",
    ])),
    ...(await lastManagerCommand(tx, associationId, `site:${associationId}`, [
      "association.launch",
      "association.take_offline",
      "association.previous_website_%",
    ])),
  ]);

  return {
    associationId,
    timeZone: association.timeZone,
    words: wordsFor(association.governingChapter as GoverningChapter),
    noticeSettings: {
      governingChapter: association.governingChapter as GoverningChapter,
      membersMeetingNoticeDays: association.membersMeetingNoticeDays,
      boardMeetingBylawsOwnRule: association.boardMeetingBylawsOwnRule,
    },
    draftNotices,
    notices,
    bidRequests,
    contracts,
    accessRequests,
    parcelCounts: { declared: association.declaredParcelCount, onRoster },
    documents,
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
  const [ids, versions, withdrawn, { timeZone, settings, words }, records, affidavits, waiting, sentPackets, recordings] = await Promise.all([
    tx.selectFrom("notice").select("id").where("associationId", "=", associationId).execute(),
    publishedVersions(tx, associationId),
    withdrawals(tx, associationId),
    dutySettingsOf(tx, associationId),
    dutyRecords(tx, associationId),
    firstAffidavits(tx, associationId),
    postedDocumentsWaiting(tx, associationId),
    latestSentPackets(tx, associationId),
    postedRecordings(tx, associationId),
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
          words,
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
      videoConference: latest?.content.videoConference ? { recordingPosted: recordings.has(id) } : null,
    });
  }
  return notices;
}

/**
 * The Notices whose recording is in the Owner Area now: the recording Published
 * from the Notice, its latest version Published and not removed (D-265).
 */
async function postedRecordings(tx: Tx, associationId: string): Promise<Set<string>> {
  const rows = await tx
    .selectFrom("associationDocument as document")
    .innerJoin("associationDocumentVersion as version", "version.documentId", "document.id")
    .leftJoin("associationDocumentPublication as publication", "publication.documentVersionId", "version.id")
    .leftJoin("associationDocumentRemoval as removal", "removal.documentVersionId", "version.id")
    .select(["document.noticeId", "version.version", "publication.publishedAt", "removal.removedAt"])
    .where("document.associationId", "=", associationId)
    .where("document.noticeId", "is not", null)
    .orderBy("document.noticeId")
    .orderBy("version.version", "desc")
    .execute();
  const posted = new Set<string>();
  for (const [noticeId, versions] of Map.groupBy(rows, (row) => row.noticeId!)) {
    // Owners see the latest Published version, unless it was removed.
    const shown = versions.find((version) => version.publishedAt !== null);
    if (shown && shown.removedAt === null) posted.add(noticeId);
  }
  return posted;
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

/**
 * Association documents, copy-or-notice duties and launch as the lines in
 * documents.ts read them (D-139, D-147): the Workspace's own listing of the
 * documents, the launch the site is live from, and when each flagged Contract
 * without its document became a gap.
 */
async function loadDocuments(tx: Tx, associationId: string, now: Date, timeZone: string): Promise<SnapshotDocuments> {
  const [listing, { calendar }, launch, ticked, none, flagHistory] = await Promise.all([
    associationDocumentsIn(tx, associationId, now),
    associationCalendar(tx, associationId, now),
    liveLaunch(tx, associationId),
    contractsTicked(tx, associationId),
    standingNoneConfirmations(tx),
    tx
      .selectFrom("contractVersion")
      .select(["contractId", "recordedAt", "directorOfficerInterest", "conflictOfInterest"])
      .where("associationId", "=", associationId)
      .orderBy("contractId")
      .orderBy("version", "desc")
      .execute(),
  ]);
  const previousWebsiteClosed = launch
    ? (await tx
        .selectFrom("previousWebsiteRetired")
        .select("siteStatusEventId")
        .where("siteStatusEventId", "=", launch.id)
        .executeTakeFirst()) !== undefined
    : false;

  const inSection = (section: ChecklistSection) => listing.sections.find((line) => line.info.section === section);
  const shown = (document: WorkspaceDocument) => document.ownerArea.kind === "shown";
  const shownIn = (section: ChecklistSection) => (inSection(section)?.documents ?? []).filter(shown);

  // A flagged Contract became a gap when it was flagged in an unbroken run of
  // versions up to the latest, or when it reached the list, whichever is later.
  const flaggedSince = new Map<string, Date>();
  for (const [contractId, versions] of Map.groupBy(flagHistory, (version) => version.contractId)) {
    // Newest first: walk back while the Contract stays flagged.
    let since: Date | undefined;
    for (const version of versions) {
      if (!version.directorOfficerInterest && !version.conflictOfInterest) break;
      since = version.recordedAt;
    }
    if (since) flaggedSince.set(contractId, since);
  }
  const flaggedContracts = new Map<string, SnapshotDocuments["flaggedContracts"][number] & { headings: string[] }>();
  for (const section of ["director_officer_contracts", "conflict_documents"] as const) {
    const line = inSection(section);
    for (const contract of line?.flaggedContracts ?? []) {
      if (contract.publication !== null) continue;
      const known = flaggedContracts.get(contract.contractId);
      if (known) {
        known.headings.push(line!.info.heading);
        continue;
      }
      const onList = localInstant(contract.startsOn, "00:00", timeZone);
      const since = flaggedSince.get(contract.contractId) ?? onList;
      flaggedContracts.set(contract.contractId, {
        id: contract.contractId,
        party: contract.party,
        subject: contract.subject,
        headings: [line!.info.heading],
        neededSince: since > onList ? since : onList,
      });
    }
  }

  const { chapter } = listing;
  const serving = new Set(listing.directors.filter((director) => director.departure === null).map((director) => director.id));
  return {
    chapter,
    launch: launch && { ...launch, previousWebsiteClosed },
    calendar,
    sections: listing.checklist,
    budgetYears: shownIn("budgets")
      .filter((document) => !document.proposed)
      .map((document) => document.fiscalYear!),
    reportYears: shownIn("financial_reports").map((document) => document.fiscalYear!),
    // The version owners see, which a newer one waiting to be Published doesn't replace.
    policies: shownIn("insurance").flatMap(({ id, ownerArea, versions }) => {
      const version = ownerArea.kind === "shown" ? versions.find((candidate) => candidate.version === ownerArea.version) : undefined;
      return version?.expiresOn ? [{ documentId: id, title: version.title, expiresOn: version.expiresOn }] : [];
    }),
    directors: listing.directors
      .filter((director) => director.departure === null)
      .map((director) => ({
        id: director.id,
        name: director.directorName,
        tookOfficeOn: director.tookOfficeOn,
        educationOn: director.standing.kind === "certified" ? director.standing.certifiedOn : null,
        lastCertificateOn: director.certificates.reduce<string | null>(
          (latest, { documentDate }) => (latest && latest > documentDate ? latest : documentDate),
          null,
        ),
      })),
    noneConfirmed: listing.checklist.flatMap(({ section }) => {
      if (!reconfirmsNone(section, chapter)) return [];
      const line = inSection(section);
      const standing = none.get(section);
      const nothingPosted =
        shownIn(section).length === 0 && (line?.flaggedContracts ?? []).every((contract) => contract.publication === null);
      return line && standing && nothingPosted
        ? [{ section, heading: line.info.heading, noneAsOf: standing.asOf, answer: standing.answer }]
        : [];
    }),
    // A condominium's statutory sections: every one but Other documents, and
    // only those of its own catalog (D-266).
    awaitingPosting:
      chapter !== "718"
        ? []
        : listing.sections
            .filter(({ info }) => info.section !== "other_documents" && !info.generated && inCatalog(info.section, chapter))
            .flatMap(({ documents: inSection }) =>
              inSection
                .filter(
                  (document) =>
                    document.publication === null &&
                    document.ownerArea.kind !== "past_year" &&
                    (document.directorEntryId === null || serving.has(document.directorEntryId)),
                )
                .map((document) => ({ documentId: document.id, title: document.title, documentDate: document.documentDate })),
            ),
    flaggedContracts: [...flaggedContracts.values()],
    unsortedCount: listing.unsorted.length,
    openDuties: listing.duties
      .filter((duty) => !isClosed(duty))
      .map((duty) => ({ documentId: duty.documentId, title: duty.title, kind: duty.kind, dueOn: duty.dueOn })),
    contractsTicked: ticked !== undefined,
    condominiumLinesTicked:
      chapter === "718" ? (await condominiumLines(tx, associationId)).filter((line) => line.ticked).map((line) => line.line) : [],
  };
}

/**
 * Who last acted on each record, from the audit log: the latest Manager entry
 * naming it (D-134). Recording that a Manager opened it doesn't count.
 */
async function lastManagerActions(
  tx: Tx,
  associationId: string,
  detailKey: "noticeId" | "bidRequestId" | "contractId" | "accessRequestId" | "section" | "documentId" | "directorEntryId",
  kind: "notice" | "bid_request" | "contract" | "access_request" | "document_section" | "association_document" | "director",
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

/**
 * Who last acted on a record kept once per Association, such as the Roster: the
 * latest Manager entry from one of its commands (SQL LIKE patterns), some left
 * out, such as a Roster export (D-134, D-216).
 */
async function lastManagerCommand(
  tx: Tx,
  associationId: string,
  key: string,
  commands: readonly string[],
  except: readonly string[] = [],
): Promise<[string, LastActed][]> {
  let query = tx
    .selectFrom("auditLog")
    .select(["actorName", "occurredAt"])
    .where("associationId", "=", associationId)
    .where("actorKind", "=", "manager")
    .where((eb) => eb.or(commands.map((command) => eb("command", "like", command))));
  for (const command of except) query = query.where("command", "!=", command);
  const row = await query.orderBy("occurredAt", "desc").orderBy("id", "desc").limit(1).executeTakeFirst();
  return row ? [[key, { name: row.actorName, at: row.occurredAt }]] : [];
}
