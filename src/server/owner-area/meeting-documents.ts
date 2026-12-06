import { localDate, localInstant } from "@/server/clock/calendar";
import type { Database, Tx } from "@/server/db/database";
import type { MeetingKind, MeetingType } from "@/server/db/schema.generated";
import type { FileStore, StoredFile } from "@/server/files/file-store";
import { publishedVersions, withdrawals } from "@/server/notices/content";
import { isShown } from "./visibility";

/**
 * Posted meeting documents (D-014, D-080): the Agenda Item documents Published
 * to the Owner Area, listed under their meeting and item. The public Notices
 * Page says only that an item has them, behind a login.
 *
 * A document is shown while:
 * - its Notice is shown: 12 months after the meeting, or until the meeting date
 *   once withdrawn (D-081). Then it leaves with the Notice and stays in the
 *   Workspace;
 * - its item is on the Notice as currently published;
 * - it hasn't been taken off the item, and its item isn't a closed session (L-24).
 *
 * Owners see the latest version that was Published, as "Updated" once a later
 * version replaced an earlier Published one. Never who published or authorised
 * it (D-010), its deadline or late check, or a version never Published.
 */

export interface PostedMeetingDocument {
  noticeId: string;
  agendaItemId: string;
  documentId: string;
  /** The version owners see. */
  documentVersionId: string;
  title: string;
  publishedAt: Date;
  /** This version replaced an earlier Published one. */
  updated: boolean;
  fileId: string;
  sizeBytes: number;
}

/**
 * The posted documents shown on `today`, by Notice id, in the order they were
 * attached. With null, every published Notice's, for a caller that applies the
 * Notice's window itself when a page is read.
 */
export async function postedMeetingDocuments(
  tx: Tx,
  associationId: string,
  today: string | null,
): Promise<Map<string, PostedMeetingDocument[]>> {
  const versions = await publishedVersions(tx, associationId);
  const withdrawn = await withdrawals(tx, associationId);
  // Each shown Notice's items as currently published.
  const shownItems = new Map<string, Set<string>>();
  for (const [noticeId, rows] of versions) {
    const current = rows.at(-1)!.content;
    const notice = { kind: "notice", meetingDate: current.meetingDate, withdrawn: withdrawn.has(noticeId) } as const;
    if (today !== null && !isShown(notice, today)) continue;
    shownItems.set(noticeId, new Set(current.agenda.map((item) => item.id)));
  }
  if (shownItems.size === 0) return new Map();

  const rows = await tx
    .selectFrom("agendaItemDocumentPublication")
    .innerJoin(
      "agendaItemDocumentVersion",
      "agendaItemDocumentVersion.id",
      "agendaItemDocumentPublication.documentVersionId",
    )
    .innerJoin("agendaItemDocument", "agendaItemDocument.id", "agendaItemDocumentPublication.documentId")
    .innerJoin("agendaItem", "agendaItem.id", "agendaItemDocument.agendaItemId")
    .innerJoin("storedFile", "storedFile.id", "agendaItemDocumentVersion.fileId")
    .select([
      "agendaItem.noticeId",
      "agendaItemDocument.agendaItemId",
      "agendaItemDocument.id as documentId",
      "agendaItemDocument.attachedAt",
      "agendaItemDocumentVersion.id as documentVersionId",
      "agendaItemDocumentVersion.title",
      "agendaItemDocumentVersion.fileId",
      "agendaItemDocumentPublication.publishedAt",
      "storedFile.sizeBytes",
    ])
    .where("agendaItemDocumentPublication.associationId", "=", associationId)
    .where("agendaItemDocument.removedAt", "is", null)
    .where("agendaItem.kind", "<>", "closed_session")
    .where("agendaItem.noticeId", "in", [...shownItems.keys()])
    .orderBy("agendaItemDocument.attachedAt")
    .orderBy("agendaItemDocument.id")
    .orderBy("agendaItemDocumentVersion.version", "desc")
    .execute();

  const posted = new Map<string, PostedMeetingDocument[]>();
  const seen = new Map<string, PostedMeetingDocument>();
  for (const row of rows) {
    if (!shownItems.get(row.noticeId)?.has(row.agendaItemId)) continue;
    const later = seen.get(row.documentId);
    if (later) {
      // Each document's latest Published version comes first; this is one it replaced.
      later.updated = true;
      continue;
    }
    const document: PostedMeetingDocument = {
      noticeId: row.noticeId,
      agendaItemId: row.agendaItemId,
      documentId: row.documentId,
      documentVersionId: row.documentVersionId,
      title: row.title,
      publishedAt: row.publishedAt,
      updated: false,
      fileId: row.fileId,
      sizeBytes: Number(row.sizeBytes),
    };
    seen.set(row.documentId, document);
    posted.set(row.noticeId, [...(posted.get(row.noticeId) ?? []), document]);
  }
  return posted;
}

// ---------------------------------------------------------------------------
// The Owner Area's Meeting documents page
// ---------------------------------------------------------------------------

export interface OwnerMeetingDocument {
  documentVersionId: string;
  title: string;
  /** The day the version shown was Published, on the Association's calendar. */
  postedOn: string;
  updated: boolean;
  sizeBytes: number;
}

export interface OwnerMeetingItem {
  agendaItemId: string;
  position: number;
  title: string;
  documents: OwnerMeetingDocument[];
}

export interface OwnerMeeting {
  noticeId: string;
  meetingType: MeetingType;
  meetingKind: MeetingKind;
  meetingDate: string;
  startTime: string;
  withdrawn: boolean;
  /** Only the items with documents shown, in agenda order. */
  items: OwnerMeetingItem[];
}

/**
 * The meetings with posted documents shown today: upcoming ones soonest first,
 * then past ones latest first, as the Notices Page orders them.
 */
export async function ownerMeetingDocuments(database: Database, associationId: string, now: Date): Promise<OwnerMeeting[]> {
  return database.inAssociation(associationId, async (tx) => {
    const { timeZone } = await tx
      .selectFrom("association")
      .select("timeZone")
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();
    const today = localDate(now, timeZone);
    const posted = await postedMeetingDocuments(tx, associationId, today);
    if (posted.size === 0) return [];
    const versions = await publishedVersions(tx, associationId);
    const withdrawn = await withdrawals(tx, associationId);

    const meetings = [...posted].map(([noticeId, documents]): OwnerMeeting => {
      const current = versions.get(noticeId)!.at(-1)!.content;
      return {
        noticeId,
        meetingType: current.meetingType,
        meetingKind: current.meetingKind,
        meetingDate: current.meetingDate,
        startTime: current.startTime,
        withdrawn: withdrawn.has(noticeId),
        items: current.agenda.flatMap((item) => {
          const shown = documents.filter((document) => document.agendaItemId === item.id);
          if (shown.length === 0) return [];
          return [
            {
              agendaItemId: item.id,
              position: item.position,
              title: item.title,
              documents: shown.map((document) => ({
                documentVersionId: document.documentVersionId,
                title: document.title,
                postedOn: localDate(document.publishedAt, timeZone),
                updated: document.updated,
                sizeBytes: document.sizeBytes,
              })),
            },
          ];
        }),
      };
    });
    const startsAt = (meeting: OwnerMeeting) => localInstant(meeting.meetingDate, meeting.startTime, timeZone).getTime();
    const upcoming = meetings.filter((meeting) => meeting.meetingDate >= today).sort((a, b) => startsAt(a) - startsAt(b));
    const past = meetings.filter((meeting) => meeting.meetingDate < today).sort((a, b) => startsAt(b) - startsAt(a));
    return [...upcoming, ...past];
  });
}

/** A posted meeting document's file, for an owner to download while it is shown; null otherwise. */
export async function ownerMeetingDocumentFile(
  database: Database,
  files: FileStore,
  associationId: string,
  documentVersionId: string,
  now: Date,
): Promise<{ file: StoredFile; bytes: Uint8Array } | null> {
  if (!/^[0-9a-f-]{36}$/.test(documentVersionId)) return null;
  return database.inAssociation(associationId, async (tx) => {
    const { timeZone } = await tx
      .selectFrom("association")
      .select("timeZone")
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();
    const posted = await postedMeetingDocuments(tx, associationId, localDate(now, timeZone));
    const shown = [...posted.values()].flat().find((document) => document.documentVersionId === documentVersionId);
    if (!shown) return null;
    return files.read(tx, shown.fileId);
  });
}
