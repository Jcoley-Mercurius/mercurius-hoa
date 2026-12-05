import { randomUUID } from "node:crypto";

import {
  CERTIFICATE_KINDS,
  hasExpiry,
  hasFiscalYear,
  isDirectorCertifications,
  isUploadSection,
  REDACTION_CHECKLIST,
  sectionInfo,
  takesAmendments,
  type CertificateKind,
  type UploadSection,
} from "@/lib/association-documents";
import { formatCalendarDate } from "@/lib/format";
import { fiscalYearOfDate } from "@/server/associations/fiscal-year";
import { siteStatus } from "@/server/associations/site-status";
import { localDate } from "@/server/clock/calendar";
import { CommandRefused, defineCommand, type CommandContext } from "@/server/commands/command";
import { isCalendarDate, requiredText, wholeNumber } from "@/server/commands/fields";
import type { Tx } from "@/server/db/database";
import { ANY_FILE_TYPES, MAX_FILE_BYTES } from "@/server/files/file-types";
import { FileRefused, type StoredFile } from "@/server/files/file-store";
import { checkPdfAccessibility, type PdfAccessibility } from "@/server/files/pdf-accessibility";
import { writePdf } from "@/server/files/pdf-writer";
import { isNeverPublished, neverPublishedRefusal, type NeverPublishedRecord } from "@/server/owner-area/never-published";
import { adoptionLine, RETENTION_RULES_TITLE, rulesParagraphs } from "@/server/retention/draft";
import { associationCalendar, postedDocumentCounts, postedDocuments } from "./queries";
import { certificateDueOn } from "./section-status";

/**
 * Association documents (D-085, D-087, D-088, D-092, D-094, D-100, D-159).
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
 * - An insurance policy records the date it expires; nothing else does (D-094).
 * - Keeping the set current (D-087): Add amendment files an amendment as its own
 *   document under a base document in a–c. Replace adds a new version, which is
 *   Published like any other; until then owners keep seeing the version before,
 *   and after it they see only the new one, "Updated". Every version stays in
 *   the Workspace. Remove from Owner Area records a reason against the version
 *   owners were seeing; nothing is deleted, and that version is never shown
 *   again.
 * - Budgets and financial reports (D-098): each fiscal year's is its own
 *   document, uploaded with its fiscal year. A budget may be proposed; owners
 *   see it as "Proposed <year>" until the adopted one is posted. A fiscal year
 *   has one adopted budget, one proposed budget and one financial report;
 *   Replace corrects a year's file.
 * - Director certifications (D-093; L-27): one entry per director, with the
 *   date they were elected or appointed. Certificates are added to the entry,
 *   the education certificate or an annual continuing-education one, and
 *   Published like any document. A director who leaves is marked "no longer
 *   serving"; their certificates leave the Owner Area and stay here.
 * - Copy-or-notice duties (D-097; L-26): an amendment, an adopted budget or a
 *   financial report carries one. Ticking it records "done on <date>"; posting
 *   never meets it.
 * - Records retention rules (D-090; § 720.303(4)(c)): the section holds one
 *   document, and every version of it records the day the Board adopted it, as
 *   its document date, and the typed director confirming the adoption, so rules
 *   the Board hasn't adopted can't be Published. The Manager uploads an adopted
 *   policy, or edits and saves the app's draft and then records the Board's
 *   adoption of it; the app makes the posted copy from the saved draft.
 */

/** A file for a document: an upload, with the name the browser gave it. */
export interface DocumentUpload {
  uploadId: string;
  fileName?: string | null;
}

/** What every version of a document carries: its title, its own date and its files. */
interface VersionInput {
  title: string;
  /** The document's own date, YYYY-MM-DD. */
  documentDate: string;
  /** What owners will download: a PDF. */
  postedCopy: DocumentUpload;
  /** The original, when the posted copy was redacted from it: any file type, Workspace only. */
  original?: DocumentUpload | null;
}

/** What some sections' versions also record: an insurance policy's expiry (D-094), the rules' adoption (D-090). */
interface SectionVersionInput extends VersionInput {
  /** Insurance policies only, and required for them: the last day the policy covers, YYYY-MM-DD. */
  expiresOn?: string | null;
  /**
   * Retention rules only, and required for them: the typed director confirming
   * the Board adopted it. The document date is the day it was adopted.
   */
  adoptionDirector?: string | null;
}

export const addAssociationDocument = defineCommand<
  {
    associationId: string;
    section: UploadSection;
    /** Budgets and financial reports only, and required for them: the fiscal year it is for (D-098). */
    fiscalYear?: number | null;
    /** Budgets only: a proposed budget, not yet adopted. */
    proposed?: boolean;
  } & SectionVersionInput,
  { documentId: string; documentVersionId: string; accessibility: PdfAccessibility }
>({
  name: "association_document.add",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, associationId } = context;
    if (!isUploadSection(input.section)) throw new CommandRefused(this.name, "Choose the section the document belongs in.");
    if (isDirectorCertifications(input.section)) {
      throw new CommandRefused(this.name, "Add a director certificate from the director's entry under Director certifications.");
    }
    const fiscal = await fiscalYearFields(this.name, context, input.section, input);
    if (input.section === "retention_rules" && (await retentionRulesDocument(tx))) {
      throw new CommandRefused(this.name, "The retention rules are already uploaded. To post new rules, open them and use Replace.");
    }
    const fields = await versionFields(this.name, context, input.section, input);
    const kept = await keepVersionFiles(this.name, context, input);

    const documentId = randomUUID();
    await tx
      .insertInto("associationDocument")
      .values({ id: documentId, associationId, section: input.section, createdAt: now, ...fiscal })
      .execute();
    const documentVersionId = await insertVersion(context, documentId, 1, fields, kept);

    return {
      output: { documentId, documentVersionId, accessibility: kept.accessibility },
      audit: {
        documentId,
        documentVersionId,
        section: input.section,
        fiscalYear: fiscal.fiscalYear ?? undefined,
        proposed: fiscal.proposed || undefined,
        ...versionAudit(fields, kept),
      },
    };
  },
});

/** The fiscal year and proposed flag a document is uploaded with, checked against the section (D-098). */
async function fiscalYearFields(
  command: string,
  { tx, now, associationId }: CommandContext,
  section: UploadSection,
  input: { fiscalYear?: number | null; proposed?: boolean },
): Promise<{ fiscalYear: number | null; proposed: boolean }> {
  const proposed = input.proposed ?? false;
  if (!hasFiscalYear(section)) {
    if (input.fiscalYear != null) throw new CommandRefused(command, "Only a budget or financial report has a fiscal year.");
    if (proposed) throw new CommandRefused(command, "Only a budget can be proposed.");
    return { fiscalYear: null, proposed: false };
  }
  if (proposed && section !== "budgets") throw new CommandRefused(command, "Only a budget can be proposed.");
  if (input.fiscalYear == null) throw new CommandRefused(command, "Choose the fiscal year it is for.");
  const fiscalYear = wholeNumber(command, "The fiscal year", input.fiscalYear, 1900, 2200);

  const { today, calendar } = await associationCalendar(tx, associationId, now);
  const current = fiscalYearOfDate(today, calendar.fiscalYearStartMonth);
  if (section === "budgets" && fiscalYear > current + 1) {
    throw new CommandRefused(command, `A budget can be for fiscal year ${current + 1} at the latest.`);
  }
  if (section === "financial_reports" && fiscalYear >= current) {
    throw new CommandRefused(command, `Fiscal year ${fiscalYear} hasn't ended, so it has no financial report yet.`);
  }

  const existing = await tx
    .selectFrom("associationDocument")
    .select("proposed")
    .where("section", "=", section)
    .where("fiscalYear", "=", fiscalYear)
    .execute();
  const what = section === "budgets" ? (proposed ? "a proposed budget" : "an adopted budget") : "a financial report";
  if (existing.some((document) => document.proposed === proposed)) {
    throw new CommandRefused(command, `Fiscal year ${fiscalYear} already has ${what}. To correct its file, open it and use Replace.`);
  }
  if (proposed && existing.some((document) => !document.proposed)) {
    throw new CommandRefused(command, `Fiscal year ${fiscalYear}'s adopted budget is already uploaded.`);
  }
  return { fiscalYear, proposed };
}

export const addAmendment = defineCommand<
  { associationId: string; baseDocumentId: string } & VersionInput,
  { documentId: string; documentVersionId: string; accessibility: PdfAccessibility }
>({
  name: "association_document.add_amendment",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, associationId } = context;
    const base = await tx
      .selectFrom("associationDocument")
      .innerJoin("associationDocumentVersion", "associationDocumentVersion.documentId", "associationDocument.id")
      .select(["associationDocument.section", "associationDocument.amendsDocumentId", "associationDocumentVersion.title"])
      .where("associationDocument.id", "=", input.baseDocumentId)
      .orderBy("associationDocumentVersion.version", "desc")
      .limit(1)
      .executeTakeFirst();
    if (!base) throw new CommandRefused(this.name, "There is no such document.");
    if (!takesAmendments(base.section)) {
      throw new CommandRefused(this.name, "Only the articles, bylaws and declaration take amendments.");
    }
    if (base.amendsDocumentId !== null) {
      throw new CommandRefused(this.name, "Add an amendment to its base document, not to another amendment.");
    }
    const fields = await versionFields(this.name, context, base.section, input);
    const kept = await keepVersionFiles(this.name, context, input);

    const documentId = randomUUID();
    await tx
      .insertInto("associationDocument")
      .values({ id: documentId, associationId, section: base.section, amendsDocumentId: input.baseDocumentId, createdAt: now })
      .execute();
    const documentVersionId = await insertVersion(context, documentId, 1, fields, kept);

    return {
      output: { documentId, documentVersionId, accessibility: kept.accessibility },
      audit: {
        documentId,
        documentVersionId,
        section: base.section,
        baseDocumentId: input.baseDocumentId,
        baseTitle: base.title,
        ...versionAudit(fields, kept),
      },
    };
  },
});

export const replaceAssociationDocument = defineCommand<
  { associationId: string; documentId: string } & SectionVersionInput,
  { documentVersionId: string; version: number; accessibility: PdfAccessibility }
>({
  name: "association_document.replace",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx } = context;
    const latest = await tx
      .selectFrom("associationDocument")
      .innerJoin("associationDocumentVersion", "associationDocumentVersion.documentId", "associationDocument.id")
      .select(["associationDocument.section", "associationDocumentVersion.version", "associationDocumentVersion.title"])
      .where("associationDocument.id", "=", input.documentId)
      .orderBy("associationDocumentVersion.version", "desc")
      .limit(1)
      .executeTakeFirst();
    if (!latest) throw new CommandRefused(this.name, "There is no such document.");
    const fields = await versionFields(this.name, context, latest.section, input);
    const kept = await keepVersionFiles(this.name, context, input);

    const version = latest.version + 1;
    const documentVersionId = await insertVersion(context, input.documentId, version, fields, kept);

    return {
      output: { documentVersionId, version, accessibility: kept.accessibility },
      audit: {
        documentId: input.documentId,
        documentVersionId,
        version,
        section: latest.section,
        replacedTitle: latest.title,
        ...versionAudit(fields, kept),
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
      .leftJoin(
        "associationDocumentRemoval",
        "associationDocumentRemoval.documentVersionId",
        "associationDocumentVersion.id",
      )
      .leftJoin("directorEntry", "directorEntry.id", "associationDocument.directorEntryId")
      .leftJoin("directorDeparture", "directorDeparture.directorEntryId", "associationDocument.directorEntryId")
      .select([
        "associationDocumentVersion.id",
        "associationDocumentVersion.version",
        "associationDocumentVersion.title",
        "associationDocument.section",
        "associationDocumentPublication.publishedAt",
        "associationDocumentRemoval.removedAt",
        "directorEntry.directorName",
        "directorDeparture.leftOn as directorLeftOn",
      ])
      .where("associationDocumentVersion.documentId", "=", record.documentId)
      .orderBy("associationDocumentVersion.version", "desc")
      .execute();
    const [latest] = versions;
    if (!latest) throw new CommandRefused(this.name, "There is no such document.");
    if (latest.directorLeftOn) {
      throw new CommandRefused(this.name, `${latest.directorName} is no longer serving, so their certificates aren't posted.`);
    }
    if (latest.removedAt) {
      throw new CommandRefused(
        this.name,
        `This version of “${latest.title}” was removed from the Owner Area. To post the document again, replace it with a new version and publish that.`,
      );
    }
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

export const removeFromOwnerArea = defineCommand<
  { associationId: string; documentId: string; reason: string },
  { documentVersionId: string; version: number }
>({
  name: "owner_area.remove",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    const shown = (await postedDocuments(tx)).find((document) => document.documentId === input.documentId);
    if (!shown) throw new CommandRefused(this.name, "That document isn't in the Owner Area.");
    const reason = requiredText(this.name, "The reason for removing it", input.reason);

    await tx
      .insertInto("associationDocumentRemoval")
      .values({
        documentVersionId: shown.versionId,
        associationId,
        documentId: input.documentId,
        removedAt: now,
        removedById: actor.id,
        removedByName: actor.name,
        reason,
      })
      .execute();
    return {
      output: { documentVersionId: shown.versionId, version: shown.version },
      audit: {
        documentId: input.documentId,
        documentVersionId: shown.versionId,
        version: shown.version,
        section: shown.section,
        title: shown.title,
        reason,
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

export const addDirectorEntry = defineCommand<
  {
    associationId: string;
    directorName: string;
    /** YYYY-MM-DD: the day they were elected or appointed. */
    tookOfficeOn: string;
    tookOfficeBy: "elected" | "appointed";
  },
  { directorEntryId: string; certificateDueOn: string }
>({
  name: "director_entry.add",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    const directorName = requiredText(this.name, "The director's name", input.directorName);
    if (input.tookOfficeBy !== "elected" && input.tookOfficeBy !== "appointed") {
      throw new CommandRefused(this.name, "Choose whether the director was elected or appointed.");
    }
    if (!isCalendarDate(input.tookOfficeOn)) {
      throw new CommandRefused(this.name, `Enter the date the director was ${input.tookOfficeBy}.`);
    }
    const { today } = await associationCalendar(tx, associationId, now);
    if (input.tookOfficeOn > today) {
      throw new CommandRefused(this.name, `The date the director was ${input.tookOfficeBy} can't be after today.`);
    }
    const serving = await tx
      .selectFrom("directorEntry")
      .leftJoin("directorDeparture", "directorDeparture.directorEntryId", "directorEntry.id")
      .select("directorEntry.id")
      .where("directorEntry.directorName", "=", directorName)
      .where("directorDeparture.directorEntryId", "is", null)
      .executeTakeFirst();
    if (serving) throw new CommandRefused(this.name, `${directorName} already has an entry.`);

    const directorEntryId = randomUUID();
    await tx
      .insertInto("directorEntry")
      .values({
        id: directorEntryId,
        associationId,
        directorName,
        tookOfficeOn: input.tookOfficeOn,
        tookOfficeBy: input.tookOfficeBy,
        createdAt: now,
        createdById: actor.id,
        createdByName: actor.name,
      })
      .execute();
    return {
      output: { directorEntryId, certificateDueOn: certificateDueOn(input.tookOfficeOn) },
      audit: { directorEntryId, directorName, tookOfficeOn: input.tookOfficeOn, tookOfficeBy: input.tookOfficeBy },
    };
  },
});

export const addDirectorCertificate = defineCommand<
  { associationId: string; directorEntryId: string; certificateKind: CertificateKind } & VersionInput,
  { documentId: string; documentVersionId: string; accessibility: PdfAccessibility }
>({
  name: "association_document.add_certificate",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, associationId } = context;
    const entry = await servingEntry(this.name, tx, input.directorEntryId);
    if (!CERTIFICATE_KINDS.some((kind) => kind.kind === input.certificateKind)) {
      throw new CommandRefused(this.name, "Choose the kind of certificate.");
    }
    const fields = await versionFields(this.name, context, "director_certifications", input);
    const { today } = await associationCalendar(tx, associationId, now);
    if (fields.documentDate > today) throw new CommandRefused(this.name, "The certificate's completion date can't be after today.");
    const kept = await keepVersionFiles(this.name, context, input);

    const documentId = randomUUID();
    await tx
      .insertInto("associationDocument")
      .values({
        id: documentId,
        associationId,
        section: "director_certifications",
        directorEntryId: input.directorEntryId,
        certificateKind: input.certificateKind,
        createdAt: now,
      })
      .execute();
    const documentVersionId = await insertVersion(context, documentId, 1, fields, kept);

    return {
      output: { documentId, documentVersionId, accessibility: kept.accessibility },
      audit: {
        documentId,
        documentVersionId,
        section: "director_certifications",
        directorEntryId: input.directorEntryId,
        directorName: entry.directorName,
        certificateKind: input.certificateKind,
        ...versionAudit(fields, kept),
      },
    };
  },
});

export const recordDirectorLeft = defineCommand<
  { associationId: string; directorEntryId: string; /** YYYY-MM-DD: the last day they served. */ leftOn: string },
  { leftOn: string }
>({
  name: "director_entry.left",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    const entry = await servingEntry(this.name, tx, input.directorEntryId);
    if (!isCalendarDate(input.leftOn)) throw new CommandRefused(this.name, "Enter the last day the director served.");
    const { today } = await associationCalendar(tx, associationId, now);
    if (input.leftOn > today) throw new CommandRefused(this.name, "The last day the director served can't be after today.");
    if (input.leftOn < entry.tookOfficeOn) {
      throw new CommandRefused(
        this.name,
        `The last day the director served can't be before they took office, ${formatCalendarDate(entry.tookOfficeOn)}.`,
      );
    }
    await tx
      .insertInto("directorDeparture")
      .values({
        directorEntryId: input.directorEntryId,
        associationId,
        leftOn: input.leftOn,
        recordedAt: now,
        recordedById: actor.id,
        recordedByName: actor.name,
      })
      .execute();
    return {
      output: { leftOn: input.leftOn },
      audit: { directorEntryId: input.directorEntryId, directorName: entry.directorName, leftOn: input.leftOn },
    };
  },
});

/** A director's entry, refused if there is none or the director no longer serves. */
async function servingEntry(command: string, tx: Tx, directorEntryId: string) {
  const entry = /^[0-9a-f-]{36}$/.test(directorEntryId)
    ? await tx
        .selectFrom("directorEntry")
        .leftJoin("directorDeparture", "directorDeparture.directorEntryId", "directorEntry.id")
        .select(["directorEntry.directorName", "directorEntry.tookOfficeOn", "directorDeparture.leftOn"])
        .where("directorEntry.id", "=", directorEntryId)
        .executeTakeFirst()
    : undefined;
  if (!entry) throw new CommandRefused(command, "There is no such director's entry.");
  if (entry.leftOn) throw new CommandRefused(command, `${entry.directorName} is no longer serving.`);
  return entry;
}

export const tickCopyOrNotice = defineCommand<
  { associationId: string; documentId: string; /** YYYY-MM-DD: when the copies or notice went to members. */ doneOn: string },
  { doneOn: string }
>({
  name: "copy_or_notice.done",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    const document = /^[0-9a-f-]{36}$/.test(input.documentId)
      ? await tx
          .selectFrom("associationDocument")
          .innerJoin("associationDocumentVersion", "associationDocumentVersion.documentId", "associationDocument.id")
          .leftJoin("copyOrNoticeDone", "copyOrNoticeDone.documentId", "associationDocument.id")
          .select([
            "associationDocument.section",
            "associationDocument.amendsDocumentId",
            "associationDocument.proposed",
            "associationDocumentVersion.title",
            "copyOrNoticeDone.doneOn",
          ])
          .where("associationDocument.id", "=", input.documentId)
          .orderBy("associationDocumentVersion.version", "desc")
          .limit(1)
          .executeTakeFirst()
      : undefined;
    if (!document) throw new CommandRefused(this.name, "There is no such document.");
    const hasDuty =
      document.amendsDocumentId !== null ||
      (document.section === "budgets" && !document.proposed) ||
      document.section === "financial_reports";
    if (!hasDuty) {
      throw new CommandRefused(this.name, "Only an amendment, an adopted budget or a financial report has a copy-or-notice duty.");
    }
    if (document.doneOn) {
      throw new CommandRefused(this.name, `“${document.title}” is already ticked done on ${formatCalendarDate(document.doneOn)}.`);
    }
    if (!isCalendarDate(input.doneOn)) throw new CommandRefused(this.name, "Enter the date the copies or notice went to members.");
    const { today } = await associationCalendar(tx, associationId, now);
    if (input.doneOn > today) throw new CommandRefused(this.name, "The date the copies or notice went to members can't be after today.");

    await tx
      .insertInto("copyOrNoticeDone")
      .values({
        documentId: input.documentId,
        associationId,
        doneOn: input.doneOn,
        recordedAt: now,
        recordedById: actor.id,
        recordedByName: actor.name,
      })
      .execute();
    return {
      output: { doneOn: input.doneOn },
      audit: { documentId: input.documentId, title: document.title, section: document.section, doneOn: input.doneOn },
    };
  },
});

/** The most a saved draft of the retention rules may hold, in characters, as the database allows. */
const MAX_DRAFT_LENGTH = 50_000;

export const saveRetentionRulesDraft = defineCommand<{ associationId: string; body: string }, { draftId: string }>({
  name: "retention_rules.save_draft",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    const body = input.body.replace(/\r\n/g, "\n").trim();
    if (rulesParagraphs(body).length === 0) throw new CommandRefused(this.name, "Write the retention rules before saving the draft.");
    if (body.length > MAX_DRAFT_LENGTH) {
      throw new CommandRefused(this.name, `The draft is too long: at most ${MAX_DRAFT_LENGTH.toLocaleString("en-US")} characters.`);
    }
    const latest = await latestRetentionRulesDraft(tx);
    if (latest?.body === body) throw new CommandRefused(this.name, "The draft hasn't changed since it was last saved.");

    const draftId = randomUUID();
    await tx
      .insertInto("retentionRulesDraft")
      .values({ id: draftId, associationId, body, savedAt: now, savedById: actor.id, savedByName: actor.name })
      .execute();
    return { output: { draftId }, audit: { draftId, paragraphs: rulesParagraphs(body).length, characters: body.length } };
  },
});

export const adoptRetentionRulesDraft = defineCommand<
  {
    associationId: string;
    /** The saved draft the Board adopted: the latest one. */
    draftId: string;
    /** YYYY-MM-DD: the day the Board adopted it. */
    adoptedOn: string;
    /** The typed director confirming the Board adopted it (D-010). */
    adoptionDirector: string;
  },
  { documentId: string; documentVersionId: string; version: number }
>({
  name: "retention_rules.adopt_draft",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, associationId, keepMade } = context;
    const draft = await latestRetentionRulesDraft(tx);
    if (!draft) throw new CommandRefused(this.name, "Save the draft before recording the Board's adoption of it.");
    if (draft.id !== input.draftId) {
      throw new CommandRefused(this.name, "The draft was saved again since you opened it. Check the latest draft, then record its adoption.");
    }
    const adoptionDirector = await adoptionFields(this.name, context, "retention_rules", {
      documentDate: input.adoptedOn,
      adoptionDirector: input.adoptionDirector,
    });
    const { legalName } = await tx
      .selectFrom("association")
      .select("legalName")
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();

    // The posted copy, made from the draft as the Board adopted it, with the day it did.
    const bytes = writePdf({
      title: RETENTION_RULES_TITLE,
      paragraphs: [...rulesParagraphs(draft.body), adoptionLine(legalName, input.adoptedOn)],
      producer: "Mercurius HOA",
    });
    const postedFile = await keepMade({ bytes, type: "pdf", fileName: `Records retention rules ${input.adoptedOn}.pdf` });
    const kept: KeptFiles = { postedFile, originalFile: null, accessibility: checkPdfAccessibility(bytes) };
    const fields: VersionFields = {
      title: RETENTION_RULES_TITLE,
      documentDate: input.adoptedOn,
      expiresOn: null,
      adoptionDirector,
      retentionRulesDraftId: draft.id,
    };

    // The section's one document: new rules are a new version of it.
    const existing = await retentionRulesDocument(tx);
    const documentId = existing?.id ?? randomUUID();
    const version = (existing?.version ?? 0) + 1;
    if (!existing) {
      await tx
        .insertInto("associationDocument")
        .values({ id: documentId, associationId, section: "retention_rules", createdAt: now })
        .execute();
    }
    const documentVersionId = await insertVersion(context, documentId, version, fields, kept);

    return {
      output: { documentId, documentVersionId, version },
      audit: {
        documentId,
        documentVersionId,
        version,
        section: "retention_rules",
        replacedTitle: existing?.title,
        ...versionAudit(fields, kept),
      },
    };
  },
});

/** The latest saved draft of the retention rules, or undefined. */
async function latestRetentionRulesDraft(tx: Tx) {
  return tx
    .selectFrom("retentionRulesDraft")
    .select(["id", "body"])
    .orderBy("sequence", "desc")
    .limit(1)
    .executeTakeFirst();
}

/**
 * A version's checked fields: its title, its own date and, for an insurance
 * policy, its expiry; for the retention rules, the director confirming the
 * Board's adoption and the draft the app made it from, if it did.
 */
interface VersionFields {
  title: string;
  documentDate: string;
  expiresOn: string | null;
  adoptionDirector: string | null;
  retentionRulesDraftId: string | null;
}

async function versionFields(
  command: string,
  context: CommandContext,
  section: UploadSection,
  input: SectionVersionInput,
): Promise<VersionFields> {
  const title = requiredText(command, "The document's title", input.title);
  const adoptionDirector = await adoptionFields(command, context, section, input);
  if (!isCalendarDate(input.documentDate)) {
    throw new CommandRefused(command, "Enter the document's date: when it took effect, was adopted or was recorded.");
  }
  const expiresOn = input.expiresOn?.trim() || null;
  if (!hasExpiry(section)) {
    if (expiresOn) throw new CommandRefused(command, "Only an insurance policy has an expiry date.");
  } else if (!expiresOn || !isCalendarDate(expiresOn)) {
    throw new CommandRefused(command, "Enter the date the policy expires: the last day it covers.");
  } else if (expiresOn < input.documentDate) {
    throw new CommandRefused(command, "The policy can't expire before its document date.");
  }
  if (!input.postedCopy.uploadId) throw new CommandRefused(command, "Choose the posted copy: a PDF.");
  return { title, documentDate: input.documentDate, expiresOn, adoptionDirector, retentionRulesDraftId: null };
}

/**
 * The retention rules' adoption (D-090): the day the Board adopted them, as the
 * document date, and the typed director confirming it. Nothing else records one.
 */
async function adoptionFields(
  command: string,
  { tx, now, associationId }: Pick<CommandContext, "tx" | "now" | "associationId">,
  section: UploadSection,
  input: { documentDate: string; adoptionDirector?: string | null },
): Promise<string | null> {
  if (section !== "retention_rules") {
    if (input.adoptionDirector?.trim()) throw new CommandRefused(command, "Only the retention rules record the Board's adoption.");
    return null;
  }
  if (!isCalendarDate(input.documentDate)) throw new CommandRefused(command, "Enter the date the Board adopted the retention rules.");
  const { today } = await associationCalendar(tx, associationId, now);
  if (input.documentDate > today) throw new CommandRefused(command, "The date the Board adopted the retention rules can't be after today.");
  return requiredText(command, "The director confirming the Board adopted them", input.adoptionDirector ?? "");
}

/** The retention rules document, if there is one: its id, and its latest version and title. */
async function retentionRulesDocument(tx: Tx) {
  return tx
    .selectFrom("associationDocument")
    .innerJoin("associationDocumentVersion", "associationDocumentVersion.documentId", "associationDocument.id")
    .select(["associationDocument.id", "associationDocumentVersion.version", "associationDocumentVersion.title"])
    .where("associationDocument.section", "=", "retention_rules")
    .orderBy("associationDocumentVersion.version", "desc")
    .limit(1)
    .executeTakeFirst();
}

interface KeptFiles {
  postedFile: StoredFile;
  originalFile: StoredFile | null;
  accessibility: PdfAccessibility;
}

/** Keeps the posted copy, checked for a text layer and tags (D-159), and the original if there is one. */
async function keepVersionFiles(command: string, context: CommandContext, input: VersionInput): Promise<KeptFiles> {
  let accessibility: PdfAccessibility = { hasTextLayer: false, tagged: false };
  const postedFile = await keepFile(command, context, "The posted copy", input.postedCopy, {
    types: ["pdf"],
    inspect: (bytes) => (accessibility = checkPdfAccessibility(bytes)),
  });
  const originalFile = input.original?.uploadId
    ? await keepFile(command, context, "The original", input.original, { types: ANY_FILE_TYPES })
    : null;
  return { postedFile, originalFile, accessibility };
}

async function insertVersion(
  { tx, now, actor, associationId }: CommandContext,
  documentId: string,
  version: number,
  fields: VersionFields,
  { postedFile, originalFile, accessibility }: KeptFiles,
): Promise<string> {
  const id = randomUUID();
  await tx
    .insertInto("associationDocumentVersion")
    .values({
      id,
      associationId,
      documentId,
      version,
      title: fields.title,
      documentDate: fields.documentDate,
      expiresOn: fields.expiresOn,
      adoptionDirector: fields.adoptionDirector,
      retentionRulesDraftId: fields.retentionRulesDraftId,
      postedFileId: postedFile.id,
      originalFileId: originalFile?.id ?? null,
      postedHasTextLayer: accessibility.hasTextLayer,
      postedIsTagged: accessibility.tagged,
      addedAt: now,
      addedById: actor.id,
      addedByName: actor.name,
    })
    .execute();
  return id;
}

function versionAudit(fields: VersionFields, { postedFile, originalFile, accessibility }: KeptFiles) {
  return {
    title: fields.title,
    documentDate: fields.documentDate,
    expiresOn: fields.expiresOn ?? undefined,
    adoptionDirector: fields.adoptionDirector ?? undefined,
    retentionRulesDraftId: fields.retentionRulesDraftId ?? undefined,
    postedCopy: fileAudit(postedFile),
    original: originalFile ? fileAudit(originalFile) : undefined,
    postedHasTextLayer: accessibility.hasTextLayer,
    postedIsTagged: accessibility.tagged,
  };
}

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
