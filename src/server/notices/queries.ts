import { siteStatus, type SiteStatus } from "@/server/associations/site-status";
import { clockTime } from "@/server/clock/calendar";
import type { Database, Tx } from "@/server/db/database";
import type { MeetingKind, MeetingType } from "@/server/db/schema.generated";
import type { NoticeSettings } from "./deadline";

/** What the Workspace shows of Notices: drafts, and the publication record of each version. */

export interface AgendaEntry {
  id: string;
  position: number;
  title: string;
  description: string | null;
}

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

export interface NoticeSummary {
  id: string;
  meetingType: MeetingType;
  meetingKind: MeetingKind;
  meetingDate: string;
  startTime: string;
  place: string;
  /** The latest version, or null while the Notice is a draft. */
  published: PublishedVersion | null;
}

export interface NoticeDetail extends NoticeSummary {
  remoteJoining: string | null;
  otherInformation: string | null;
  authorisingDirector: string | null;
  agenda: AgendaEntry[];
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
      .select(["id", "meetingType", "meetingKind", "meetingDate", "startTime", "place"])
      .where("associationId", "=", associationId)
      .orderBy("meetingDate", "desc")
      .orderBy("startTime", "desc")
      .orderBy("createdAt", "desc")
      .execute();
    const versions = await latestVersions(tx, associationId);
    return notices.map((notice) => ({
      ...notice,
      startTime: clockTime(notice.startTime),
      published: versions.get(notice.id) ?? null,
    }));
  });
}

export async function getNotice(
  database: Database,
  associationId: string,
  noticeId: string,
): Promise<NoticeDetail | null> {
  return database.inAssociation(associationId, async (tx) => {
    const notice = await tx
      .selectFrom("notice")
      .select([
        "id",
        "meetingType",
        "meetingKind",
        "meetingDate",
        "startTime",
        "place",
        "remoteJoining",
        "otherInformation",
        "authorisingDirector",
      ])
      .where("id", "=", noticeId)
      .executeTakeFirst();
    if (!notice) return null;

    const versions = await latestVersions(tx, associationId, noticeId);
    const published = versions.get(noticeId) ?? null;

    // A published Notice shows its agenda as published; a draft shows the working copy.
    const agenda = published
      ? await tx
          .selectFrom("noticeVersionAgendaItem as item")
          .innerJoin("noticeVersion as version", "version.id", "item.noticeVersionId")
          .select(["item.agendaItemId as id", "item.position", "item.title", "item.description"])
          .where("version.noticeId", "=", noticeId)
          .where("version.version", "=", published.version)
          .orderBy("item.position")
          .execute()
      : (
          await tx
            .selectFrom("agendaItem")
            .select(["id", "position", "title", "description"])
            .where("noticeId", "=", noticeId)
            .where("position", "is not", null)
            .orderBy("position")
            .execute()
        ).map((item) => ({ ...item, position: item.position! }));

    const association = await tx
      .selectFrom("association")
      .select(["timeZone", "membersMeetingNoticeDays", "boardMeetingBylawsOwnRule"])
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();

    return {
      ...notice,
      startTime: clockTime(notice.startTime),
      published,
      agenda,
      timeZone: association.timeZone,
      settings: {
        membersMeetingNoticeDays: association.membersMeetingNoticeDays,
        boardMeetingBylawsOwnRule: association.boardMeetingBylawsOwnRule,
      },
      siteStatus: await siteStatus(tx, associationId),
    };
  });
}

/** Each published Notice's latest version, by Notice id. */
async function latestVersions(tx: Tx, associationId: string, noticeId?: string): Promise<Map<string, PublishedVersion>> {
  let query = tx
    .selectFrom("noticeVersion")
    .select([
      "noticeId",
      "version",
      "publishedAt",
      "publisherId",
      "publisherName",
      "authorisingDirector",
      "websiteDeadline",
      "late",
    ])
    .where("associationId", "=", associationId)
    .orderBy("noticeId")
    .orderBy("version", "desc");
  if (noticeId) query = query.where("noticeId", "=", noticeId);
  const latest = new Map<string, PublishedVersion>();
  for (const row of await query.execute()) {
    if (latest.has(row.noticeId)) continue;
    latest.set(row.noticeId, {
      version: row.version,
      publishedAt: row.publishedAt,
      publisher: { id: row.publisherId, name: row.publisherName },
      authorisingDirector: row.authorisingDirector,
      websiteDeadline: row.websiteDeadline,
      late: row.late,
    });
  }
  return latest;
}
