import { randomUUID } from "node:crypto";

import {
  certificateKindsFor,
  hasExpiry,
  hasFiscalYear,
  isDirectorCertifications,
  isNoneAnswer,
  isUploadSection,
  noneAnswersFor,
  noneAnswerLabel,
  pastItsYearRefusal,
  previousWebsiteBidListTitle,
  redactionChecklistFor,
  redactionChecklistLaw,
  refileSectionsFor,
  sectionInfo,
  shownForAYearFrom,
  takesAmendments,
  type CertificateKind,
  type NoneAnswer,
  type UploadSection,
} from "@/lib/association-documents";
import { formatCalendarDate } from "@/lib/format";
import { fiscalYearOfDate } from "@/server/associations/fiscal-year";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { siteStatus } from "@/server/associations/site-status";
import { localDate } from "@/server/clock/calendar";
import { CommandRefused, defineCommand, type AuditDetail, type CommandContext } from "@/server/commands/command";
import { isCalendarDate, optionalLink, optionalText, requiredText, wholeNumber } from "@/server/commands/fields";
import type { Tx } from "@/server/db/database";
import { ANY_FILE_TYPES, CONTENT_TYPES, detectFileType, MAX_FILE_BYTES } from "@/server/files/file-types";
import { FileRefused, type StoredFile } from "@/server/files/file-store";
import { checkPdfAccessibility, type PdfAccessibility } from "@/server/files/pdf-accessibility";
import { writePdf } from "@/server/files/pdf-writer";
import { isNeverPublished, neverPublishedRefusal, type NeverPublishedRecord } from "@/server/owner-area/never-published";
import { isShown } from "@/server/owner-area/visibility";
import { adoptionLine, RETENTION_RULES_TITLE, rulesParagraphs } from "@/server/retention/draft";
import { flaggedContractsShown } from "@/server/contracts/queries";
import { copyOrNoticeDuty, hasCopyOrNoticeDuty, needsDeliveryAffidavit, type CopyOrNoticeKind } from "./copy-or-notice";
import { associationCalendar, correctedTo718On, postedDocumentCounts, postedDocuments } from "./queries";
import { certificateDueOn } from "./director-certification";

/**
 * Association documents (D-085, D-087, D-088, D-092, D-094, D-100, D-159).
 *
 * - The Manager uploads a document into exactly one section, with its title and
 *   its own date (effective, adopted or recorded). It carries a posted copy, a
 *   PDF, and, when that copy was redacted, the original, which may be any file
 *   type and stays in the Workspace. The app never redacts.
 * - The posted copy is checked for a text layer and tags. A failure is kept as a
 *   warning on the document; it never blocks a Publish and owners never see it.
 * - Every Owner Area Publish needs the redaction confirmation: each item on the
 *   chapter's checklist is absent from the posted copy or redacted ((5)(g),
 *   § 720.303(4)(b)4; or (c)5 for a condominium, § 718.111(12)(g)3., D-268). It
 *   is recorded with the publisher, the time and the typed authorising director
 *   (D-010), none of which owners see. Nothing is Published while the site isn't
 *   live (D-075).
 * - A document goes only into a section of its Association's catalog (D-266).
 * - The records D-092 and D-144 name are refused by name, with no override.
 * - For the rules, j and k, the Manager may confirm "None as of <today>" while
 *   nothing is posted there. A condominium's Manager answers "None exists" or
 *   "Not applicable", with a reason, for k, l, o, p and q (D-266).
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
 * - Upload several (D-141): files go into the Unsorted tray, Workspace only,
 *   before or after launch. The Manager sorts each into one section as a new
 *   document, under the same rules as an upload there; the app never suggests a
 *   section. An unsorted file is never Published.
 * - Batch Publish (D-142): one (5)(g) confirmation covers every document left
 *   ticked; each is recorded and audited on its own.
 * - A list of bids from the previous website (D-145): uploaded into section e
 *   with the date bidding closed, which sets its title, "Bids received (from
 *   the previous website), bidding closed <date>", and its document date. It
 *   leaves the Owner Area 12 months after that date, so one that has already
 *   left is refused. It is not a Bid List; nothing else goes into section e.
 */

/** A condominium's Meeting recordings (item f): posted as a link, or a file of any type (D-265). */
function isRecordingSection(section: UploadSection): boolean {
  return section === "recordings";
}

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
  /** What owners will download: a PDF, or for a meeting recording any file (D-265). */
  postedCopy?: DocumentUpload | null;
  /** A meeting recording only: a link to it, in place of a posted copy (D-265, L-37). */
  postedLink?: string | null;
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

/**
 * Where a new document goes (D-141): its one section, and what it is there. A
 * document in a section, with its fiscal year for a budget or financial report
 * (D-098); an amendment, filed under its base document in a–c (D-087); or a
 * certificate, filed under a director's entry (D-093).
 */
export type Placement =
  | {
      kind: "document";
      section: UploadSection;
      /** Budgets and financial reports only, and required for them: the fiscal year it is for (D-098). */
      fiscalYear?: number | null;
      /** Budgets only: a proposed budget, not yet adopted. */
      proposed?: boolean;
    }
  | { kind: "amendment"; baseDocumentId: string }
  | { kind: "certificate"; directorEntryId: string; certificateKind: CertificateKind }
  /** A list of bids from the previous website, in section e (D-145): the date bidding closed, YYYY-MM-DD. */
  | { kind: "previous_website_bid_list"; biddingClosedOn: string };

/** A placement, checked: the section, the new document's own columns, and what the audit entry records of it. */
interface Placed {
  section: UploadSection;
  columns: {
    amendsDocumentId?: string;
    fiscalYear?: number | null;
    proposed?: boolean;
    directorEntryId?: string;
    certificateKind?: CertificateKind;
    biddingClosedOn?: string;
    /** A meeting recording's Notice (D-265). */
    noticeId?: string;
  };
  audit: AuditDetail;
}

/** Checks where a new document goes, before its fields and files, refusing anything its section doesn't allow. */
async function place(command: string, context: CommandContext, placement: Placement): Promise<Placed> {
  const { tx } = context;
  switch (placement.kind) {
    case "document": {
      const { section } = placement;
      const { chapter } = await associationCalendar(tx, context.associationId, context.now);
      if (!isUploadSection(section, chapter)) throw new CommandRefused(command, "Choose the section the document belongs in.");
      if (isDirectorCertifications(section)) {
        throw new CommandRefused(command, "Add a director certificate from the director's entry under Director certifications.");
      }
      const fiscal = await fiscalYearFields(command, context, section, placement);
      if (section === "retention_rules" && (await retentionRulesDocument(tx))) {
        throw new CommandRefused(command, "The retention rules are already uploaded. To post new rules, open them and use Replace.");
      }
      return {
        section,
        columns: fiscal,
        audit: { section, fiscalYear: fiscal.fiscalYear ?? undefined, proposed: fiscal.proposed || undefined },
      };
    }
    case "amendment": {
      if (!placement.baseDocumentId) throw new CommandRefused(command, "Choose the base document the amendment is filed under.");
      const base = isId(placement.baseDocumentId)
        ? await tx
            .selectFrom("associationDocument")
            .innerJoin("associationDocumentVersion", "associationDocumentVersion.documentId", "associationDocument.id")
            .select(["associationDocument.section", "associationDocument.amendsDocumentId", "associationDocumentVersion.title"])
            .where("associationDocument.id", "=", placement.baseDocumentId)
            .orderBy("associationDocumentVersion.version", "desc")
            .limit(1)
            .executeTakeFirst()
        : undefined;
      if (!base) throw new CommandRefused(command, "There is no such document.");
      if (!takesAmendments(base.section)) {
        throw new CommandRefused(command, "Only the articles, bylaws and declaration take amendments.");
      }
      if (base.amendsDocumentId !== null) {
        throw new CommandRefused(command, "Add an amendment to its base document, not to another amendment.");
      }
      return {
        section: base.section,
        columns: { amendsDocumentId: placement.baseDocumentId },
        audit: { section: base.section, baseDocumentId: placement.baseDocumentId, baseTitle: base.title },
      };
    }
    case "certificate": {
      if (!placement.directorEntryId) throw new CommandRefused(command, "Choose the director the certificate is for.");
      const entry = await servingEntry(command, tx, placement.directorEntryId);
      const { chapter } = await associationCalendar(tx, context.associationId, context.now);
      if (!certificateKindsFor(chapter).some((kind) => kind.kind === placement.certificateKind)) {
        throw new CommandRefused(
          command,
          placement.certificateKind === "written_certification"
            ? "Only a condominium director files a written certification (§ 718.112(2)(d)5.b.)."
            : "Choose the kind of certificate.",
        );
      }
      return {
        section: "director_certifications",
        columns: { directorEntryId: placement.directorEntryId, certificateKind: placement.certificateKind },
        audit: {
          section: "director_certifications",
          directorEntryId: placement.directorEntryId,
          directorName: entry.directorName,
          certificateKind: placement.certificateKind,
        },
      };
    }
    case "previous_website_bid_list": {
      const biddingClosedOn = placement.biddingClosedOn?.trim() ?? "";
      if (!isCalendarDate(biddingClosedOn)) throw new CommandRefused(command, "Enter the date bidding closed.");
      const { today, chapter } = await associationCalendar(tx, context.associationId, context.now);
      if (biddingClosedOn > today) throw new CommandRefused(command, "The date bidding closed can't be after today.");
      if (!isShown({ kind: "bid_list", closedOn: biddingClosedOn }, today)) {
        throw new CommandRefused(
          command,
          `Bidding closed more than 12 months ago, so the list would already have left the Owner Area (${sectionInfo("contracts_and_bids", chapter).citation}).`,
        );
      }
      return {
        section: "contracts_and_bids",
        columns: { biddingClosedOn },
        audit: { section: "contracts_and_bids", biddingClosedOn },
      };
    }
  }
}

/** A new document's version fields, checked against its section, and its placement's own rule on dates. */
async function placedVersionFields(
  command: string,
  context: CommandContext,
  placed: Placed,
  input: SectionVersionInput,
): Promise<VersionFields> {
  const fields = await versionFields(command, context, placed.section, input, placed.columns.biddingClosedOn);
  if (placed.columns.directorEntryId) {
    const { today } = await associationCalendar(context.tx, context.associationId, context.now);
    if (fields.documentDate > today) throw new CommandRefused(command, "The certificate's completion date can't be after today.");
  }
  return fields;
}

/** Records a new document where it was placed, with its first version. */
async function insertDocument(
  context: CommandContext,
  placed: Placed,
  fields: VersionFields,
  kept: KeptFiles,
  unsortedFileId: string | null = null,
): Promise<{ documentId: string; documentVersionId: string }> {
  const { tx, now, associationId } = context;
  const documentId = randomUUID();
  await tx
    .insertInto("associationDocument")
    .values({ id: documentId, associationId, section: placed.section, createdAt: now, ...placed.columns })
    .execute();
  const documentVersionId = await insertVersion(context, documentId, 1, fields, kept, unsortedFileId);
  return { documentId, documentVersionId };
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
  { documentId: string; documentVersionId: string; accessibility: PdfAccessibility | null }
>({
  name: "association_document.add",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const placed = await place(this.name, context, {
      kind: "document",
      section: input.section,
      fiscalYear: input.fiscalYear,
      proposed: input.proposed,
    });
    const fields = await placedVersionFields(this.name, context, placed, input);
    const kept = await keepVersionFiles(this.name, context, input, isRecordingSection(placed.section));
    const { documentId, documentVersionId } = await insertDocument(context, placed, fields, kept);
    return {
      output: { documentId, documentVersionId, accessibility: kept.accessibility },
      audit: { documentId, documentVersionId, ...placed.audit, ...versionAudit(fields, kept) },
    };
  },
});

/**
 * Uploads a list of bids received within the past year from the previous website
 * into section e (D-145; § 720.303(4)(b)1.e), with the date bidding closed. The
 * app titles it "Bids received (from the previous website), bidding closed
 * <date>" and dates it then. It is Published like any document and leaves the
 * Owner Area 12 months after that date. No Bid Request, Candidate or Bid is
 * re-created.
 */
export const addPreviousWebsiteBidList = defineCommand<
  {
    associationId: string;
    /** YYYY-MM-DD, on the Association's calendar. */
    biddingClosedOn: string;
    postedCopy: DocumentUpload;
    original?: DocumentUpload | null;
  },
  { documentId: string; documentVersionId: string; accessibility: PdfAccessibility | null }
>({
  name: "association_document.add_previous_website_bid_list",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const placed = await place(this.name, context, { kind: "previous_website_bid_list", biddingClosedOn: input.biddingClosedOn });
    const version = { ...input, title: "", documentDate: "" };
    const fields = await placedVersionFields(this.name, context, placed, version);
    const kept = await keepVersionFiles(this.name, context, version);
    const { documentId, documentVersionId } = await insertDocument(context, placed, fields, kept);
    return {
      output: { documentId, documentVersionId, accessibility: kept.accessibility },
      audit: { documentId, documentVersionId, ...placed.audit, ...versionAudit(fields, kept) },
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
  { documentId: string; documentVersionId: string; accessibility: PdfAccessibility | null }
>({
  name: "association_document.add_amendment",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const placed = await place(this.name, context, { kind: "amendment", baseDocumentId: input.baseDocumentId });
    const fields = await placedVersionFields(this.name, context, placed, input);
    const kept = await keepVersionFiles(this.name, context, input);
    const { documentId, documentVersionId } = await insertDocument(context, placed, fields, kept);
    return {
      output: { documentId, documentVersionId, accessibility: kept.accessibility },
      audit: { documentId, documentVersionId, ...placed.audit, ...versionAudit(fields, kept) },
    };
  },
});

export const replaceAssociationDocument = defineCommand<
  { associationId: string; documentId: string } & SectionVersionInput,
  { documentVersionId: string; version: number; accessibility: PdfAccessibility | null }
>({
  name: "association_document.replace",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx } = context;
    const latest = await tx
      .selectFrom("associationDocument")
      .innerJoin("associationDocumentVersion", "associationDocumentVersion.documentId", "associationDocument.id")
      .select([
        "associationDocument.section",
        "associationDocument.biddingClosedOn",
        "associationDocument.noticeId",
        "associationDocumentVersion.version",
        "associationDocumentVersion.title",
      ])
      .where("associationDocument.id", "=", input.documentId)
      .orderBy("associationDocumentVersion.version", "desc")
      .limit(1)
      .executeTakeFirst();
    if (!latest) throw new CommandRefused(this.name, "There is no such document.");
    // A recording Published from its Notice stays one wherever it is filed (D-265).
    const recording = isRecordingSection(latest.section) || latest.noticeId !== null;
    const fields = await versionFields(this.name, context, latest.section, input, latest.biddingClosedOn, recording);
    const kept = await keepVersionFiles(this.name, context, input, recording);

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

/**
 * What can be asked to be Published to the Owner Area. Only Association
 * documents can be. An unsorted file never can (D-141): it isn't a document
 * until it is sorted into a section.
 */
export type OwnerAreaRecord =
  | { type: "association_document"; documentId: string }
  | { type: "unsorted_file"; id: string }
  | { type: NeverPublishedRecord; id: string };

/** Why an unsorted file is refused a Publish. */
function unsortedRefusal(fileName: string | null): string {
  return `${fileName ? `“${fileName}”` : "An unsorted file"} can never be published while it is unsorted. Sort it into a section first, then publish the document.`;
}

/**
 * What a Publish needs whatever it covers, an Association document, a
 * Contract's document or a meeting document: a live site, every item of the
 * chapter's redaction checklist confirmed (D-088, D-268) and the authorising
 * director. Returns the checklist as confirmed, to record with the Publish.
 */
export async function publishConditions(
  command: string,
  tx: Tx,
  associationId: string,
  input: { authorisingDirector: string; redactionConfirmed: readonly string[] },
): Promise<{ authorisingDirector: string; redactionConfirmed: string[] }> {
  const status = await siteStatus(tx, associationId);
  if (status === "not_launched") {
    throw new CommandRefused(command, "The Public Site hasn't launched yet, so nothing can be published.");
  }
  if (status === "offline") throw new CommandRefused(command, "The Public Site is offline, so nothing can be published.");

  const { governingChapter } = await tx
    .selectFrom("association")
    .select("governingChapter")
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  const chapter = governingChapter as GoverningChapter;
  const checklist = redactionChecklistFor(chapter);
  const confirmed = new Set(input.redactionConfirmed);
  if (!checklist.every((item) => confirmed.has(item))) {
    throw new CommandRefused(
      command,
      `Confirm every item on the ${redactionChecklistLaw(chapter).name.replace(/^The /, "")}: the posted copy contains none of them, or they are redacted.`,
    );
  }
  return {
    authorisingDirector: requiredText(command, "The authorising director", input.authorisingDirector),
    redactionConfirmed: [...checklist],
  };
}

/** A document's latest version, refused unless it can be Published now. An unsorted file never can be (D-141). */
async function publishableVersion(
  command: string,
  tx: Tx,
  documentId: string,
  { today, chapter }: { today: string; chapter: GoverningChapter },
) {
  const versions = isId(documentId)
    ? await tx
        .selectFrom("associationDocumentVersion")
        .innerJoin("associationDocument", "associationDocument.id", "associationDocumentVersion.documentId")
        .leftJoin(
          "associationDocumentPublication",
          "associationDocumentPublication.documentVersionId",
          "associationDocumentVersion.id",
        )
        .leftJoin("associationDocumentRemoval", "associationDocumentRemoval.documentVersionId", "associationDocumentVersion.id")
        .leftJoin("directorEntry", "directorEntry.id", "associationDocument.directorEntryId")
        .leftJoin("directorDeparture", "directorDeparture.directorEntryId", "associationDocument.directorEntryId")
        .select([
          "associationDocumentVersion.id",
          "associationDocumentVersion.version",
          "associationDocumentVersion.title",
          "associationDocument.section",
          "associationDocument.biddingClosedOn",
          "associationDocumentVersion.documentDate",
          "associationDocumentPublication.publishedAt",
          "associationDocumentRemoval.removedAt",
          "directorEntry.directorName",
          "directorDeparture.leftOn as directorLeftOn",
        ])
        .where("associationDocumentVersion.documentId", "=", documentId)
        .orderBy("associationDocumentVersion.version", "desc")
        .execute()
    : [];
  const [latest] = versions;
  if (!latest) {
    const unsorted = await unsortedFile(tx, documentId);
    if (unsorted && !unsorted.sorted) throw new CommandRefused(command, unsortedRefusal(unsorted.file.fileName ?? null));
    throw new CommandRefused(command, "There is no such document.");
  }
  if (latest.directorLeftOn) {
    throw new CommandRefused(command, `${latest.directorName} is no longer serving, so their certificates aren't posted.`);
  }
  if (latest.removedAt) {
    throw new CommandRefused(
      command,
      `This version of “${latest.title}” was removed from the Owner Area. To post the document again, replace it with a new version and publish that.`,
    );
  }
  if (latest.publishedAt) throw new CommandRefused(command, `“${latest.title}” is already published to the Owner Area.`);
  if (latest.biddingClosedOn && !isShown({ kind: "bid_list", closedOn: latest.biddingClosedOn }, today)) {
    throw new CommandRefused(
      command,
      `“${latest.title}” is more than 12 months after bidding closed, so it is no longer posted (${sectionInfo("contracts_and_bids", chapter).citation}).`,
    );
  }
  const yearFrom = latest.biddingClosedOn ? null : shownForAYearFrom(latest);
  if (yearFrom && !isShown({ kind: "bid_list", closedOn: yearFrom }, today)) {
    throw new CommandRefused(command, pastItsYearRefusal(latest));
  }
  return latest;
}

/** Records a document's latest version as Published, with the redaction confirmation, in a batch or on its own. */
async function insertPublication(
  { tx, now, actor, associationId }: CommandContext,
  documentId: string,
  latest: { id: string; version: number; section: UploadSection; title: string },
  { authorisingDirector, redactionConfirmed }: { authorisingDirector: string; redactionConfirmed: string[] },
  batch: { batchId: string; batchSize: number } | null,
): Promise<AuditDetail> {
  await tx
    .insertInto("associationDocumentPublication")
    .values({
      documentVersionId: latest.id,
      associationId,
      documentId,
      publishedAt: now,
      publisherId: actor.id,
      publisherName: actor.name,
      authorisingDirector,
      redactionConfirmed,
      batchId: batch?.batchId ?? null,
    })
    .execute();
  return {
    documentId,
    documentVersionId: latest.id,
    version: latest.version,
    section: latest.section,
    title: latest.title,
    authorisingDirector,
    redactionConfirmed,
    batchId: batch?.batchId,
    batchSize: batch?.batchSize,
  };
}

/**
 * Files a condominium's signed affidavit under Affidavits (§ 718.111(12)(g)2.r),
 * and Publishes it at once when given the Publish conditions: a notice affidavit
 * (D-264, D-275), or a financial report's delivery affidavit (D-283), the second
 * half of the command that kept the file and checked the conditions. Without
 * them, before launch, it is saved unpublished, and S12 asks for it. The posted
 * copy is the affidavit as signed, dated the day it was signed.
 */
export async function fileAffidavit(
  context: CommandContext,
  affidavit: { title: string; signedOn: string; file: StoredFile; accessibility: PdfAccessibility },
  conditions: { authorisingDirector: string; redactionConfirmed: string[] } | null,
): Promise<{ documentId: string; documentVersionId: string; audit: AuditDetail }> {
  const placed: Placed = { section: "affidavits", columns: {}, audit: { section: "affidavits" } };
  const fields: VersionFields = {
    title: affidavit.title,
    documentDate: affidavit.signedOn,
    expiresOn: null,
    adoptionDirector: null,
    retentionRulesDraftId: null,
  };
  const kept: KeptFiles = { postedFile: affidavit.file, postedLink: null, originalFile: null, accessibility: affidavit.accessibility };
  const { documentId, documentVersionId } = await insertDocument(context, placed, fields, kept);
  const audit = conditions
    ? await insertPublication(
        context,
        documentId,
        { id: documentVersionId, version: 1, section: "affidavits", title: affidavit.title },
        conditions,
        null,
      )
    : { documentId, documentVersionId, version: 1, section: "affidavits", title: affidavit.title, published: false };
  return { documentId, documentVersionId, audit };
}

/**
 * Files the recording of a meeting held by video conference, tied to its Notice,
 * and Publishes it at once (D-265): the recording command's second half, after
 * it has checked the meeting and the Publish conditions. A condominium's goes
 * under Meeting recordings (§ 718.111(12)(g)2.f); a Chapter 720 Association's,
 * optional, under Other documents. It is dated the day of the meeting, and posted
 * as a link or as the file uploaded, of any type.
 */
export async function publishMeetingRecording(
  command: string,
  context: CommandContext,
  recording: {
    noticeId: string;
    section: "recordings" | "other_documents";
    title: string;
    meetingDate: string;
    postedCopy: DocumentUpload | null;
    postedLink: string | null;
  },
  conditions: { authorisingDirector: string; redactionConfirmed: string[] },
): Promise<{ documentId: string; documentVersionId: string; audit: AuditDetail }> {
  const { section, noticeId } = recording;
  const placed: Placed = { section, columns: { noticeId }, audit: { section, noticeId } };
  const input: VersionInput = {
    title: recording.title,
    documentDate: recording.meetingDate,
    postedCopy: recording.postedCopy,
    postedLink: recording.postedLink,
  };
  const fields = await versionFields(command, context, section, input, null, true);
  const kept = await keepVersionFiles(command, context, input, true);
  const { documentId, documentVersionId } = await insertDocument(context, placed, fields, kept);
  const published = await insertPublication(
    context,
    documentId,
    { id: documentVersionId, version: 1, section, title: fields.title },
    conditions,
    null,
  );
  return { documentId, documentVersionId, audit: { ...published, ...versionAudit(fields, kept) } };
}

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
  async execute(context, input) {
    const { record } = input;
    if (isNeverPublished(record.type)) throw new CommandRefused(this.name, neverPublishedRefusal(record.type));
    if (record.type === "unsorted_file") {
      const unsorted = "id" in record ? await unsortedFile(context.tx, record.id) : undefined;
      throw new CommandRefused(this.name, unsortedRefusal(unsorted?.file.fileName ?? null));
    }
    if (record.type !== "association_document") throw new CommandRefused(this.name, "Only Association documents can be published here.");

    const calendar = await associationCalendar(context.tx, context.associationId, context.now);
    const latest = await publishableVersion(this.name, context.tx, record.documentId, calendar);
    const conditions = await publishConditions(this.name, context.tx, context.associationId, input);
    const audit = await insertPublication(context, record.documentId, latest, conditions, null);
    return { output: { documentVersionId: latest.id, version: latest.version }, audit };
  },
});

/**
 * A batch Publish (D-142): one (5)(g) confirmation covering every document the
 * Manager left ticked on a screen listing each by title and section. Each is
 * checked as a single Publish would be, and gets its own publication record
 * with the confirmation and its own audit entry. Unticked documents aren't sent,
 * so they stay unpublished. If any ticked one can't be published, none is.
 */
export const publishBatchToOwnerArea = defineCommand<
  {
    associationId: string;
    /** The documents left ticked. */
    documentIds: readonly string[];
    authorisingDirector: string;
    /** The (5)(g) checklist items the Manager ticked, in the words shown. */
    redactionConfirmed: readonly string[];
  },
  { batchId: string; published: { documentId: string; documentVersionId: string; version: number }[] }
>({
  name: "owner_area.publish_batch",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const documentIds = [...new Set(input.documentIds)];
    if (documentIds.length === 0) throw new CommandRefused(this.name, "Tick at least one document to publish.");
    const latest = [];
    const calendar = await associationCalendar(context.tx, context.associationId, context.now);
    for (const documentId of documentIds) {
      latest.push({ documentId, version: await publishableVersion(this.name, context.tx, documentId, calendar) });
    }
    const conditions = await publishConditions(this.name, context.tx, context.associationId, input);

    const batch = { batchId: randomUUID(), batchSize: documentIds.length };
    const audit: AuditDetail[] = [];
    for (const { documentId, version } of latest) {
      audit.push(await insertPublication(context, documentId, version, conditions, batch));
    }
    return {
      output: {
        batchId: batch.batchId,
        published: latest.map(({ documentId, version }) => ({ documentId, documentVersionId: version.id, version: version.version })),
      },
      audit,
    };
  },
});

/** The most files one Upload several takes. */
export const MAX_UNSORTED_FILES = 50;

/**
 * Upload several (D-141): files go into the Unsorted tray, seen only in the
 * Workspace, before or after launch. Any file type is kept, as an original may
 * be (D-100); each takes the normal upload, scanning and audit path (D-123,
 * D-143), with an audit entry of its own. A PDF is checked for a text layer and
 * tags as it arrives (D-159), for when it becomes a posted copy.
 */
export const uploadUnsorted = defineCommand<
  { associationId: string; files: readonly DocumentUpload[] },
  { unsortedFileIds: string[] }
>({
  name: "association_document.upload_unsorted",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, actor, associationId } = context;
    const uploads = input.files.filter((file) => file.uploadId);
    if (uploads.length === 0) throw new CommandRefused(this.name, "Choose the files to upload.");
    if (uploads.length > MAX_UNSORTED_FILES) {
      throw new CommandRefused(this.name, `Upload at most ${MAX_UNSORTED_FILES} files at a time.`);
    }
    const unsortedFileIds: string[] = [];
    const audit: AuditDetail[] = [];
    for (const upload of uploads) {
      let accessibility: PdfAccessibility | null = null;
      const file = await keepFile(this.name, context, upload.fileName ? `“${upload.fileName}”` : "A file", upload, {
        types: ANY_FILE_TYPES,
        inspect: (bytes) => {
          if (detectFileType(bytes) === "pdf") accessibility = checkPdfAccessibility(bytes);
        },
      });
      const checked = accessibility as PdfAccessibility | null;
      const id = randomUUID();
      await tx
        .insertInto("unsortedFile")
        .values({
          id,
          associationId,
          storedFileId: file.id,
          pdfHasTextLayer: checked?.hasTextLayer ?? null,
          pdfIsTagged: checked?.tagged ?? null,
          uploadedAt: now,
          uploadedById: actor.id,
          uploadedByName: actor.name,
        })
        .execute();
      unsortedFileIds.push(id);
      audit.push({
        unsortedFileId: id,
        file: fileAudit(file),
        pdfHasTextLayer: checked?.hasTextLayer,
        pdfIsTagged: checked?.tagged,
        batchSize: uploads.length,
      });
    }
    return { output: { unsortedFileIds }, audit };
  },
});

/**
 * Sorting an unsorted file (D-141): the Manager places it in one section, as a
 * new document, with its title and its own date; the app never suggests where.
 * The same rules apply as to an upload into that section. The file is the
 * posted copy, so it must be a PDF and carries its upload check (D-159), unless
 * the Manager adds a redacted posted copy, which is checked in turn: the file
 * then stays in the Workspace as the original (D-088). Sorting doesn't publish.
 */
export const sortUnsortedFile = defineCommand<
  {
    associationId: string;
    unsortedFileId: string;
    placement: Placement;
    title: string;
    /** The document's own date, YYYY-MM-DD. */
    documentDate: string;
    expiresOn?: string | null;
    adoptionDirector?: string | null;
    /** A redacted copy to post in the file's place: a PDF. The file then becomes the original. */
    postedCopy?: DocumentUpload | null;
  },
  { documentId: string; documentVersionId: string; accessibility: PdfAccessibility | null }
>({
  name: "association_document.sort_unsorted",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const unsorted = await unsortedFile(context.tx, input.unsortedFileId);
    if (!unsorted) throw new CommandRefused(this.name, "There is no such unsorted file.");
    const name = unsorted.file.fileName ? `“${unsorted.file.fileName}”` : "This file";
    if (unsorted.sorted) throw new CommandRefused(this.name, `${name} is already sorted.`);

    const placed = await place(this.name, context, input.placement);
    const redacted = input.postedCopy?.uploadId ? input.postedCopy : null;
    const isPdf = unsorted.file.contentType === CONTENT_TYPES.pdf;
    // A meeting recording is posted as whatever file it is (D-265).
    const recording = isRecordingSection(placed.section);
    if (!redacted && !isPdf && !recording) {
      throw new CommandRefused(this.name, `${name} isn't a PDF. Choose the posted copy: a PDF of it, for owners to download.`);
    }
    const fields = await placedVersionFields(this.name, context, placed, {
      ...input,
      postedCopy: redacted ?? { uploadId: unsorted.file.id },
    });
    const kept: KeptFiles = redacted
      ? {
          ...(await keepVersionFiles(this.name, context, { ...input, postedCopy: redacted }, recording)),
          originalFile: unsorted.file,
        }
      : { postedFile: unsorted.file, postedLink: null, originalFile: null, accessibility: isPdf ? unsorted.accessibility! : null };
    const { documentId, documentVersionId } = await insertDocument(context, placed, fields, kept, unsorted.id);
    return {
      output: { documentId, documentVersionId, accessibility: kept.accessibility },
      audit: { documentId, documentVersionId, unsortedFileId: unsorted.id, ...placed.audit, ...versionAudit(fields, kept) },
    };
  },
});

/** An Unsorted tray file, with its kept file, its upload check if a PDF, and whether it is sorted yet. */
async function unsortedFile(tx: Tx, unsortedFileId: string) {
  if (!isId(unsortedFileId)) return undefined;
  const row = await tx
    .selectFrom("unsortedFile")
    .innerJoin("storedFile", "storedFile.id", "unsortedFile.storedFileId")
    .leftJoin("associationDocumentVersion", "associationDocumentVersion.unsortedFileId", "unsortedFile.id")
    .select([
      "unsortedFile.id",
      "unsortedFile.pdfHasTextLayer",
      "unsortedFile.pdfIsTagged",
      "storedFile.id as fileId",
      "storedFile.associationId",
      "storedFile.contentType",
      "storedFile.sizeBytes",
      "storedFile.sha256",
      "storedFile.storedAt",
      "storedFile.fileName",
      "associationDocumentVersion.id as sortedInto",
    ])
    .where("unsortedFile.id", "=", unsortedFileId)
    .executeTakeFirst();
  if (!row) return undefined;
  const file: StoredFile = {
    id: row.fileId,
    associationId: row.associationId,
    contentType: row.contentType,
    sizeBytes: Number(row.sizeBytes),
    sha256: row.sha256,
    storedAt: row.storedAt,
    fileName: row.fileName,
  };
  const accessibility: PdfAccessibility | null =
    row.pdfHasTextLayer === null ? null : { hasTextLayer: row.pdfHasTextLayer, tagged: row.pdfIsTagged! };
  return { id: row.id, file, accessibility, sorted: row.sortedInto !== null };
}

function isId(value: string): boolean {
  return /^[0-9a-f-]{36}$/.test(value);
}

export const removeFromOwnerArea = defineCommand<
  { associationId: string; documentId: string; reason: string },
  { documentVersionId: string; version: number }
>({
  name: "owner_area.remove",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    const { today } = await associationCalendar(tx, associationId, now);
    const shown = (await postedDocuments(tx, today)).find((document) => document.documentId === input.documentId);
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

/**
 * Re-files a document filed in a section its Association's catalog doesn't
 * have, before staff corrected the governing chapter, into one the catalog has
 * (D-260). Only the section changes: every version, publication and removal
 * stays, so a Published document stays Published and owners see it under its
 * new heading.
 */
export const refileAssociationDocument = defineCommand<
  { associationId: string; documentId: string; section: string },
  { from: UploadSection; to: UploadSection }
>({
  name: "association_document.refile",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, associationId }, input) {
    const { chapter } = await associationCalendar(tx, associationId, now);
    const document = isId(input.documentId)
      ? await tx
          .selectFrom("associationDocument")
          .innerJoin("associationDocumentVersion", "associationDocumentVersion.documentId", "associationDocument.id")
          .select(["associationDocument.section", "associationDocument.noticeId", "associationDocumentVersion.title"])
          .where("associationDocument.id", "=", input.documentId)
          .orderBy("associationDocumentVersion.version", "desc")
          .executeTakeFirst()
      : undefined;
    if (!document) throw new CommandRefused(this.name, "There is no such document.");
    const targets = refileSectionsFor(document, chapter);
    if (targets.length === 0) {
      throw new CommandRefused(this.name, "That document is already in a section of the Association's document catalog.");
    }
    const to = targets.find((target) => target.section === input.section)?.section;
    if (!to) throw new CommandRefused(this.name, "Choose the section the document belongs in.");

    await tx.updateTable("associationDocument").set({ section: to }).where("id", "=", input.documentId).execute();
    return {
      output: { from: document.section, to },
      audit: { documentId: input.documentId, title: document.title, from: document.section, to },
    };
  },
});

export const confirmNoneAsOf = defineCommand<
  {
    associationId: string;
    section: UploadSection;
    /** A condominium's answer, "None exists" or "Not applicable" (D-266). Chapter 720 always confirms "None as of". */
    answer?: NoneAnswer;
    /** A condominium's reason, required with its answer. */
    reason?: string;
  },
  { noneAsOf: string; answer: NoneAnswer; reason: string | null }
>({
  name: "association_document.confirm_none",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    const { today, chapter } = await associationCalendar(tx, associationId, now);
    if (!isUploadSection(input.section, chapter) || !sectionInfo(input.section, chapter).noneAllowed) {
      throw new CommandRefused(
        this.name,
        chapter === "718"
          ? "Only director and officer contracts, conflict-of-interest documents, inspection reports, the structural integrity reserve study and building permits can be answered as having nothing to post."
          : "Only the rules and the j and k sections can be confirmed as having nothing to post.",
      );
    }
    const heading = sectionInfo(input.section, chapter).heading;
    const answers = noneAnswersFor(chapter);
    const answer = input.answer ?? (answers.length === 1 ? answers[0]! : undefined);
    if (!isNoneAnswer(answer) || !answers.includes(answer)) {
      throw new CommandRefused(this.name, `Choose ${answers.map((one) => `“${noneAnswerLabel(one)}”`).join(" or ")}.`);
    }
    let reason: string | null = null;
    if (answer === "none_as_of") {
      if (input.reason?.trim()) throw new CommandRefused(this.name, "“None as of” takes no reason.");
    } else {
      reason = requiredText(this.name, "The reason", input.reason ?? "");
      if (reason.length > 500) throw new CommandRefused(this.name, "Keep the reason to 500 characters.");
    }

    const posted = (await postedDocumentCounts(tx, today)).get(input.section) ?? 0;
    if (posted > 0) throw new CommandRefused(this.name, `${heading} has a document posted, so it isn't empty.`);

    const noneAsOf = today;
    const [flagged] = await flaggedContractsShown(tx, input.section, noneAsOf);
    if (flagged) {
      throw new CommandRefused(
        this.name,
        `${flagged.party}'s contract is flagged for ${heading} and on the executory-contracts list, so it isn't empty.`,
      );
    }
    const latest = await tx
      .selectFrom("associationDocumentNone")
      .select(["noneAsOf", "answer", "reason"])
      .where("section", "=", input.section)
      .orderBy("confirmedAt", "desc")
      .limit(1)
      .executeTakeFirst();
    if (latest?.noneAsOf === noneAsOf && latest.answer === answer && latest.reason === reason) {
      throw new CommandRefused(this.name, `${heading} is already confirmed as none today.`);
    }

    await tx
      .insertInto("associationDocumentNone")
      .values({
        id: randomUUID(),
        associationId,
        section: input.section,
        noneAsOf,
        answer,
        reason,
        confirmedAt: now,
        confirmedById: actor.id,
        confirmedByName: actor.name,
      })
      .execute();
    return {
      output: { noneAsOf, answer, reason },
      audit: { section: input.section, noneAsOf, answer: answer === "none_as_of" ? undefined : answer, reason: reason ?? undefined },
    };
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
    const association = await associationCalendar(tx, associationId, now);
    if (input.tookOfficeOn > association.today) {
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
      output: { directorEntryId, certificateDueOn: certificateDueOn(input.tookOfficeOn, await correctedTo718On(tx, association)) },
      audit: { directorEntryId, directorName, tookOfficeOn: input.tookOfficeOn, tookOfficeBy: input.tookOfficeBy },
    };
  },
});

export const addDirectorCertificate = defineCommand<
  { associationId: string; directorEntryId: string; certificateKind: CertificateKind } & VersionInput,
  { documentId: string; documentVersionId: string; accessibility: PdfAccessibility | null }
>({
  name: "association_document.add_certificate",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const placed = await place(this.name, context, {
      kind: "certificate",
      directorEntryId: input.directorEntryId,
      certificateKind: input.certificateKind,
    });
    const fields = await placedVersionFields(this.name, context, placed, input);
    const kept = await keepVersionFiles(this.name, context, input);
    const { documentId, documentVersionId } = await insertDocument(context, placed, fields, kept);
    return {
      output: { documentId, documentVersionId, accessibility: kept.accessibility },
      audit: { documentId, documentVersionId, ...placed.audit, ...versionAudit(fields, kept) },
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

/** The signed delivery affidavit is kept as a PDF, like a scanned signature page. */
const AFFIDAVIT_TYPES = ["pdf"] as const;

/** A condominium's financial report delivery affidavit, as ticking C3 takes it (§ 718.111(13); D-283). */
export interface DeliveryAffidavit {
  uploadId: string;
  fileName?: string | null;
  /** YYYY-MM-DD: the day it was signed. */
  signedOn: string;
  /** Required while the site is live: the director authorising the Publish (D-010). */
  authorisingDirector?: string | null;
  /** Required while the site is live: the (c)5 checklist items the Manager ticked, in the words shown. */
  redactionConfirmed?: readonly string[];
}

/**
 * Ticks a copy-or-notice duty "done on <date>" (D-097). A condominium's
 * financial report delivery is ticked with its affidavit, "executed by an
 * officer or director" (§ 718.111(13); D-283): the signed PDF and the day it
 * was signed. While the site is live the same step Publishes it under
 * Affidavits, with the (c)5 confirmation and the authorising director, as a
 * notice affidavit is (D-275); before launch, or while offline, it is saved
 * there unpublished, and S12 asks for it.
 */
export const tickCopyOrNotice = defineCommand<
  {
    associationId: string;
    documentId: string;
    /** YYYY-MM-DD: when the copies or notice went to members. */
    doneOn: string;
    /** A condominium's financial report only, and required for it: the signed delivery affidavit (D-283). */
    affidavit?: DeliveryAffidavit | null;
  },
  { doneOn: string; affidavitDocumentId: string | null; affidavitPublished: boolean }
>({
  name: "copy_or_notice.done",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, actor, associationId } = context;
    const { document, kind, today, chapter } = await openDuty(this.name, tx, associationId, input.documentId, now);
    if (!isCalendarDate(input.doneOn)) throw new CommandRefused(this.name, "Enter the date the copies or notice went to members.");
    if (input.doneOn > today) throw new CommandRefused(this.name, "The date the copies or notice went to members can't be after today.");

    const affidavit = needsDeliveryAffidavit(kind, chapter)
      ? await fileDeliveryAffidavit(this.name, context, document, input.affidavit ?? null, today)
      : null;

    await tx
      .insertInto("copyOrNoticeDone")
      .values({
        documentId: input.documentId,
        associationId,
        doneOn: input.doneOn,
        recordedAt: now,
        recordedById: actor.id,
        recordedByName: actor.name,
        affidavitDocumentId: affidavit?.documentId ?? null,
      })
      .execute();
    return {
      output: {
        doneOn: input.doneOn,
        affidavitDocumentId: affidavit?.documentId ?? null,
        affidavitPublished: affidavit?.published ?? false,
      },
      audit: {
        documentId: input.documentId,
        title: document.title,
        section: document.section,
        doneOn: input.doneOn,
        affidavit: affidavit?.audit,
      },
    };
  },
});

/**
 * Keeps a condominium's financial report delivery affidavit and files it under
 * Affidavits: Published at once while the site is live, saved unpublished
 * otherwise (D-283).
 */
async function fileDeliveryAffidavit(
  command: string,
  context: CommandContext,
  report: { title: string; fiscalYear: number | null },
  affidavit: DeliveryAffidavit | null,
  today: string,
): Promise<{ documentId: string; published: boolean; audit: AuditDetail }> {
  const { tx, associationId, keepUpload } = context;
  if (!affidavit?.uploadId.trim()) {
    throw new CommandRefused(
      command,
      "Choose the signed delivery affidavit's PDF. A condominium's delivery is proved by an officer's or director's affidavit (§ 718.111(13)).",
    );
  }
  const signedOn = affidavit.signedOn.trim();
  if (!isCalendarDate(signedOn)) throw new CommandRefused(command, "Enter the date the affidavit was signed.");
  if (signedOn > today) throw new CommandRefused(command, "The date the affidavit was signed can't be after today.");
  const live = (await siteStatus(tx, associationId)) === "live";
  const conditions = live
    ? await publishConditions(command, tx, associationId, {
        authorisingDirector: affidavit.authorisingDirector ?? "",
        redactionConfirmed: affidavit.redactionConfirmed ?? [],
      })
    : null;

  let file: StoredFile;
  let accessibility: PdfAccessibility = { hasTextLayer: false, tagged: false };
  try {
    file = await keepUpload({
      uploadId: affidavit.uploadId,
      types: AFFIDAVIT_TYPES,
      maxBytes: MAX_FILE_BYTES,
      fileName: optionalText(affidavit.fileName),
      inspect: (bytes) => (accessibility = checkPdfAccessibility(bytes)),
    });
  } catch (error) {
    if (error instanceof FileRefused) throw new CommandRefused(command, `The affidavit: ${error.message}`);
    throw error;
  }
  const title =
    report.fiscalYear === null
      ? `Affidavit of financial report delivery: ${report.title}`
      : `Affidavit of financial report delivery: fiscal year ${report.fiscalYear}`;
  const { documentId, audit } = await fileAffidavit(context, { title, signedOn, file, accessibility }, conditions);
  return {
    documentId,
    published: conditions !== null,
    audit: {
      ...audit,
      signedOn,
      fileId: file.id,
      fileName: file.fileName ?? undefined,
      contentType: file.contentType,
      sizeBytes: file.sizeBytes,
      sha256: file.sha256,
    },
  };
}

/**
 * Closes a copy-or-notice duty as Not done, with the reason, once its due date
 * has passed (D-135, C1–C3). Before then it can only be ticked. It stays on the
 * document as the record.
 */
export const markCopyOrNoticeNotDone = defineCommand<{ associationId: string; documentId: string; reason: string }, void>({
  name: "copy_or_notice.not_done",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    const { document, dueOn, today } = await openDuty(this.name, tx, associationId, input.documentId, now);
    if (dueOn >= today) {
      throw new CommandRefused(
        this.name,
        `“${document.title}” isn't due until ${formatCalendarDate(dueOn)}. Before then it can only be ticked.`,
      );
    }
    const reason = requiredText(this.name, "Why it wasn't done", input.reason);
    await tx
      .insertInto("copyOrNoticeDone")
      .values({
        documentId: input.documentId,
        associationId,
        notDoneReason: reason,
        recordedAt: now,
        recordedById: actor.id,
        recordedByName: actor.name,
      })
      .execute();
    return {
      output: undefined,
      audit: { documentId: input.documentId, title: document.title, section: document.section, reason },
    };
  },
});

/**
 * A document's copy-or-notice duty, refused unless it has one still open: an
 * amendment, an adopted budget or a financial report, neither ticked nor closed
 * as Not done (D-097). A condominium has the financial report's only, on its own
 * clock (D-283).
 */
async function openDuty(command: string, tx: Tx, associationId: string, documentId: string, now: Date) {
  const document = isId(documentId)
    ? await tx
        .selectFrom("associationDocument")
        .innerJoin("associationDocumentVersion", "associationDocumentVersion.documentId", "associationDocument.id")
        .leftJoin("copyOrNoticeDone", "copyOrNoticeDone.documentId", "associationDocument.id")
        .select([
          "associationDocument.section",
          "associationDocument.amendsDocumentId",
          "associationDocument.proposed",
          "associationDocument.fiscalYear",
          "associationDocument.createdAt",
          "associationDocumentVersion.title",
          "associationDocumentVersion.documentDate",
          "copyOrNoticeDone.doneOn",
          "copyOrNoticeDone.recordedAt as closedAt",
        ])
        .where("associationDocument.id", "=", documentId)
        .orderBy("associationDocumentVersion.version", "desc")
        .limit(1)
        .executeTakeFirst()
    : undefined;
  if (!document) throw new CommandRefused(command, "There is no such document.");
  const kind: CopyOrNoticeKind | null =
    document.amendsDocumentId !== null
      ? "amendment"
      : document.section === "budgets" && !document.proposed
        ? "budget"
        : document.section === "financial_reports"
          ? "financial_report"
          : null;
  if (!kind) {
    throw new CommandRefused(command, "Only an amendment, an adopted budget or a financial report has a copy-or-notice duty.");
  }
  if (document.doneOn) {
    throw new CommandRefused(command, `“${document.title}” is already ticked done on ${formatCalendarDate(document.doneOn)}.`);
  }
  if (document.closedAt) throw new CommandRefused(command, `“${document.title}” is already closed as Not done.`);
  const { today, timeZone, calendar, chapter } = await associationCalendar(tx, associationId, now);
  if (!hasCopyOrNoticeDuty(kind, chapter)) {
    throw new CommandRefused(
      command,
      `A condominium has no duty to send copies of an adopted ${kind === "budget" ? "budget" : "amendment"} (§ 718.110; § 718.112(2)(e)–(f)).`,
    );
  }
  const { dueOn } = copyOrNoticeDuty({
    kind,
    documentDate: document.documentDate,
    fiscalYear: document.fiscalYear,
    addedOn: localDate(document.createdAt, timeZone),
    fiscalYearStartMonth: calendar.fiscalYearStartMonth,
    chapter,
  });
  return { document, kind, dueOn, today, chapter };
}

/** Only a Chapter 720 Association has a retention rules section; Chapter 718 asks a condominium to post none. */
async function refuseUnlessRetentionRules(command: string, tx: Tx, associationId: string, now: Date): Promise<void> {
  const { chapter } = await associationCalendar(tx, associationId, now);
  if (!isUploadSection("retention_rules", chapter)) {
    throw new CommandRefused(command, "A condominium has no records retention rules section (§ 718.111(12)(g)2.).");
  }
}

/** The most a saved draft of the retention rules may hold, in characters, as the database allows. */
const MAX_DRAFT_LENGTH = 50_000;

export const saveRetentionRulesDraft = defineCommand<{ associationId: string; body: string }, { draftId: string }>({
  name: "retention_rules.save_draft",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    await refuseUnlessRetentionRules(this.name, tx, associationId, now);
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
    await refuseUnlessRetentionRules(this.name, tx, associationId, now);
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
    const kept: KeptFiles = { postedFile, postedLink: null, originalFile: null, accessibility: checkPdfAccessibility(bytes) };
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
  given: SectionVersionInput,
  /** A list of bids from the previous website: the date bidding closed sets its title and date (D-145). */
  biddingClosedOn?: string | null,
  /** A meeting recording: posted as a link, or a file of any type (D-265). */
  recording = isRecordingSection(section),
): Promise<VersionFields> {
  const input = biddingClosedOn
    ? { ...given, title: previousWebsiteBidListTitle(biddingClosedOn), documentDate: biddingClosedOn }
    : given;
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
  if (recording) {
    if (!input.postedCopy?.uploadId === !optionalText(input.postedLink)) {
      throw new CommandRefused(command, "Give the recording: a link to it, or its file, but not both.");
    }
  } else {
    if (optionalText(input.postedLink)) throw new CommandRefused(command, "Only a meeting recording is posted as a link.");
    if (!input.postedCopy?.uploadId) throw new CommandRefused(command, "Choose the posted copy: a PDF.");
  }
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
  /** Null only for a meeting recording posted as a link. */
  postedFile: StoredFile | null;
  /** A meeting recording's link, in place of a posted file (D-265). */
  postedLink: string | null;
  originalFile: StoredFile | null;
  /** The D-159 check: null unless the posted copy is a PDF. */
  accessibility: PdfAccessibility | null;
}

/**
 * Keeps the posted copy, checked for a text layer and tags (D-159), and the
 * original if there is one. A meeting recording's posted copy is a link, or a
 * file of any type, such as the video itself; only a PDF is checked (D-265).
 */
async function keepVersionFiles(
  command: string,
  context: CommandContext,
  input: VersionInput,
  recording = false,
): Promise<KeptFiles> {
  let accessibility: PdfAccessibility | null = null;
  const inspect = (bytes: Uint8Array) => {
    if (detectFileType(bytes) === "pdf") accessibility = checkPdfAccessibility(bytes);
  };
  const postedLink = recording ? optionalLink(command, "The recording's link", input.postedLink) : null;
  const postedFile = postedLink
    ? null
    : await keepFile(command, context, recording ? "The recording" : "The posted copy", input.postedCopy!, {
        types: recording ? ANY_FILE_TYPES : ["pdf"],
        inspect,
      });
  const originalFile = input.original?.uploadId
    ? await keepFile(command, context, "The original", input.original, { types: ANY_FILE_TYPES })
    : null;
  return { postedFile, postedLink, originalFile, accessibility };
}

async function insertVersion(
  { tx, now, actor, associationId }: CommandContext,
  documentId: string,
  version: number,
  fields: VersionFields,
  { postedFile, postedLink, originalFile, accessibility }: KeptFiles,
  unsortedFileId: string | null = null,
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
      postedFileId: postedFile?.id ?? null,
      postedLink,
      originalFileId: originalFile?.id ?? null,
      postedHasTextLayer: accessibility?.hasTextLayer ?? null,
      postedIsTagged: accessibility?.tagged ?? null,
      unsortedFileId,
      addedAt: now,
      addedById: actor.id,
      addedByName: actor.name,
    })
    .execute();
  return id;
}

function versionAudit(fields: VersionFields, { postedFile, postedLink, originalFile, accessibility }: KeptFiles) {
  return {
    title: fields.title,
    documentDate: fields.documentDate,
    expiresOn: fields.expiresOn ?? undefined,
    adoptionDirector: fields.adoptionDirector ?? undefined,
    retentionRulesDraftId: fields.retentionRulesDraftId ?? undefined,
    postedCopy: postedFile ? fileAudit(postedFile) : undefined,
    postedLink: postedLink ?? undefined,
    original: originalFile ? fileAudit(originalFile) : undefined,
    postedHasTextLayer: accessibility?.hasTextLayer,
    postedIsTagged: accessibility?.tagged,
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
