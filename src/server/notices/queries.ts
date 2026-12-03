import { siteStatus, type SiteStatus } from "@/server/associations/site-status";
import { clockTime, localInstant } from "@/server/clock/calendar";
import type { Database } from "@/server/db/database";
import type { MeetingKind, MeetingType } from "@/server/db/schema.generated";
import {
  agendaDocuments,
  changedParts,
  publishedVersions,
  withdrawals,
  workingContent,
  type AgendaDocument,
  type AgendaEntry,
  type NoticeContent,
  type NoticePart,
  type VersionRow,
  type WithdrawalRow,
} from "./content";
import { noticeDeadline, type BoardMeetingKind, type NoticeDeadline, type NoticeSettings } from "./deadline";

export type { AgendaDocument, AgendaEntry, NoticeContent, NoticePart } from "./content";

/**
 * What the Workspace shows of Notices: each working copy, every published
 * version with its publication record, and any withdrawal (D-010, D-011, D-081).
 */

/** A Publish, as the Workspace records it (D-010, D-077). */
export interface PublishedVersion {
  version: number;
  publishedAt: Date;
  publisher: { id: string; name: string };
  authorisingDirector: string;
  /** Why it was an emergency (D-078). Shown only in the Workspace. */
  emergencyReason: string | null;
  /** The calculated deadline this version was checked against; null for an emergency. */
  websiteDeadline: Date | null;
  /** Whether it was published late, after its warning was acknowledged. Shown only in the Workspace. */
  late: boolean;
}

/** A published version: its publication record and what it said. */
export interface NoticeVersionRecord extends PublishedVersion {
  content: NoticeContent;
}

/** A withdrawal and who made it (D-011). Who withdrew it stays in the Workspace. */
export interface NoticeWithdrawal {
  withdrawnAt: Date;
  withdrawnBy: { id: string; name: string };
  reason: string;
}

export interface NoticeSummary {
  id: string;
  meetingType: MeetingType;
  meetingKind: MeetingKind;
  /** The working copy's meeting: the published one, unless a correction is waiting. */
  meetingDate: string;
  startTime: string;
  place: string;
  /** The latest version, or null while the Notice is a draft. */
  published: PublishedVersion | null;
  /** When version 1 was published, or null while the Notice is a draft. */
  firstPublishedAt: Date | null;
  withdrawal: NoticeWithdrawal | null;
  /** What the working copy changes from the latest version, waiting to be published as a correction. */
  unpublishedChanges: NoticePart[];
}

export interface NoticeDetail extends NoticeSummary {
  remoteJoining: string | null;
  otherInformation: string | null;
  authorisingDirector: string | null;
  /** The working copy's reason for an emergency (D-078). */
  emergencyReason: string | null;
  relatedNoticeId: string | null;
  /** The working copy's agenda, each item with its documents (D-076). */
  agenda: (AgendaEntry & { documents: AgendaDocument[] })[];
  /** Every published version, oldest first. */
  versions: NoticeVersionRecord[];
  /** The Association's facts the deadline is worked out from. */
  timeZone: string;
  settings: NoticeSettings;
  siteStatus: SiteStatus;
}

/** Every Notice, latest meeting first. */
export async function listNotices(database: Database, associationId: string): Promise<NoticeSummary[]> {
  return database.inAssociation(associationId, async (tx) => {
    const notices = await tx
      .selectFrom("notice")
      .select("id")
      .where("associationId", "=", associationId)
      .orderBy("meetingDate", "desc")
      .orderBy("startTime", "desc")
      .orderBy("createdAt", "desc")
      .execute();
    const versions = await publishedVersions(tx, associationId);
    const withdrawn = await withdrawals(tx, associationId);
    const summaries: NoticeSummary[] = [];
    for (const { id } of notices) {
      const working = (await workingContent(tx, id))!;
      summaries.push(summary(working, versions.get(id) ?? [], withdrawn.get(id)));
    }
    return summaries;
  });
}

export async function getNotice(
  database: Database,
  associationId: string,
  noticeId: string,
): Promise<NoticeDetail | null> {
  return database.inAssociation(associationId, async (tx) => {
    const working = await workingContent(tx, noticeId);
    if (!working) return null;
    const versions = (await publishedVersions(tx, associationId, noticeId)).get(noticeId) ?? [];
    const withdrawal = (await withdrawals(tx, associationId, noticeId)).get(noticeId);
    const documents = await agendaDocuments(tx, noticeId);

    const association = await tx
      .selectFrom("association")
      .select(["timeZone", "membersMeetingNoticeDays", "boardMeetingBylawsOwnRule"])
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();

    return {
      ...summary(working, versions, withdrawal),
      remoteJoining: working.remoteJoining,
      otherInformation: working.otherInformation,
      authorisingDirector: working.authorisingDirector,
      emergencyReason: working.emergencyReason,
      relatedNoticeId: working.relatedNoticeId,
      agenda: working.agenda.map((item) => ({ ...item, documents: documents.get(item.id) ?? [] })),
      versions: versions.map((row) => ({ ...publicationRecord(row), content: row.content })),
      timeZone: association.timeZone,
      settings: {
        membersMeetingNoticeDays: association.membersMeetingNoticeDays,
        boardMeetingBylawsOwnRule: association.boardMeetingBylawsOwnRule,
      },
      siteStatus: await siteStatus(tx, associationId),
    };
  });
}

function summary(
  working: NoticeContent & { id: string },
  versions: VersionRow[],
  withdrawal: WithdrawalRow | undefined,
): NoticeSummary {
  const latest = versions.at(-1);
  return {
    id: working.id,
    meetingType: working.meetingType,
    meetingKind: working.meetingKind,
    meetingDate: working.meetingDate,
    startTime: clockTime(working.startTime),
    place: working.place,
    published: latest ? publicationRecord(latest) : null,
    firstPublishedAt: versions[0]?.publishedAt ?? null,
    withdrawal: withdrawal
      ? {
          withdrawnAt: withdrawal.withdrawnAt,
          withdrawnBy: { id: withdrawal.withdrawnById, name: withdrawal.withdrawnByName },
          reason: withdrawal.reason,
        }
      : null,
    // A withdrawn Notice takes no more changes, so nothing is waiting.
    unpublishedChanges: latest && !withdrawal ? changedParts(latest.content, working) : [],
  };
}

function publicationRecord(row: VersionRow): PublishedVersion {
  return {
    version: row.version,
    publishedAt: row.publishedAt,
    publisher: { id: row.publisherId, name: row.publisherName },
    authorisingDirector: row.authorisingDirector,
    emergencyReason: row.emergencyReason,
    websiteDeadline: row.websiteDeadline,
    late: row.late,
  };
}

/**
 * The deadline the working copy would be checked against if published at
 * `publishAt`: 48 hours, 14 days when a flag needs it, or none in an emergency.
 */
export function workingDeadline(notice: NoticeDetail, publishAt: Date): NoticeDeadline {
  return noticeDeadline({
    meetingType: "board_meeting",
    meetingKind: notice.meetingKind as BoardMeetingKind,
    agenda: notice.agenda,
    startsAt: localInstant(notice.meetingDate, notice.startTime, notice.timeZone),
    timeZone: notice.timeZone,
    settings: notice.settings,
    publishAt,
  });
}
