import { randomUUID } from "node:crypto";

import {
  isUploadSection,
  REDACTION_CHECKLIST,
  sectionInfo,
  type UploadSection,
} from "@/lib/association-documents";
import { siteStatus } from "@/server/associations/site-status";
import { localDate } from "@/server/clock/calendar";
import { CommandRefused, defineCommand, type CommandContext } from "@/server/commands/command";
import { isCalendarDate, requiredText } from "@/server/commands/fields";
import { ANY_FILE_TYPES, MAX_FILE_BYTES } from "@/server/files/file-types";
import { FileRefused, type StoredFile } from "@/server/files/file-store";
import { checkPdfAccessibility, type PdfAccessibility } from "@/server/files/pdf-accessibility";
import { isNeverPublished, neverPublishedRefusal, type NeverPublishedRecord } from "@/server/owner-area/never-published";
import { postedDocumentCounts } from "./queries";

/**
 * Association documents (D-085, D-088, D-092, D-094, D-100, D-159).
 *
 * - The Manager uploads a document into exactly one section, with its title and
 *   its own date (effective, adopted or recorded). It carries a posted copy, a
 *   PDF, and, when that copy was redacted, the original, which may be any file
 *   type and stays in the Workspace. The app never redacts.
 * - The posted copy is checked for a text layer and tags. A failure is kept as a
 *   warning on the document; it never blocks a Publish and owners never see it.
 * - Every Owner Area Publish needs the (5)(g) confirmation: each item on the
 *   checklist is absent from the posted copy or redacted (§ 720.303(4)(b)4). It
 *   is recorded with the publisher, the time and the typed authorising director
 *   (D-010), none of which owners see. Nothing is Published while the site isn't
 *   live (D-075).
 * - The records D-092 and D-144 name are refused by name, with no override.
 * - For the rules, j and k, the Manager may confirm "None as of <today>" while
 *   nothing is posted there.
 */

/** A file for a document: an upload, with the name the browser gave it. */
export interface DocumentUpload {
  uploadId: string;
  fileName?: string | null;
}

export const addAssociationDocument = defineCommand<
  {
    associationId: string;
    section: UploadSection;
    title: string;
    /** The document's own date, YYYY-MM-DD. */
    documentDate: string;
    /** What owners will download: a PDF. */
    postedCopy: DocumentUpload;
    /** The original, when the posted copy was redacted from it: any file type, Workspace only. */
    original?: DocumentUpload | null;
  },
  { documentId: string; documentVersionId: string; accessibility: PdfAccessibility }
>({
  name: "association_document.add",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, actor, associationId } = context;
    if (!isUploadSection(input.section)) throw new CommandRefused(this.name, "Choose the section the document belongs in.");
    const title = requiredText(this.name, "The document's title", input.title);
    if (!isCalendarDate(input.documentDate)) {
      throw new CommandRefused(this.name, "Enter the document's date: when it took effect, was adopted or was recorded.");
    }
    if (!input.postedCopy.uploadId) throw new CommandRefused(this.name, "Choose the posted copy: a PDF.");

    let accessibility: PdfAccessibility = { hasTextLayer: false, tagged: false };
    const postedFile = await keepFile(this.name, context, "The posted copy", input.postedCopy, {
      types: ["pdf"],
      inspect: (bytes) => (accessibility = checkPdfAccessibility(bytes)),
    });
    const originalFile = input.original?.uploadId
      ? await keepFile(this.name, context, "The original", input.original, { types: ANY_FILE_TYPES })
      : null;

    const documentId = randomUUID();
    const documentVersionId = randomUUID();
    await tx.insertInto("associationDocument").values({ id: documentId, associationId, section: input.section, createdAt: now }).execute();
    await tx
      .insertInto("associationDocumentVersion")
      .values({
        id: documentVersionId,
        associationId,
        documentId,
        version: 1,
        title,
        documentDate: input.documentDate,
        postedFileId: postedFile.id,
        originalFileId: originalFile?.id ?? null,
        postedHasTextLayer: accessibility.hasTextLayer,
        postedIsTagged: accessibility.tagged,
        addedAt: now,
        addedById: actor.id,
        addedByName: actor.name,
      })
      .execute();

    return {
      output: { documentId, documentVersionId, accessibility },
      audit: {
        documentId,
        documentVersionId,
        section: input.section,
        title,
        documentDate: input.documentDate,
        postedCopy: fileAudit(postedFile),
        original: originalFile ? fileAudit(originalFile) : undefined,
        postedHasTextLayer: accessibility.hasTextLayer,
        postedIsTagged: accessibility.tagged,
      },
    };
  },
});

/** What can be asked to be Published to the Owner Area. Only Association documents can be. */
export type OwnerAreaRecord = { type: "association_document"; documentId: string } | { type: NeverPublishedRecord; id: string };

export const publishToOwnerArea = defineCommand<
  {
    associationId: string;
    record: OwnerAreaRecord;
    authorisingDirector: string;
    /** The (5)(g) checklist items the Manager ticked, in the words shown. */
    redactionConfirmed: readonly string[];
  },
  { documentVersionId: string; version: number }
>({
  name: "owner_area.publish",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    const { record } = input;
    if (isNeverPublished(record.type)) throw new CommandRefused(this.name, neverPublishedRefusal(record.type));
    if (record.type !== "association_document") throw new CommandRefused(this.name, "Only Association documents can be published here.");

    const versions = await tx
      .selectFrom("associationDocumentVersion")
      .innerJoin("associationDocument", "associationDocument.id", "associationDocumentVersion.documentId")
      .leftJoin(
        "associationDocumentPublication",
        "associationDocumentPublication.documentVersionId",
        "associationDocumentVersion.id",
      )
      .select([
        "associationDocumentVersion.id",
        "associationDocumentVersion.version",
        "associationDocumentVersion.title",
        "associationDocument.section",
        "associationDocumentPublication.publishedAt",
      ])
      .where("associationDocumentVersion.documentId", "=", record.documentId)
      .orderBy("associationDocumentVersion.version", "desc")
      .execute();
    const [latest] = versions;
    if (!latest) throw new CommandRefused(this.name, "There is no such document.");
    if (latest.publishedAt) throw new CommandRefused(this.name, `“${latest.title}” is already published to the Owner Area.`);

    const status = await siteStatus(tx, associationId);
    if (status === "not_launched") {
      throw new CommandRefused(this.name, "The Public Site hasn't launched yet, so nothing can be published.");
    }
    if (status === "offline") throw new CommandRefused(this.name, "The Public Site is offline, so nothing can be published.");

    const confirmed = new Set(input.redactionConfirmed);
    if (!REDACTION_CHECKLIST.every((item) => confirmed.has(item))) {
      throw new CommandRefused(
        this.name,
        "Confirm every item on the (5)(g) checklist: the posted copy contains none of them, or they are redacted.",
      );
    }
    const authorisingDirector = requiredText(this.name, "The authorising director", input.authorisingDirector);

    await tx
      .insertInto("associationDocumentPublication")
      .values({
        documentVersionId: latest.id,
        associationId,
        documentId: record.documentId,
        publishedAt: now,
        publisherId: actor.id,
        publisherName: actor.name,
        authorisingDirector,
        redactionConfirmed: [...REDACTION_CHECKLIST],
      })
      .execute();

    return {
      output: { documentVersionId: latest.id, version: latest.version },
      audit: {
        documentId: record.documentId,
        documentVersionId: latest.id,
        version: latest.version,
        section: latest.section,
        title: latest.title,
        authorisingDirector,
        redactionConfirmed: [...REDACTION_CHECKLIST],
      },
    };
  },
});

export const confirmNoneAsOf = defineCommand<
  { associationId: string; section: UploadSection },
  { noneAsOf: string }
>({
  name: "association_document.confirm_none",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    if (!isUploadSection(input.section) || !sectionInfo(input.section).noneAllowed) {
      throw new CommandRefused(this.name, "Only the rules and the j and k sections can be confirmed as having nothing to post.");
    }
    const heading = sectionInfo(input.section).heading;
    const posted = (await postedDocumentCounts(tx)).get(input.section) ?? 0;
    if (posted > 0) throw new CommandRefused(this.name, `${heading} has a document posted, so it isn't empty.`);

    const { timeZone } = await tx
      .selectFrom("association")
      .select("timeZone")
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();
    const noneAsOf = localDate(now, timeZone);
    const latest = await tx
      .selectFrom("associationDocumentNone")
      .select("noneAsOf")
      .where("section", "=", input.section)
      .orderBy("confirmedAt", "desc")
      .limit(1)
      .executeTakeFirst();
    if (latest?.noneAsOf === noneAsOf) throw new CommandRefused(this.name, `${heading} is already confirmed as none today.`);

    await tx
      .insertInto("associationDocumentNone")
      .values({
        id: randomUUID(),
        associationId,
        section: input.section,
        noneAsOf,
        confirmedAt: now,
        confirmedById: actor.id,
        confirmedByName: actor.name,
      })
      .execute();
    return { output: { noneAsOf }, audit: { section: input.section, noneAsOf } };
  },
});

async function keepFile(
  command: string,
  { keepUpload }: CommandContext,
  what: string,
  upload: DocumentUpload,
  options: { types: Parameters<CommandContext["keepUpload"]>[0]["types"]; inspect?: (bytes: Uint8Array) => void },
): Promise<StoredFile> {
  try {
    return await keepUpload({ uploadId: upload.uploadId, fileName: upload.fileName, maxBytes: MAX_FILE_BYTES, ...options });
  } catch (error) {
    if (error instanceof FileRefused) throw new CommandRefused(command, `${what}: ${error.message}`);
    throw error;
  }
}

function fileAudit(file: StoredFile) {
  return {
    fileId: file.id,
    fileName: file.fileName ?? undefined,
    contentType: file.contentType,
    sizeBytes: file.sizeBytes,
    sha256: file.sha256,
  };
}
