import { SECTIONS, type Section, type SectionInfo } from "@/lib/association-documents";
import { postedDocumentCounts, standingNoneConfirmations } from "@/server/association-documents/queries";
import { localDate } from "@/server/clock/calendar";
import type { Database } from "@/server/db/database";
import type { FileStore, StoredFile } from "@/server/files/file-store";
import { ownerBidLists } from "./bid-lists";

/**
 * The Association documents page of the Owner Area (D-085, D-095, D-100): every
 * section heading, always, in statutory order. A section shows its Published
 * documents, each with its title, its own date, "Posted <date>" and a download;
 * otherwise "None as of <date>" when the Manager confirmed it, or "Not yet
 * posted". Contracts and bids (e) is generated: here it points to the Bid Lists.
 *
 * Never shown: who published or authorised a document (D-010), the
 * accessibility warning (D-159), originals (D-088), or anything not Published.
 */

export interface OwnerDocument {
  /** The Published version: its posted copy is what downloads. */
  documentVersionId: string;
  title: string;
  /** The document's own date, YYYY-MM-DD. */
  documentDate: string;
  /** The day it was Published, on the Association's calendar. */
  postedOn: string;
  sizeBytes: number;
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

    // Only Published versions, and of each document only its latest Published one.
    const rows = await tx
      .selectFrom("associationDocumentPublication as publication")
      .innerJoin("associationDocumentVersion as version", "version.id", "publication.documentVersionId")
      .innerJoin("associationDocument as document", "document.id", "publication.documentId")
      .innerJoin("storedFile as posted", "posted.id", "version.postedFileId")
      .select([
        "document.id as documentId",
        "document.section",
        "version.id as documentVersionId",
        "version.version",
        "version.title",
        "version.documentDate",
        "publication.publishedAt",
        "posted.sizeBytes",
      ])
      .orderBy("document.id")
      .orderBy("version.version", "desc")
      .execute();
    const latest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) if (!latest.has(row.documentId)) latest.set(row.documentId, row);

    const posted = await postedDocumentCounts(tx);
    const none = await standingNoneConfirmations(tx);
    const documentsIn = (section: Section): OwnerDocument[] =>
      [...latest.values()]
        .filter((row) => row.section === section)
        .map((row) => ({
          documentVersionId: row.documentVersionId,
          title: row.title,
          documentDate: row.documentDate,
          postedOn: localDate(row.publishedAt, timeZone),
          sizeBytes: Number(row.sizeBytes),
        }))
        .sort((a, b) => a.documentDate.localeCompare(b.documentDate) || a.title.localeCompare(b.title));

    return SECTIONS.map((info): OwnerDocumentSection => {
      if (info.section === "contracts_and_bids") return { info, documents: [], noneAsOf: null, bidListCount };
      const documents = documentsIn(info.section);
      const empty = documents.length === 0 && (posted.get(info.section) ?? 0) === 0;
      return { info, documents, noneAsOf: empty && info.noneAllowed ? (none.get(info.section) ?? null) : null };
    });
  });
}

/** A Published document's posted copy, for an owner to download; null for anything else. */
export async function ownerDocumentFile(
  database: Database,
  files: FileStore,
  associationId: string,
  documentVersionId: string,
): Promise<{ file: StoredFile; bytes: Uint8Array } | null> {
  if (!/^[0-9a-f-]{36}$/.test(documentVersionId)) return null;
  return database.inAssociation(associationId, async (tx) => {
    const published = await tx
      .selectFrom("associationDocumentPublication as publication")
      .innerJoin("associationDocumentVersion as version", "version.id", "publication.documentVersionId")
      .select("version.postedFileId")
      .where("publication.documentVersionId", "=", documentVersionId)
      .executeTakeFirst();
    if (!published) return null;
    return files.read(tx, published.postedFileId);
  });
}
