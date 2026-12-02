import { siteStatus, type SiteStatus } from "@/server/associations/site-status";
import { clockTime } from "@/server/clock/calendar";
import type { Database } from "@/server/db/database";
import type { MeetingKind, MeetingType } from "@/server/db/schema.generated";
import {
  changedParts,
  publishedVersions,
  withdrawals,
  workingContent,
  type AgendaEntry,
  type NoticeContent,
  type NoticePart,
  type VersionRow,
  type WithdrawalRow,
} from "./content";
import type { NoticeSettings } from "./deadline";

export type { AgendaEntry, NoticeContent, NoticePart } from "./content";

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
  /** The calculated deadline this version was checked against. */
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
  relatedNoticeId: string | null;
  /** The working copy's agenda. */
  agenda: AgendaEntry[];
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
      relatedNoticeId: working.relatedNoticeId,
      agenda: working.agenda,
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
    websiteDeadline: row.websiteDeadline,
    late: row.late,
  };
}
