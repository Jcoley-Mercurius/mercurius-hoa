import { SECTIONS, type Section, type SectionInfo } from "@/lib/association-documents";
import { postedDocuments, standingNoneConfirmations, type PostedDocument } from "@/server/association-documents/queries";
import { isExpired } from "@/server/association-documents/section-status";
import { localDate } from "@/server/clock/calendar";
import type { Database } from "@/server/db/database";
import type { FileStore, StoredFile } from "@/server/files/file-store";
import { ownerBidLists } from "./bid-lists";

/**
 * The Association documents page of the Owner Area (D-085, D-087, D-095, D-100):
 * every section heading, always, in statutory order. A section shows its
 * documents in the Owner Area, each with its title, its own date, "Posted
 * <date>" or, once a later version replaced it, "Updated <date>", and a
 * download; otherwise "None as of <date>" when the Manager confirmed it, or "Not
 * yet posted". Amendments are listed under their base document, in date order.
 * An insurance policy past its expiry stays, marked "Expired <date>", until a
 * renewal replaces it. Contracts and bids (e) is generated: here it points to
 * the Bid Lists.
 *
 * Never shown: who published, authorised or removed a document (D-010), the
 * accessibility warning (D-159), originals (D-088), earlier versions, removed
 * documents, or anything not Published.
 */

export interface OwnerDocument {
  /** The version owners see: its posted copy is what downloads. */
  documentVersionId: string;
  title: string;
  /** The document's own date, YYYY-MM-DD. */
  documentDate: string;
  /** The day this version was Published, on the Association's calendar. */
  postedOn: string;
  /** This version replaced an earlier Published one: "Updated", not "Posted". */
  updated: boolean;
  /** An insurance policy past its expiry: its expiry date, YYYY-MM-DD. Otherwise null. */
  expiredOn: string | null;
  sizeBytes: number;
  /** A base document's amendments in the Owner Area, in date order. */
  amendments: OwnerDocument[];
}

export interface OwnerDocumentSection {
  info: SectionInfo;
  documents: OwnerDocument[];
  /** YYYY-MM-DD when nothing is posted and the Manager confirmed none; otherwise null. */
  noneAsOf: string | null;
  /** Contracts and bids only: how many Bid Lists the Owner Area shows today. */
  bidListCount?: number;
}

export async function ownerAssociationDocuments(
  database: Database,
  associationId: string,
  now: Date,
): Promise<OwnerDocumentSection[]> {
  const bidListCount = (await ownerBidLists(database, associationId, now)).length;
  return database.inAssociation(associationId, async (tx) => {
    const { timeZone } = await tx
      .selectFrom("association")
      .select("timeZone")
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();
    const today = localDate(now, timeZone);
    const posted = await postedDocuments(tx);
    const none = await standingNoneConfirmations(tx);

    const byDate = (a: PostedDocument, b: PostedDocument) =>
      a.documentDate.localeCompare(b.documentDate) || a.title.localeCompare(b.title);
    const toOwner = (document: PostedDocument): OwnerDocument => ({
      documentVersionId: document.versionId,
      title: document.title,
      documentDate: document.documentDate,
      postedOn: localDate(document.publishedAt, timeZone),
      updated: document.updated,
      expiredOn: document.expiresOn !== null && isExpired(document.expiresOn, today) ? document.expiresOn : null,
      sizeBytes: document.sizeBytes,
      amendments: posted
        .filter((amendment) => amendment.amendsDocumentId === document.documentId)
        .sort(byDate)
        .map(toOwner),
    });
    const documentsIn = (section: Section): OwnerDocument[] => {
      const inSection = posted.filter((document) => document.section === section);
      const shownIds = new Set(inSection.map((document) => document.documentId));
      // An amendment whose base isn't in the Owner Area stands on its own.
      return inSection
        .filter((document) => document.amendsDocumentId === null || !shownIds.has(document.amendsDocumentId))
        .sort(byDate)
        .map(toOwner);
    };

    return SECTIONS.map((info): OwnerDocumentSection => {
      if (info.section === "contracts_and_bids") return { info, documents: [], noneAsOf: null, bidListCount };
      const documents = documentsIn(info.section);
      const empty = documents.length === 0;
      return { info, documents, noneAsOf: empty && info.noneAllowed ? (none.get(info.section) ?? null) : null };
    });
  });
}

/** The posted copy of a version owners see now, for an owner to download; null for anything else. */
export async function ownerDocumentFile(
  database: Database,
  files: FileStore,
  associationId: string,
  documentVersionId: string,
): Promise<{ file: StoredFile; bytes: Uint8Array } | null> {
  if (!/^[0-9a-f-]{36}$/.test(documentVersionId)) return null;
  return database.inAssociation(associationId, async (tx) => {
    const shown = (await postedDocuments(tx)).find((document) => document.versionId === documentVersionId);
    if (!shown) return null;
    return files.read(tx, shown.postedFileId);
  });
}
