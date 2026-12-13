import { clockTime } from "@/server/clock/calendar";
import type { Tx } from "@/server/db/database";
import type {
  AgendaItemKind,
  ClosedSessionSubject,
  MeetingKind,
  MeetingType,
} from "@/server/db/schema.generated";
import type { AgendaFlags } from "./deadline";

/**
 * What a Notice says: the parts the Notices Page shows. The working copy and
 * every published version are read into this one shape, so a correction can be
 * compared with the version it would replace (D-081). The publication record
 * (publisher, authorising director, deadline) is not part of it.
 */

/**
 * One Agenda Item (D-076): its title, description, kind and flags. Its documents
 * are not part of what a Notice says, so they never version it (D-080).
 */
export interface AgendaEntry extends AgendaFlags {
  /** The Agenda Item's identity, kept from draft to version. */
  id: string;
  position: number;
  title: string;
  description: string | null;
  kind: AgendaItemKind;
  /** What a closed session is about (§ 720.303(2)(b)); set only on a closed session. */
  closedSessionSubject: ClosedSessionSubject | null;
  /** "The nature of the assessments" (§ 720.303(2)(c)2); set only with the Assessment flag. */
  assessmentNature: string | null;
  /** The possible conflict of interest (§ 468.4335(3)); set only on a Manager conflict item. */
  conflictDisclosure: string | null;
  /** The Bid Request a Bid Request item stands for (D-076); set only on one. */
  bidRequestId: string | null;
}

/** The columns an Agenda Item and a version's copy of it share, beyond its identity and position. */
export const AGENDA_ITEM_FIELDS = [
  "title",
  "description",
  "kind",
  "closedSessionSubject",
  "assessment",
  "assessmentNature",
  "parcelUseRuleChange",
  "petitionReceivedOn",
  "proposedBudget",
  "conflictDisclosure",
  "bidRequestId",
] as const satisfies readonly (keyof AgendaEntry)[];

export type AgendaItemFields = Pick<AgendaEntry, (typeof AGENDA_ITEM_FIELDS)[number]>;

/** An Agenda Item's fields alone, as a version copies them. */
export function agendaItemFields(item: AgendaItemFields): AgendaItemFields {
  return Object.fromEntries(AGENDA_ITEM_FIELDS.map((field) => [field, item[field]])) as AgendaItemFields;
}

export interface NoticeContent {
  meetingType: MeetingType;
  meetingKind: MeetingKind;
  meetingDate: string;
  startTime: string;
  place: string;
  /**
   * Held by video conference (D-265): the place is then the physical address
   * where owners attend in person, and a published version carries the meeting
   * link and conference telephone number too (D-272).
   */
  videoConference: boolean;
  meetingLink: string | null;
  conferencePhone: string | null;
  remoteJoining: string | null;
  otherInformation: string | null;
  relatedNoticeId: string | null;
  /** A special Members' Meeting's purposes (§ 720.306(4)); null for every other meeting. */
  purposes: string | null;
  /** The Notice of the meeting an adjourned Members' Meeting continues; null for every other meeting. */
  adjournedFromNoticeId: string | null;
  /** An adjourned meeting's new date, time and place were announced before adjournment (§ 720.306(7)). */
  announcedBeforeAdjournment: boolean;
  agenda: AgendaEntry[];
}

/** A part of a Notice a correction can change, in the order the Workspace lists them. */
export type NoticePart =
  | "meetingKind"
  | "purposes"
  | "adjournedFrom"
  | "announcedBeforeAdjournment"
  | "meetingDate"
  | "startTime"
  | "place"
  | "videoConference"
  | "meetingLink"
  | "conferencePhone"
  | "remoteJoining"
  | "otherInformation"
  | "agenda"
  | "relatedNotice";

const FIELDS = [
  ["meetingKind", "meetingKind"],
  ["purposes", "purposes"],
  ["adjournedFrom", "adjournedFromNoticeId"],
  ["announcedBeforeAdjournment", "announcedBeforeAdjournment"],
  ["meetingDate", "meetingDate"],
  ["startTime", "startTime"],
  ["place", "place"],
  ["videoConference", "videoConference"],
  ["meetingLink", "meetingLink"],
  ["conferencePhone", "conferencePhone"],
  ["remoteJoining", "remoteJoining"],
  ["otherInformation", "otherInformation"],
] as const satisfies readonly (readonly [NoticePart, keyof NoticeContent])[];

/**
 * The parts of a Notice that differ between a published version and the working
 * copy. Moving, adding or removing an Agenda Item, or changing its wording, kind
 * or flags, changes the agenda.
 */
export function changedParts(published: NoticeContent, working: NoticeContent): NoticePart[] {
  const parts: NoticePart[] = FIELDS.filter(([, field]) => published[field] !== working[field]).map(([part]) => part);
  const agendaKey = (content: NoticeContent) =>
    JSON.stringify(content.agenda.map((item) => [item.id, ...AGENDA_ITEM_FIELDS.map((field) => item[field])]));
  if (agendaKey(published) !== agendaKey(working)) parts.push("agenda");
  if (published.relatedNoticeId !== working.relatedNoticeId) parts.push("relatedNotice");
  return parts;
}

/** The working copy's content, or null if there is no such Notice. */
export async function workingContent(
  tx: Tx,
  noticeId: string,
): Promise<(NoticeContent & { id: string; authorisingDirector: string | null; emergencyReason: string | null }) | null> {
  const notice = await tx
    .selectFrom("notice")
    .select([
      "id",
      "meetingType",
      "meetingKind",
      "meetingDate",
      "startTime",
      "place",
      "videoConference",
      "meetingLink",
      "conferencePhone",
      "remoteJoining",
      "otherInformation",
      "authorisingDirector",
      "emergencyReason",
      "relatedNoticeId",
      "purposes",
      "adjournedFromNoticeId",
      "announcedBeforeAdjournment",
    ])
    .where("id", "=", noticeId)
    .executeTakeFirst();
  if (!notice) return null;
  const agenda = await tx
    .selectFrom("agendaItem")
    .select(["id", "position", ...AGENDA_ITEM_FIELDS])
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
  /** Why it was an emergency, kept in the Workspace (D-078); null for a regular meeting. */
  emergencyReason: string | null;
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
      "emergencyReason",
      "websiteDeadline",
      "late",
      "meetingType",
      "meetingKind",
      "meetingDate",
      "startTime",
      "place",
      "videoConference",
      "meetingLink",
      "conferencePhone",
      "remoteJoining",
      "otherInformation",
      "relatedNoticeId",
      "purposes",
      "adjournedFromNoticeId",
      "announcedBeforeAdjournment",
    ])
    .where("associationId", "=", associationId)
    .orderBy("noticeId")
    .orderBy("version");
  if (noticeId) query = query.where("noticeId", "=", noticeId);
  const rows = await query.execute();
  if (rows.length === 0) return new Map();

  const items = await tx
    .selectFrom("noticeVersionAgendaItem")
    .select(["noticeVersionId", "agendaItemId", "position", ...AGENDA_ITEM_FIELDS])
    .where(
      "noticeVersionId",
      "in",
      rows.map((row) => row.id),
    )
    .orderBy("position")
    .execute();

  const versions = new Map<string, VersionRow[]>();
  for (const row of rows) {
    const {
      meetingType,
      meetingKind,
      meetingDate,
      startTime,
      place,
      videoConference,
      meetingLink,
      conferencePhone,
      remoteJoining,
      otherInformation,
      relatedNoticeId,
      purposes,
      adjournedFromNoticeId,
      announcedBeforeAdjournment,
    } = row;
    const version: VersionRow = {
      id: row.id,
      noticeId: row.noticeId,
      version: row.version,
      publishedAt: row.publishedAt,
      publisherId: row.publisherId,
      publisherName: row.publisherName,
      authorisingDirector: row.authorisingDirector,
      emergencyReason: row.emergencyReason,
      websiteDeadline: row.websiteDeadline,
      late: row.late,
      content: {
        meetingType,
        meetingKind,
        meetingDate,
        startTime: clockTime(startTime),
        place,
        videoConference,
        meetingLink,
        conferencePhone,
        remoteJoining,
        otherInformation,
        relatedNoticeId,
        purposes,
        adjournedFromNoticeId,
        announcedBeforeAdjournment,
        agenda: items
          .filter((item) => item.noticeVersionId === row.id)
          .map((item) => ({ id: item.agendaItemId, position: item.position, ...agendaItemFields(item) })),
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

/** A Publish of one document version to the Owner Area (D-010, D-080, D-088). Kept in the Workspace. */
export interface AgendaDocumentPublication {
  publishedAt: Date;
  publisherName: string;
  authorisingDirector: string;
  /** The document's own deadline at that moment; null in an emergency. */
  websiteDeadline: Date | null;
  late: boolean;
}

/** One version of a document: its title and PDF, the D-159 check, and its Publish if any. */
export interface AgendaDocumentVersion {
  id: string;
  version: number;
  title: string;
  fileId: string;
  hasTextLayer: boolean;
  isTagged: boolean;
  addedAt: Date;
  publication: AgendaDocumentPublication | null;
}

/**
 * A document on an Agenda Item (D-076, D-080), with every version. Its settings
 * are the Manager's choices; the item's placement rule decides which count.
 */
export interface AgendaDocument {
  id: string;
  agendaItemId: string;
  attachedAt: Date;
  posted: boolean;
  inBoardPacket: boolean;
  /** The latest version's title and file. */
  title: string;
  fileId: string;
  /** Oldest first. */
  versions: AgendaDocumentVersion[];
}

/**
 * The documents on a Notice's Agenda Items, by item id, in the order they were
 * attached, each with its versions. Removed ones are left out.
 */
export async function agendaDocuments(tx: Tx, noticeId: string): Promise<Map<string, AgendaDocument[]>> {
  const rows = await tx
    .selectFrom("agendaItemDocument")
    .innerJoin("agendaItem", "agendaItem.id", "agendaItemDocument.agendaItemId")
    .select([
      "agendaItemDocument.id",
      "agendaItemDocument.agendaItemId",
      "agendaItemDocument.attachedAt",
      "agendaItemDocument.posted",
      "agendaItemDocument.inBoardPacket",
    ])
    .where("agendaItem.noticeId", "=", noticeId)
    .where("agendaItemDocument.removedAt", "is", null)
    .orderBy("agendaItemDocument.attachedAt")
    .orderBy("agendaItemDocument.id")
    .execute();
  if (rows.length === 0) return new Map();

  const versions = await tx
    .selectFrom("agendaItemDocumentVersion")
    .leftJoin(
      "agendaItemDocumentPublication",
      "agendaItemDocumentPublication.documentVersionId",
      "agendaItemDocumentVersion.id",
    )
    .select([
      "agendaItemDocumentVersion.id",
      "agendaItemDocumentVersion.documentId",
      "agendaItemDocumentVersion.version",
      "agendaItemDocumentVersion.title",
      "agendaItemDocumentVersion.fileId",
      "agendaItemDocumentVersion.hasTextLayer",
      "agendaItemDocumentVersion.isTagged",
      "agendaItemDocumentVersion.addedAt",
      "agendaItemDocumentPublication.publishedAt",
      "agendaItemDocumentPublication.publisherName",
      "agendaItemDocumentPublication.authorisingDirector",
      "agendaItemDocumentPublication.websiteDeadline",
      "agendaItemDocumentPublication.late",
    ])
    .where(
      "agendaItemDocumentVersion.documentId",
      "in",
      rows.map((row) => row.id),
    )
    .orderBy("agendaItemDocumentVersion.version")
    .execute();
  const versionsOf = Map.groupBy(versions, (row) => row.documentId);
  const version = (row: (typeof versions)[number]): AgendaDocumentVersion => ({
    id: row.id,
    version: row.version,
    title: row.title,
    fileId: row.fileId,
    hasTextLayer: row.hasTextLayer,
    isTagged: row.isTagged,
    addedAt: row.addedAt,
    publication:
      row.publishedAt === null
        ? null
        : {
            publishedAt: row.publishedAt,
            publisherName: row.publisherName!,
            authorisingDirector: row.authorisingDirector!,
            websiteDeadline: row.websiteDeadline,
            late: row.late!,
          },
  });

  const documents = new Map<string, AgendaDocument[]>();
  for (const row of rows) {
    const all = (versionsOf.get(row.id) ?? []).map(version);
    const latest = all.at(-1)!;
    const document: AgendaDocument = { ...row, title: latest.title, fileId: latest.fileId, versions: all };
    documents.set(row.agendaItemId, [...(documents.get(row.agendaItemId) ?? []), document]);
  }
  return documents;
}

/** The latest version of a document that was Published, if any: what owners see. */
export function latestPublished(document: AgendaDocument): AgendaDocumentVersion | null {
  return document.versions.findLast((version) => version.publication !== null) ?? null;
}
