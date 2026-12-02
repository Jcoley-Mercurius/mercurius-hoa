import { clockTime } from "@/server/clock/calendar";
import type { Tx } from "@/server/db/database";
import type { MeetingKind, MeetingType } from "@/server/db/schema.generated";

/**
 * What a Notice says: the parts the Notices Page shows. The working copy and
 * every published version are read into this one shape, so a correction can be
 * compared with the version it would replace (D-081). The publication record
 * (publisher, authorising director, deadline) is not part of it.
 */

export interface AgendaEntry {
  /** The Agenda Item's identity, kept from draft to version. */
  id: string;
  position: number;
  title: string;
  description: string | null;
}

export interface NoticeContent {
  meetingType: MeetingType;
  meetingKind: MeetingKind;
  meetingDate: string;
  startTime: string;
  place: string;
  remoteJoining: string | null;
  otherInformation: string | null;
  relatedNoticeId: string | null;
  agenda: AgendaEntry[];
}

/** A part of a Notice a correction can change, in the order the Workspace lists them. */
export type NoticePart =
  | "meetingKind"
  | "meetingDate"
  | "startTime"
  | "place"
  | "remoteJoining"
  | "otherInformation"
  | "agenda"
  | "relatedNotice";

const FIELDS = [
  ["meetingKind", "meetingKind"],
  ["meetingDate", "meetingDate"],
  ["startTime", "startTime"],
  ["place", "place"],
  ["remoteJoining", "remoteJoining"],
  ["otherInformation", "otherInformation"],
] as const satisfies readonly (readonly [NoticePart, keyof NoticeContent])[];

/**
 * The parts of a Notice that differ between a published version and the working
 * copy. Moving, adding, removing or rewording an Agenda Item changes the agenda.
 */
export function changedParts(published: NoticeContent, working: NoticeContent): NoticePart[] {
  const parts: NoticePart[] = FIELDS.filter(([, field]) => published[field] !== working[field]).map(([part]) => part);
  const agendaKey = (content: NoticeContent) =>
    JSON.stringify(content.agenda.map((item) => [item.id, item.title, item.description]));
  if (agendaKey(published) !== agendaKey(working)) parts.push("agenda");
  if (published.relatedNoticeId !== working.relatedNoticeId) parts.push("relatedNotice");
  return parts;
}

/** The working copy's content, or null if there is no such Notice. */
export async function workingContent(
  tx: Tx,
  noticeId: string,
): Promise<(NoticeContent & { id: string; authorisingDirector: string | null }) | null> {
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
      "relatedNoticeId",
    ])
    .where("id", "=", noticeId)
    .executeTakeFirst();
  if (!notice) return null;
  const agenda = await tx
    .selectFrom("agendaItem")
    .select(["id", "position", "title", "description"])
    .where("noticeId", "=", noticeId)
    .where("position", "is not", null)
    .orderBy("position")
    .execute();
  return {
    ...notice,
    startTime: clockTime(notice.startTime),
    agenda: agenda.map((item) => ({ ...item, position: item.position! })),
  };
}

/** A published version: what it said, and its publication record (D-010, D-077). */
export interface VersionRow {
  id: string;
  noticeId: string;
  version: number;
  publishedAt: Date;
  publisherId: string;
  publisherName: string;
  authorisingDirector: string;
  websiteDeadline: Date | null;
  late: boolean;
  content: NoticeContent;
}

/**
 * Every published version of an Association's Notices (or of one Notice), by
 * Notice id, oldest first.
 */
export async function publishedVersions(
  tx: Tx,
  associationId: string,
  noticeId?: string,
): Promise<Map<string, VersionRow[]>> {
  let query = tx
    .selectFrom("noticeVersion")
    .select([
      "id",
      "noticeId",
      "version",
      "publishedAt",
      "publisherId",
      "publisherName",
      "authorisingDirector",
      "websiteDeadline",
      "late",
      "meetingType",
      "meetingKind",
      "meetingDate",
      "startTime",
      "place",
      "remoteJoining",
      "otherInformation",
      "relatedNoticeId",
    ])
    .where("associationId", "=", associationId)
    .orderBy("noticeId")
    .orderBy("version");
  if (noticeId) query = query.where("noticeId", "=", noticeId);
  const rows = await query.execute();
  if (rows.length === 0) return new Map();

  const items = await tx
    .selectFrom("noticeVersionAgendaItem")
    .select(["noticeVersionId", "agendaItemId", "position", "title", "description"])
    .where(
      "noticeVersionId",
      "in",
      rows.map((row) => row.id),
    )
    .orderBy("position")
    .execute();

  const versions = new Map<string, VersionRow[]>();
  for (const row of rows) {
    const { meetingType, meetingKind, meetingDate, startTime, place, remoteJoining, otherInformation, relatedNoticeId } =
      row;
    const version: VersionRow = {
      id: row.id,
      noticeId: row.noticeId,
      version: row.version,
      publishedAt: row.publishedAt,
      publisherId: row.publisherId,
      publisherName: row.publisherName,
      authorisingDirector: row.authorisingDirector,
      websiteDeadline: row.websiteDeadline,
      late: row.late,
      content: {
        meetingType,
        meetingKind,
        meetingDate,
        startTime: clockTime(startTime),
        place,
        remoteJoining,
        otherInformation,
        relatedNoticeId,
        agenda: items
          .filter((item) => item.noticeVersionId === row.id)
          .map(({ agendaItemId, position, title, description }) => ({ id: agendaItemId, position, title, description })),
      },
    };
    versions.set(row.noticeId, [...(versions.get(row.noticeId) ?? []), version]);
  }
  return versions;
}

export interface WithdrawalRow {
  noticeId: string;
  withdrawnAt: Date;
  withdrawnById: string;
  withdrawnByName: string;
  reason: string;
}

/** Each withdrawn Notice's withdrawal, by Notice id (D-011). */
export async function withdrawals(tx: Tx, associationId: string, noticeId?: string): Promise<Map<string, WithdrawalRow>> {
  let query = tx
    .selectFrom("noticeWithdrawal")
    .select(["noticeId", "withdrawnAt", "withdrawnById", "withdrawnByName", "reason"])
    .where("associationId", "=", associationId);
  if (noticeId) query = query.where("noticeId", "=", noticeId);
  return new Map((await query.execute()).map((row) => [row.noticeId, row]));
}
