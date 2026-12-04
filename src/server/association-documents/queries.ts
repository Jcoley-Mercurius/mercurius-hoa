import { SECTIONS, type SectionInfo, type UploadSection } from "@/lib/association-documents";
import type { Database, Tx } from "@/server/db/database";
import { accessibilityWarning } from "@/server/files/pdf-accessibility";
import { CHECKLIST_SECTIONS, sectionStatus, type ChecklistSection, type SectionStatus } from "./section-status";

/**
 * Association documents as the Workspace sees them: every section with its
 * documents, each one's files, accessibility warning (D-159) and publication
 * record (D-010), and the section status checklist (D-094). The Owner Area reads
 * its own view, in owner-area/association-documents.ts, which carries none of
 * the warnings or publication records.
 */

export interface WorkspaceDocumentFile {
  id: string;
  fileName: string | null;
  contentType: string;
  sizeBytes: number;
}

export interface WorkspaceDocument {
  id: string;
  section: UploadSection;
  versionId: string;
  version: number;
  title: string;
  documentDate: string;
  addedAt: Date;
  addedByName: string;
  postedCopy: WorkspaceDocumentFile;
  original: WorkspaceDocumentFile | null;
  /** The D-159 warning about the posted copy; null when it has text and tags. Never shown to owners. */
  accessibilityWarning: string | null;
  publication: { publishedAt: Date; publisherName: string; authorisingDirector: string; redactionConfirmed: string[] } | null;
}

export interface WorkspaceSection {
  info: SectionInfo & { section: UploadSection };
  documents: WorkspaceDocument[];
  /** On the checklist: every statutory section. Null for Other documents. */
  status: SectionStatus | null;
}

export interface WorkspaceDocuments {
  sections: WorkspaceSection[];
  checklist: { section: ChecklistSection; heading: string; status: SectionStatus }[];
}

/** How many documents each section has in the Owner Area now. */
export async function postedDocumentCounts(tx: Tx): Promise<Map<UploadSection, number>> {
  const rows = await tx
    .selectFrom("associationDocumentPublication")
    .innerJoin("associationDocument", "associationDocument.id", "associationDocumentPublication.documentId")
    .select(["associationDocument.section", (eb) => eb.fn.count<string>("associationDocument.id").distinct().as("count")])
    .groupBy("associationDocument.section")
    .execute();
  return new Map(rows.map((row) => [row.section, Number(row.count)]));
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

export async function listAssociationDocuments(database: Database, associationId: string): Promise<WorkspaceDocuments> {
  return database.inAssociation(associationId, async (tx) => {
    const documents = await workspaceDocuments(tx);
    const posted = await postedDocumentCounts(tx);
    const none = await standingNoneConfirmations(tx);

    const statusOf = (section: ChecklistSection) =>
      sectionStatus(section, { postedCount: posted.get(section) ?? 0, noneAsOf: none.get(section) ?? null });
    const sections = SECTIONS.filter((info): info is SectionInfo & { section: UploadSection } => !info.generated).map(
      (info) => ({
        info,
        documents: documents.filter((document) => document.section === info.section),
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

export async function getAssociationDocument(
  database: Database,
  associationId: string,
  documentId: string,
): Promise<WorkspaceDocument | null> {
  if (!/^[0-9a-f-]{36}$/.test(documentId)) return null;
  return database.inAssociation(associationId, async (tx) => (await workspaceDocuments(tx, documentId))[0] ?? null);
}

/** Each document's latest version, oldest section first, then by the document's own date. */
async function workspaceDocuments(tx: Tx, documentId?: string): Promise<WorkspaceDocument[]> {
  let query = tx
    .selectFrom("associationDocumentVersion as version")
    .innerJoin("associationDocument as document", "document.id", "version.documentId")
    .innerJoin("storedFile as posted", "posted.id", "version.postedFileId")
    .leftJoin("storedFile as original", "original.id", "version.originalFileId")
    .leftJoin("associationDocumentPublication as publication", "publication.documentVersionId", "version.id")
    .select([
      "document.id",
      "document.section",
      "version.id as versionId",
      "version.version",
      "version.title",
      "version.documentDate",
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
    ])
    .orderBy("version.documentId")
    .orderBy("version.version", "desc");
  if (documentId) query = query.where("document.id", "=", documentId);
  const rows = await query.execute();

  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) if (!latest.has(row.id)) latest.set(row.id, row);

  return [...latest.values()]
    .map(
      (row): WorkspaceDocument => ({
        id: row.id,
        section: row.section,
        versionId: row.versionId,
        version: row.version,
        title: row.title,
        documentDate: row.documentDate,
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
      }),
    )
    .sort((a, b) => a.documentDate.localeCompare(b.documentDate) || a.title.localeCompare(b.title));
}
