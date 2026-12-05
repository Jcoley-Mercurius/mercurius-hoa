import { hasExpiry, SECTIONS, takesAmendments, type SectionInfo, type UploadSection } from "@/lib/association-documents";
import { localDate } from "@/server/clock/calendar";
import type { Database, Tx } from "@/server/db/database";
import { accessibilityWarning } from "@/server/files/pdf-accessibility";
import { CHECKLIST_SECTIONS, sectionStatus, type ChecklistSection, type SectionStatus } from "./section-status";

/**
 * Association documents as the Workspace sees them: every section with its
 * documents, each one's versions, files, accessibility warning (D-159),
 * publication and removal records (D-010, D-087), and the section status
 * checklist (D-094). The Owner Area reads its own view, in
 * owner-area/association-documents.ts, which carries none of the warnings,
 * publication or removal records, and only the version owners see.
 *
 * What owners see of a document (D-087): its latest Published version, unless
 * that version was removed from the Owner Area. A version Published after an
 * earlier one is shown as "Updated".
 */

export interface WorkspaceDocumentFile {
  id: string;
  fileName: string | null;
  contentType: string;
  sizeBytes: number;
}

export interface WorkspacePublication {
  publishedAt: Date;
  publisherName: string;
  authorisingDirector: string;
  redactionConfirmed: string[];
}

export interface WorkspaceRemoval {
  removedAt: Date;
  removedByName: string;
  reason: string;
}

export interface WorkspaceDocumentVersion {
  id: string;
  version: number;
  title: string;
  documentDate: string;
  /** Insurance policies only: the last day the policy covers, YYYY-MM-DD. */
  expiresOn: string | null;
  addedAt: Date;
  addedByName: string;
  postedCopy: WorkspaceDocumentFile;
  original: WorkspaceDocumentFile | null;
  /** The D-159 warning about the posted copy; null when it has text and tags. Never shown to owners. */
  accessibilityWarning: string | null;
  publication: WorkspacePublication | null;
  removal: WorkspaceRemoval | null;
}

/** Where the document stands in the Owner Area now. */
export type OwnerAreaState =
  | { kind: "not_published" }
  /** Owners see this version; "Updated" when an earlier version was Published before it. */
  | { kind: "shown"; version: number; publishedAt: Date; updated: boolean }
  | ({ kind: "removed"; version: number } & WorkspaceRemoval);

/** A document, with its latest version's fields at the top and every version below. */
export interface WorkspaceDocument extends Omit<WorkspaceDocumentVersion, "id"> {
  id: string;
  section: UploadSection;
  /** For an amendment, its base document (D-087). */
  amendsDocumentId: string | null;
  /** The latest version. */
  versionId: string;
  ownerArea: OwnerAreaState;
  /** Every version, newest first. */
  versions: WorkspaceDocumentVersion[];
}

export interface WorkspaceSection {
  info: SectionInfo & { section: UploadSection };
  /** Base documents and other documents in date order, each followed by its amendments in date order. */
  documents: WorkspaceDocument[];
  /** On the checklist: every statutory section. Null for Other documents. */
  status: SectionStatus | null;
}

export interface WorkspaceDocuments {
  sections: WorkspaceSection[];
  checklist: { section: ChecklistSection; heading: string; status: SectionStatus }[];
}

/** A document as owners see it now: the version on show and when it was Published. */
export interface PostedDocument {
  documentId: string;
  section: UploadSection;
  amendsDocumentId: string | null;
  versionId: string;
  version: number;
  title: string;
  documentDate: string;
  expiresOn: string | null;
  postedFileId: string;
  sizeBytes: number;
  publishedAt: Date;
  /** An earlier version was Published before this one. */
  updated: boolean;
}

/** Every document in the Owner Area now, with the version owners see (D-087). */
export async function postedDocuments(tx: Tx): Promise<PostedDocument[]> {
  const rows = await tx
    .selectFrom("associationDocumentPublication as publication")
    .innerJoin("associationDocumentVersion as version", "version.id", "publication.documentVersionId")
    .innerJoin("associationDocument as document", "document.id", "publication.documentId")
    .innerJoin("storedFile as posted", "posted.id", "version.postedFileId")
    .leftJoin("associationDocumentRemoval as removal", "removal.documentVersionId", "publication.documentVersionId")
    .select([
      "document.id as documentId",
      "document.section",
      "document.amendsDocumentId",
      "version.id as versionId",
      "version.version",
      "version.title",
      "version.documentDate",
      "version.expiresOn",
      "version.postedFileId",
      "posted.sizeBytes",
      "publication.publishedAt",
      "removal.removedAt",
    ])
    .orderBy("document.id")
    .orderBy("version.version", "desc")
    .execute();

  const byDocument = Map.groupBy(rows, (row) => row.documentId);
  return [...byDocument.values()].flatMap(([latest, ...earlier]) =>
    !latest || latest.removedAt !== null
      ? []
      : [
          {
            documentId: latest.documentId,
            section: latest.section,
            amendsDocumentId: latest.amendsDocumentId,
            versionId: latest.versionId,
            version: latest.version,
            title: latest.title,
            documentDate: latest.documentDate,
            expiresOn: latest.expiresOn,
            postedFileId: latest.postedFileId,
            sizeBytes: Number(latest.sizeBytes),
            publishedAt: latest.publishedAt,
            updated: earlier.length > 0,
          },
        ],
  );
}

/** How many documents each section has in the Owner Area now. */
export async function postedDocumentCounts(tx: Tx): Promise<Map<UploadSection, number>> {
  const counts = new Map<UploadSection, number>();
  for (const { section } of await postedDocuments(tx)) counts.set(section, (counts.get(section) ?? 0) + 1);
  return counts;
}

/**
 * Each section's standing "None as of" date: its latest confirmation, if made
 * after anything was last Published there. A later Publish ends it.
 */
export async function standingNoneConfirmations(tx: Tx): Promise<Map<UploadSection, string>> {
  const confirmations = await tx
    .selectFrom("associationDocumentNone")
    .select(["section", "noneAsOf", "confirmedAt"])
    .orderBy("confirmedAt", "desc")
    .execute();
  const lastPublished = await tx
    .selectFrom("associationDocumentPublication")
    .innerJoin("associationDocument", "associationDocument.id", "associationDocumentPublication.documentId")
    .select(["associationDocument.section", (eb) => eb.fn.max("associationDocumentPublication.publishedAt").as("at")])
    .groupBy("associationDocument.section")
    .execute();
  const published = new Map(lastPublished.map((row) => [row.section, new Date(row.at)]));

  // Newest first, so the first confirmation seen for a section is its latest.
  const seen = new Set<UploadSection>();
  const standing = new Map<UploadSection, string>();
  for (const { section, noneAsOf, confirmedAt } of confirmations) {
    if (seen.has(section)) continue;
    seen.add(section);
    const lastPublishedAt = published.get(section);
    if (!lastPublishedAt || confirmedAt > lastPublishedAt) standing.set(section, noneAsOf);
  }
  return standing;
}

export async function listAssociationDocuments(
  database: Database,
  associationId: string,
  now: Date,
): Promise<WorkspaceDocuments> {
  return database.inAssociation(associationId, async (tx) => {
    const { timeZone } = await tx
      .selectFrom("association")
      .select("timeZone")
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();
    const today = localDate(now, timeZone);
    const documents = await workspaceDocuments(tx);
    const posted = await postedDocuments(tx);
    const none = await standingNoneConfirmations(tx);

    const statusOf = (section: ChecklistSection) => {
      const inSection = posted.filter((document) => document.section === section);
      return sectionStatus(
        section,
        {
          // A base governing document is what counts for a–c; amendments alone don't (D-094).
          postedCount: inSection.filter((document) => !takesAmendments(section) || document.amendsDocumentId === null)
            .length,
          noneAsOf: none.get(section) ?? null,
          policies: hasExpiry(section)
            ? inSection.map((document) => ({ title: document.title, expiresOn: document.expiresOn! }))
            : undefined,
        },
        today,
      );
    };
    const sections = SECTIONS.filter((info): info is SectionInfo & { section: UploadSection } => !info.generated).map(
      (info) => ({
        info,
        documents: withAmendmentsUnderBase(documents.filter((document) => document.section === info.section)),
        status: info.required ? statusOf(info.section as ChecklistSection) : null,
      }),
    );
    const checklist = CHECKLIST_SECTIONS.map((section) => ({
      section,
      heading: SECTIONS.find((info) => info.section === section)!.heading,
      status: statusOf(section),
    }));
    return { sections, checklist };
  });
}

export interface WorkspaceDocumentDetail {
  document: WorkspaceDocument;
  /** For an amendment, its base document. */
  base: WorkspaceDocument | null;
  /** For a base document, its amendments in date order. */
  amendments: WorkspaceDocument[];
}

export async function getAssociationDocument(
  database: Database,
  associationId: string,
  documentId: string,
): Promise<WorkspaceDocument | null> {
  return (await getAssociationDocumentDetail(database, associationId, documentId))?.document ?? null;
}

/** A document with its base document or its amendments, for its Workspace page. */
export async function getAssociationDocumentDetail(
  database: Database,
  associationId: string,
  documentId: string,
): Promise<WorkspaceDocumentDetail | null> {
  if (!/^[0-9a-f-]{36}$/.test(documentId)) return null;
  return database.inAssociation(associationId, async (tx) => {
    const documents = await workspaceDocuments(tx);
    const document = documents.find((candidate) => candidate.id === documentId);
    if (!document) return null;
    return {
      document,
      base: documents.find((candidate) => candidate.id === document.amendsDocumentId) ?? null,
      amendments: documents.filter((candidate) => candidate.amendsDocumentId === document.id),
    };
  });
}

/** Base documents in date order, each followed by its own amendments in date order (D-087). */
function withAmendmentsUnderBase(documents: WorkspaceDocument[]): WorkspaceDocument[] {
  const ids = new Set(documents.map((document) => document.id));
  return documents
    .filter((document) => document.amendsDocumentId === null || !ids.has(document.amendsDocumentId))
    .flatMap((base) => [base, ...documents.filter((document) => document.amendsDocumentId === base.id)]);
}

/** Every document, each with all its versions, by the latest version's own date. */
async function workspaceDocuments(tx: Tx): Promise<WorkspaceDocument[]> {
  const rows = await tx
    .selectFrom("associationDocumentVersion as version")
    .innerJoin("associationDocument as document", "document.id", "version.documentId")
    .innerJoin("storedFile as posted", "posted.id", "version.postedFileId")
    .leftJoin("storedFile as original", "original.id", "version.originalFileId")
    .leftJoin("associationDocumentPublication as publication", "publication.documentVersionId", "version.id")
    .leftJoin("associationDocumentRemoval as removal", "removal.documentVersionId", "version.id")
    .select([
      "document.id",
      "document.section",
      "document.amendsDocumentId",
      "version.id as versionId",
      "version.version",
      "version.title",
      "version.documentDate",
      "version.expiresOn",
      "version.addedAt",
      "version.addedByName",
      "version.postedHasTextLayer",
      "version.postedIsTagged",
      "posted.id as postedId",
      "posted.fileName as postedFileName",
      "posted.contentType as postedContentType",
      "posted.sizeBytes as postedSizeBytes",
      "original.id as originalId",
      "original.fileName as originalFileName",
      "original.contentType as originalContentType",
      "original.sizeBytes as originalSizeBytes",
      "publication.publishedAt",
      "publication.publisherName",
      "publication.authorisingDirector",
      "publication.redactionConfirmed",
      "removal.removedAt",
      "removal.removedByName",
      "removal.reason as removalReason",
    ])
    .orderBy("version.documentId")
    .orderBy("version.version", "desc")
    .execute();

  const toVersion = (row: (typeof rows)[number]): WorkspaceDocumentVersion => ({
    id: row.versionId,
    version: row.version,
    title: row.title,
    documentDate: row.documentDate,
    expiresOn: row.expiresOn,
    addedAt: row.addedAt,
    addedByName: row.addedByName,
    postedCopy: {
      id: row.postedId,
      fileName: row.postedFileName,
      contentType: row.postedContentType,
      sizeBytes: Number(row.postedSizeBytes),
    },
    original:
      row.originalId === null
        ? null
        : {
            id: row.originalId,
            fileName: row.originalFileName,
            contentType: row.originalContentType!,
            sizeBytes: Number(row.originalSizeBytes),
          },
    accessibilityWarning: accessibilityWarning({ hasTextLayer: row.postedHasTextLayer, tagged: row.postedIsTagged }),
    publication:
      row.publishedAt === null
        ? null
        : {
            publishedAt: row.publishedAt,
            publisherName: row.publisherName!,
            authorisingDirector: row.authorisingDirector!,
            redactionConfirmed: row.redactionConfirmed ?? [],
          },
    removal:
      row.removedAt === null ? null : { removedAt: row.removedAt, removedByName: row.removedByName!, reason: row.removalReason! },
  });

  return [...Map.groupBy(rows, (row) => row.id).values()]
    .map((documentRows): WorkspaceDocument => {
      const [first] = documentRows;
      const versions = documentRows.map(toVersion);
      const [latest] = versions;
      const { id: versionId, ...latestFields } = latest!;
      return {
        ...latestFields,
        id: first!.id,
        section: first!.section,
        amendsDocumentId: first!.amendsDocumentId,
        versionId,
        ownerArea: ownerAreaState(versions),
        versions,
      };
    })
    .sort((a, b) => a.documentDate.localeCompare(b.documentDate) || a.title.localeCompare(b.title));
}

/** Owners see the latest Published version, unless it was removed (D-087). Versions come newest first. */
function ownerAreaState(versions: WorkspaceDocumentVersion[]): OwnerAreaState {
  const [shown, ...earlier] = versions.filter((version) => version.publication !== null);
  if (!shown) return { kind: "not_published" };
  if (shown.removal) return { kind: "removed", version: shown.version, ...shown.removal };
  return { kind: "shown", version: shown.version, publishedAt: shown.publication!.publishedAt, updated: earlier.length > 0 };
}
