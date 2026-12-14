import {
  hasExpiry,
  hasFiscalYear,
  isDirectorCertifications,
  sectionsFor,
  shownForAYearFrom,
  takesAmendments,
  type CertificateKind,
  type NoneAnswer,
  type SectionInfo,
  type UploadSection,
} from "@/lib/association-documents";
import { sql } from "kysely";
import { localDate } from "@/server/clock/calendar";
import { flaggedContractsShown, lastFlaggedPublishes, type ContractAsItStands } from "@/server/contracts/queries";
import { isShown, lastDayShown } from "@/server/owner-area/visibility";
import type { Database, Tx } from "@/server/db/database";
import { accessibilityWarning } from "@/server/files/pdf-accessibility";
import { documentDisposal, type DisposalDate } from "@/server/retention/disposal-dates";
import { retentionRulesDraft } from "@/server/retention/draft";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { copyOrNoticeDuty, hasCopyOrNoticeDuty, needsDeliveryAffidavit, type CopyOrNoticeKind } from "./copy-or-notice";
import { certificationOf, type Certification, type CertificationDocument } from "./director-certification";
import {
  checklistSectionsFor,
  sectionStatus,
  type ChecklistSection,
  type FiscalCalendar,
  type SectionStatus,
} from "./section-status";

/**
 * Association documents as the Workspace sees them: every section with its
 * documents, each one's versions, files, accessibility warning (D-159),
 * publication and removal records (D-010, D-087), and the section status
 * checklist (D-094). The Owner Area reads its own view, in
 * owner-area/association-documents.ts, which carries none of the warnings,
 * publication or removal records, and only the version owners see.
 *
 * What owners see of a document (D-087): its latest Published version, unless
 * that version was removed from the Owner Area, or it is the certificate of a
 * director no longer serving (D-093). A version Published after an earlier one
 * is shown as "Updated".
 *
 * Budgets and financial reports carry their fiscal year, and a budget may be
 * proposed (D-098). Director certificates are filed under a director's entry
 * (D-093). Amendments, adopted budgets and financial reports each carry a
 * copy-or-notice duty (D-097). Each version of the retention rules records the
 * Board's adoption (D-090), and every version carries its earliest lawful
 * disposal date, for information only (D-089, D-266).
 *
 * The sections, checklist and retention follow the Association's governing
 * chapter (D-249, D-266). A document filed under the other chapter, before staff
 * corrected it (D-260), is still listed, under its own section's heading.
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
  /** Null only for a meeting recording posted as a link (D-265). */
  postedCopy: WorkspaceDocumentFile | null;
  /** A meeting recording's link, in place of a posted copy (D-265). */
  postedLink: string | null;
  original: WorkspaceDocumentFile | null;
  /** The D-159 warning about a posted PDF; null when it has text and tags, or isn't a PDF. Never shown to owners. */
  accessibilityWarning: string | null;
  /** Retention rules only: the typed director confirming the Board adopted it, on its document date (D-090). */
  adoptionDirector: string | null;
  /** Retention rules only: the app made its posted copy from the saved draft. */
  madeFromDraft: boolean;
  publication: WorkspacePublication | null;
  removal: WorkspaceRemoval | null;
  /** Its earliest lawful disposal date (D-089; L-25). Information only: nothing is deleted. */
  disposal: DisposalDate;
}

/** Where the document stands in the Owner Area now. */
export type OwnerAreaState =
  | { kind: "not_published" }
  /** Owners see this version; "Updated" when an earlier version was Published before it. */
  | { kind: "shown"; version: number; publishedAt: Date; updated: boolean }
  | ({ kind: "removed"; version: number } & WorkspaceRemoval)
  /** A certificate that left the Owner Area when its director stopped serving (D-093). */
  | { kind: "director_left"; version: number; leftOn: string }
  /**
   * Gone from the day after its last day, 12 months on: a list of bids from the
   * previous website after bidding closed (D-145), or a condominium's summary of
   * another bid after it was received (D-262).
   */
  | { kind: "past_year"; version: number; lastDayShown: string };

/** A copy-or-notice duty (D-097), on the checklist until ticked done. */
export interface WorkspaceDuty {
  documentId: string;
  title: string;
  section: UploadSection;
  kind: CopyOrNoticeKind;
  description: string;
  citation: string;
  /** YYYY-MM-DD. */
  dueOn: string;
  done: {
    doneOn: string;
    recordedAt: Date;
    recordedByName: string;
    /** A condominium's delivery affidavit, filed under Affidavits with the tick (D-283). */
    affidavit: { documentId: string; title: string } | null;
  } | null;
  /** Ticking it done takes the delivery affidavit: a condominium's financial report (§ 718.111(13); D-283). */
  needsAffidavit: boolean;
  /** Closed as Not done, with the reason, once its due date had passed (D-135). */
  notDone: { reason: string; recordedAt: Date; recordedByName: string } | null;
}

/** A document, with its latest version's fields at the top and every version below. */
export interface WorkspaceDocument extends Omit<WorkspaceDocumentVersion, "id"> {
  id: string;
  section: UploadSection;
  /** For an amendment, its base document (D-087). */
  amendsDocumentId: string | null;
  /** For a budget or financial report, its fiscal year (D-098). */
  fiscalYear: number | null;
  /** A proposed budget, shown to owners as "Proposed <year>" until the adopted one is posted. */
  proposed: boolean;
  /** For a director certificate, its director's entry and kind (D-093). */
  directorEntryId: string | null;
  certificateKind: CertificateKind | null;
  /** For a list of bids from the previous website, the date bidding closed (D-145). */
  biddingClosedOn: string | null;
  /** For a meeting recording Published from its Notice, the Notice (D-265). */
  noticeId: string | null;
  /** The day the document was first added, on the Association's calendar. */
  addedOn: string;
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
  /** j and k only: the Contracts flagged for the section on the executory-contracts list today (D-096). */
  flaggedContracts: ContractAsItStands[];
}

/** Where a director's certification stands, from the certificates added to the entry (D-093). */
export type DirectorStanding =
  /** A condominium's names what is still missing (D-282). */
  | { kind: "pending"; dueOn: string; missing?: CertificationDocument[] }
  /** A condominium's also gives the written certification's own date and renewal date (D-288). */
  | { kind: "certified"; certifiedOn: string; renewalDueOn: string; written?: { on: string; renewalDueOn: string } }
  | { kind: "no_longer_serving"; leftOn: string };

/** One director's entry in section i (D-093), with every certificate added to it. */
export interface WorkspaceDirector {
  id: string;
  directorName: string;
  tookOfficeOn: string;
  tookOfficeBy: "elected" | "appointed";
  createdAt: Date;
  createdByName: string;
  departure: { leftOn: string; recordedAt: Date; recordedByName: string } | null;
  standing: DirectorStanding;
  /** The certificates' dates as S6 to S8 read them, under the chapter (D-219, D-282). */
  certification: Certification;
  /**
   * Written certifications first, then education certificates, then continuing
   * education, each newest first.
   */
  certificates: WorkspaceDocument[];
}

/** A file in the Unsorted tray (D-141): Workspace only, never Published until sorted into a section. */
export interface UnsortedFile {
  id: string;
  file: WorkspaceDocumentFile;
  /** The D-159 check of a PDF, for when it becomes a posted copy; null for any other type. */
  accessibilityWarning: string | null;
  isPdf: boolean;
  uploadedAt: Date;
  uploadedByName: string;
}

export interface WorkspaceDocuments {
  /** The Association's governing chapter, which chose the sections and the checklist. */
  chapter: GoverningChapter;
  /** The Unsorted tray, oldest first: files uploaded with Upload several and not yet sorted. */
  unsorted: UnsortedFile[];
  /**
   * Every document whose latest version can be Published now, in section order:
   * what the batch Publish screen lists (D-142).
   */
  waitingToPublish: WorkspaceDocument[];
  sections: WorkspaceSection[];
  checklist: ChecklistLine[];
  /**
   * The same checklist as it will stand once everything uploaded is Published:
   * a document waiting to be Published counts as there. The launch checklist
   * reads it, since nothing can be Published before launch (D-071).
   */
  checklistAtLaunch: ChecklistLine[];
  /** Section i's entries: serving directors first, by name, then those no longer serving. */
  directors: WorkspaceDirector[];
  /** Copy-or-notice duties (D-097): open ones first by due date, then those done or Not done. */
  duties: WorkspaceDuty[];
}

/** One required section on the section checklist (D-094). */
export interface ChecklistLine {
  section: ChecklistSection;
  heading: string;
  status: SectionStatus;
}

/** What the section status rules read of a document. */
type CountedDocument = Pick<
  PostedDocument,
  | "section"
  | "amendsDocumentId"
  | "proposed"
  | "fiscalYear"
  | "directorEntryId"
  | "certificateKind"
  | "title"
  | "documentDate"
  | "expiresOn"
>;

/** A document as owners see it now: the version on show and when it was Published. */
export interface PostedDocument {
  documentId: string;
  section: UploadSection;
  amendsDocumentId: string | null;
  fiscalYear: number | null;
  proposed: boolean;
  directorEntryId: string | null;
  certificateKind: CertificateKind | null;
  /** A list of bids from the previous website: the date bidding closed (D-145). */
  biddingClosedOn: string | null;
  versionId: string;
  version: number;
  title: string;
  documentDate: string;
  expiresOn: string | null;
  /** Null only for a meeting recording posted as a link (D-265). */
  postedFileId: string | null;
  /** A meeting recording's link, in place of a posted file (D-265). */
  postedLink: string | null;
  /** The posted file's size and type; null for a link. */
  sizeBytes: number | null;
  contentType: string | null;
  publishedAt: Date;
  /** An earlier version was Published before this one. */
  updated: boolean;
}

/**
 * Every document in the Owner Area on `today`, the Association's calendar date,
 * with the version owners see (D-087). A certificate of a director no longer
 * serving isn't among them (D-093), nor a list of bids from the previous website
 * more than 12 months after bidding closed (D-145), nor a summary of another bid
 * more than 12 months after it was received (D-262).
 */
export async function postedDocuments(tx: Tx, today: string): Promise<PostedDocument[]> {
  const rows = await tx
    .selectFrom("associationDocumentPublication as publication")
    .innerJoin("associationDocumentVersion as version", "version.id", "publication.documentVersionId")
    .innerJoin("associationDocument as document", "document.id", "publication.documentId")
    .leftJoin("storedFile as posted", "posted.id", "version.postedFileId")
    .leftJoin("associationDocumentRemoval as removal", "removal.documentVersionId", "publication.documentVersionId")
    .leftJoin("directorDeparture as departure", "departure.directorEntryId", "document.directorEntryId")
    .where("departure.directorEntryId", "is", null)
    .select([
      "document.id as documentId",
      "document.section",
      "document.amendsDocumentId",
      "document.fiscalYear",
      "document.proposed",
      "document.directorEntryId",
      "document.certificateKind",
      "document.biddingClosedOn",
      "version.id as versionId",
      "version.version",
      "version.title",
      "version.documentDate",
      "version.expiresOn",
      "version.postedFileId",
      "version.postedLink",
      "posted.sizeBytes",
      "posted.contentType",
      "publication.publishedAt",
      "removal.removedAt",
    ])
    .orderBy("document.id")
    .orderBy("version.version", "desc")
    .execute();

  const byDocument = Map.groupBy(rows, (row) => row.documentId);
  return [...byDocument.values()].flatMap(([latest, ...earlier]) =>
    !latest || latest.removedAt !== null || pastItsYear(latest, today)
      ? []
      : [
          {
            documentId: latest.documentId,
            section: latest.section,
            amendsDocumentId: latest.amendsDocumentId,
            fiscalYear: latest.fiscalYear,
            proposed: latest.proposed,
            directorEntryId: latest.directorEntryId,
            certificateKind: latest.certificateKind,
            biddingClosedOn: latest.biddingClosedOn,
            versionId: latest.versionId,
            version: latest.version,
            title: latest.title,
            documentDate: latest.documentDate,
            expiresOn: latest.expiresOn,
            postedFileId: latest.postedFileId,
            postedLink: latest.postedLink,
            sizeBytes: latest.sizeBytes === null ? null : Number(latest.sizeBytes),
            contentType: latest.contentType,
            publishedAt: latest.publishedAt,
            updated: earlier.length > 0,
          },
        ],
  );
}

/** A document owners see for a year only, whose year has gone by today (D-145, D-262). */
function pastItsYear(
  document: { section: UploadSection; biddingClosedOn: string | null; documentDate: string },
  today: string,
): boolean {
  const from = shownForAYearFrom(document);
  return from !== null && !isShown({ kind: "bid_list", closedOn: from }, today);
}

/** What the document queries read of the Association record. */
export interface AssociationCalendar {
  timeZone: string;
  today: string;
  calendar: FiscalCalendar;
  longerRetentionYears: number | null;
  chapter: GoverningChapter;
}

/**
 * The Association's time zone, today on its calendar, its fiscal calendar
 * (D-069), the longer retention its governing documents require (D-089) and its
 * governing chapter (D-258).
 */
export async function associationCalendar(tx: Tx, associationId: string, now: Date): Promise<AssociationCalendar> {
  const record = await tx
    .selectFrom("association")
    .select([
      "timeZone",
      "fiscalYearStartMonth",
      "financialReportBylawsMonth",
      "financialReportBylawsDay",
      "longerRetentionYears",
      "governingChapter",
    ])
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  const { financialReportBylawsMonth: month, financialReportBylawsDay: day } = record;
  return {
    timeZone: record.timeZone,
    today: localDate(now, record.timeZone),
    calendar: {
      fiscalYearStartMonth: record.fiscalYearStartMonth,
      financialReportBylawsDate: month !== null && day !== null ? { month, day } : null,
    },
    longerRetentionYears: record.longerRetentionYears,
    chapter: record.governingChapter as GoverningChapter,
  };
}

/**
 * The day staff last corrected the governing chapter to 718, on the
 * Association's calendar, while it is 718; null otherwise. A condominium
 * director's certificates are due no sooner than 90 days after it (D-282).
 */
export async function correctedTo718On(tx: Tx, { chapter, timeZone }: Pick<AssociationCalendar, "chapter" | "timeZone">): Promise<string | null> {
  if (chapter !== "718") return null;
  const correction = await tx
    .selectFrom("auditLog")
    .select("occurredAt")
    .where("command", "=", "association.change_chapter")
    .where(sql<string>`detail->>'to'`, "=", "718")
    .orderBy("occurredAt", "desc")
    .limit(1)
    .executeTakeFirst();
  return correction ? localDate(correction.occurredAt, timeZone) : null;
}

/** How many documents each section has in the Owner Area now. */
export async function postedDocumentCounts(tx: Tx, today: string): Promise<Map<UploadSection, number>> {
  const counts = new Map<UploadSection, number>();
  for (const { section } of await postedDocuments(tx, today)) counts.set(section, (counts.get(section) ?? 0) + 1);
  return counts;
}

/** A standing confirmation that a section has nothing to post (D-094, D-266). */
export interface StandingNone {
  /** YYYY-MM-DD: the day it was confirmed. */
  asOf: string;
  answer: NoneAnswer;
  /** A condominium's reason; null for Chapter 720's "None as of". */
  reason: string | null;
}

/**
 * Each section's standing "None as of" confirmation: its latest, if made after
 * anything was last Published there. A later Publish ends it, and so does a
 * later Publish of a Contract's document flagged for j or k (D-096). Only an
 * answer the governing chapter gives counts (D-266): one given under the other
 * chapter, before staff corrected it, doesn't (D-260).
 */
export async function standingNoneConfirmations(tx: Tx): Promise<Map<UploadSection, StandingNone>> {
  const confirmations = await tx
    .selectFrom("associationDocumentNone")
    .innerJoin("association", "association.id", "associationDocumentNone.associationId")
    .select(["section", "noneAsOf", "answer", "reason", "confirmedAt"])
    .where((eb) =>
      eb.or([
        eb.and([eb("association.governingChapter", "=", "720"), eb("answer", "=", "none_as_of")]),
        eb.and([eb("association.governingChapter", "=", "718"), eb("answer", "<>", "none_as_of")]),
      ]),
    )
    .orderBy("confirmedAt", "desc")
    .execute();
  const lastPublished = await tx
    .selectFrom("associationDocumentPublication")
    .innerJoin("associationDocument", "associationDocument.id", "associationDocumentPublication.documentId")
    .select(["associationDocument.section", (eb) => eb.fn.max("associationDocumentPublication.publishedAt").as("at")])
    .groupBy("associationDocument.section")
    .execute();
  const published = new Map(lastPublished.map((row) => [row.section, new Date(row.at)]));
  for (const [section, at] of await lastFlaggedPublishes(tx)) {
    const known = published.get(section);
    if (!known || at > known) published.set(section, at);
  }

  // Newest first, so the first confirmation seen for a section is its latest.
  const seen = new Set<UploadSection>();
  const standing = new Map<UploadSection, StandingNone>();
  for (const { section, noneAsOf, answer, reason, confirmedAt } of confirmations) {
    if (seen.has(section)) continue;
    seen.add(section);
    const lastPublishedAt = published.get(section);
    if (!lastPublishedAt || confirmedAt > lastPublishedAt) {
      standing.set(section, { asOf: noneAsOf, answer: answer as NoneAnswer, reason });
    }
  }
  return standing;
}


export async function listAssociationDocuments(
  database: Database,
  associationId: string,
  now: Date,
): Promise<WorkspaceDocuments> {
  return database.inAssociation(associationId, (tx) => associationDocumentsIn(tx, associationId, now));
}

/** Association documents as the Workspace sees them, read in the caller's transaction. */
export async function associationDocumentsIn(tx: Tx, associationId: string, now: Date): Promise<WorkspaceDocuments> {
  const association = await associationCalendar(tx, associationId, now);
  const { today, calendar, chapter } = association;
  const corrected = await correctedTo718On(tx, association);
  const documents = await workspaceDocuments(tx, association);
  const posted = await postedDocuments(tx, today);
  const none = await standingNoneConfirmations(tx);
  const directors = await directorEntries(tx, documents, chapter, corrected);
  const servingDirectors = directors.filter((director) => director.departure === null);
  const flagged = new Map<UploadSection, ContractAsItStands[]>();
  for (const section of ["director_officer_contracts", "conflict_documents"] as const) {
    flagged.set(section, await flaggedContractsShown(tx, section, today));
  }

  // What counts for a section: what owners see now or, before launch, what
  // will be there once it is published too.
  const statusOf = (section: ChecklistSection, counted: readonly CountedDocument[] = posted) => {
    const inSection = counted.filter((document) => document.section === section);
    // A base governing document is what counts for a–c, and an adopted budget for f (D-094).
    const counting = inSection.filter(
      (document) =>
        (!takesAmendments(section) || document.amendsDocumentId === null) && !document.proposed,
    );
    const standingNone = none.get(section);
    return sectionStatus(
      section,
      {
        postedCount: counting.length,
        noneAsOf: standingNone?.asOf ?? null,
        noneAnswer: standingNone && { answer: standingNone.answer, reason: standingNone.reason },
        policies: hasExpiry(section)
          ? inSection.map((document) => ({ title: document.title, expiresOn: document.expiresOn! }))
          : undefined,
        fiscalYears: hasFiscalYear(section)
          ? { posted: counting.map((document) => document.fiscalYear!), calendar }
          : undefined,
        directors: isDirectorCertifications(section)
          ? servingDirectors.map((director) => ({
              name: director.directorName,
              tookOfficeOn: director.tookOfficeOn,
              certificates: inSection
                .filter((document) => document.directorEntryId === director.id)
                .map((document) => ({ kind: document.certificateKind!, on: document.documentDate })),
            }))
          : undefined,
        correctedTo718On: isDirectorCertifications(section) ? corrected : undefined,
        flaggedContracts: flagged.get(section)?.map((contract) => ({
          party: contract.party,
          subject: contract.subject,
          startsOn: contract.startsOn,
          published: contract.publication !== null,
        })),
      },
      today,
      chapter,
    );
  };
  // Every section of the chapter's catalog, the generated one too: it holds any
  // list of bids from the previous website (D-145). A document filed under the
  // other chapter's catalog, before staff corrected the chapter (D-260), is
  // listed under its own section after the catalog's.
  const catalog = sectionsFor(chapter);
  const strays = sectionsFor(chapter === "718" ? "720" : "718").filter(
    (info) =>
      !catalog.some((own) => own.section === info.section) && documents.some((document) => document.section === info.section),
  );
  const sections = [...catalog, ...strays.map((info) => ({ ...info, required: false, noneAllowed: false }))].map(
    (info) => ({
      info,
      documents: withAmendmentsUnderBase(documents.filter((document) => document.section === info.section)),
      status: info.required ? statusOf(info.section as ChecklistSection) : null,
      flaggedContracts: flagged.get(info.section) ?? [],
    }),
  );
  const checklistSections = checklistSectionsFor(chapter);
  const headingOf = (section: ChecklistSection) => catalog.find((info) => info.section === section)!.heading;
  const checklist = checklistSections.map((section) => ({
    section,
    heading: headingOf(section),
    status: statusOf(section),
  }));
  // Nothing can be Published before launch, so the launch checklist counts an
  // uploaded document waiting to be Published as there (D-071, D-094).
  const serving = new Set(servingDirectors.map((director) => director.id));
  const waiting = documents.filter(
    (document) =>
      document.ownerArea.kind === "not_published" &&
      (document.directorEntryId === null || serving.has(document.directorEntryId)),
  );
  const checklistAtLaunch = checklistSections.map((section) => ({
    section,
    heading: headingOf(section),
    status: statusOf(section, [...posted, ...waiting]),
  }));
  const duties = (await copyOrNoticeDuties(tx, documents, association)).toSorted(
    (a, b) =>
      Number(isClosed(a)) - Number(isClosed(b)) || a.dueOn.localeCompare(b.dueOn) || a.title.localeCompare(b.title),
  );
  const waitingToPublish = sections.flatMap(({ info, documents: inSection }) =>
    (isDirectorCertifications(info.section) ? servingDirectors.flatMap((director) => director.certificates) : inSection).filter(
      (document) => document.publication === null,
    ),
  );
  return {
    chapter,
    unsorted: await unsortedFiles(tx),
    waitingToPublish,
    sections,
    checklist,
    checklistAtLaunch,
    directors,
    duties,
  };
}

/** A copy-or-notice duty is closed once ticked done or closed as Not done (D-135). */
export function isClosed(duty: Pick<WorkspaceDuty, "done" | "notDone">): boolean {
  return duty.done !== null || duty.notDone !== null;
}

export interface WorkspaceDocumentDetail {
  document: WorkspaceDocument;
  /** For an amendment, its base document. */
  base: WorkspaceDocument | null;
  /** For a base document, its amendments in date order. */
  amendments: WorkspaceDocument[];
  /** For a director certificate, its director's entry. */
  director: WorkspaceDirector | null;
  /** For an amendment, an adopted budget or a financial report, its copy-or-notice duty (D-097). */
  duty: WorkspaceDuty | null;
}

export async function getAssociationDocument(
  database: Database,
  associationId: string,
  documentId: string,
  now: Date,
): Promise<WorkspaceDocument | null> {
  return (await getAssociationDocumentDetail(database, associationId, documentId, now))?.document ?? null;
}

/** A document with its base document or its amendments, its director and its duty, for its Workspace page. */
export async function getAssociationDocumentDetail(
  database: Database,
  associationId: string,
  documentId: string,
  now: Date,
): Promise<WorkspaceDocumentDetail | null> {
  if (!isId(documentId)) return null;
  return database.inAssociation(associationId, async (tx) => {
    const association = await associationCalendar(tx, associationId, now);
    const documents = await workspaceDocuments(tx, association);
    const document = documents.find((candidate) => candidate.id === documentId);
    if (!document) return null;
    const directors = document.directorEntryId
      ? await directorEntries(tx, documents, association.chapter, await correctedTo718On(tx, association))
      : [];
    const [duty = null] = await copyOrNoticeDuties(tx, [document], association, documents);
    return {
      document,
      base: documents.find((candidate) => candidate.id === document.amendsDocumentId) ?? null,
      amendments: documents.filter((candidate) => candidate.amendsDocumentId === document.id),
      director: directors.find((director) => director.id === document.directorEntryId) ?? null,
      duty,
    };
  });
}

/** One director's entry, with its certificates, for its Workspace page. */
export async function getDirectorEntry(
  database: Database,
  associationId: string,
  directorEntryId: string,
  now: Date,
): Promise<WorkspaceDirector | null> {
  if (!isId(directorEntryId)) return null;
  return database.inAssociation(associationId, async (tx) => {
    const association = await associationCalendar(tx, associationId, now);
    const directors = await directorEntries(
      tx,
      await workspaceDocuments(tx, association),
      association.chapter,
      await correctedTo718On(tx, association),
    );
    return directors.find((director) => director.id === directorEntryId) ?? null;
  });
}

/**
 * The retention rules' draft page (D-090): the draft to edit, and the rules
 * document if there is one. Only a Chapter 720 Association has the section.
 */
export interface RetentionRulesWorkspace {
  /** The latest saved draft, or null while the app's own draft hasn't been saved. */
  savedDraft: { id: string; body: string; savedAt: Date; savedByName: string } | null;
  /** The app's starting draft, built from § 720.303(4)(a) and the Association record. */
  appDraft: string;
  /** The section's one document, once there is one. */
  rules: WorkspaceDocument | null;
}

/** The retention rules' draft page, or null for a condominium, which has no retention rules section. */
export async function getRetentionRulesWorkspace(
  database: Database,
  associationId: string,
  now: Date,
): Promise<RetentionRulesWorkspace | null> {
  return database.inAssociation(associationId, async (tx) => {
    const association = await associationCalendar(tx, associationId, now);
    if (!sectionsFor(association.chapter).some((info) => info.section === "retention_rules")) return null;
    const { legalName } = await tx
      .selectFrom("association")
      .select(["legalName"])
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();
    const savedDraft =
      (await tx
        .selectFrom("retentionRulesDraft")
        .select(["id", "body", "savedAt", "savedByName"])
        .orderBy("sequence", "desc")
        .limit(1)
        .executeTakeFirst()) ?? null;
    const documents = await workspaceDocuments(tx, association);
    return {
      savedDraft,
      appDraft: retentionRulesDraft({
        associationName: legalName,
        longerRetentionYears: association.longerRetentionYears,
      }),
      rules: documents.find((document) => document.section === "retention_rules") ?? null,
    };
  });
}

/** One file in the Unsorted tray, for its sorting page; null once it is sorted, or if there is none. */
export async function getUnsortedFile(database: Database, associationId: string, unsortedFileId: string): Promise<UnsortedFile | null> {
  if (!isId(unsortedFileId)) return null;
  return database.inAssociation(
    associationId,
    async (tx) => (await unsortedFiles(tx)).find((file) => file.id === unsortedFileId) ?? null,
  );
}

/** The Unsorted tray: every file uploaded with Upload several and not yet sorted, oldest first. */
async function unsortedFiles(tx: Tx): Promise<UnsortedFile[]> {
  const rows = await tx
    .selectFrom("unsortedFile")
    .innerJoin("storedFile", "storedFile.id", "unsortedFile.storedFileId")
    .leftJoin("associationDocumentVersion", "associationDocumentVersion.unsortedFileId", "unsortedFile.id")
    .where("associationDocumentVersion.id", "is", null)
    .select([
      "unsortedFile.id",
      "unsortedFile.pdfHasTextLayer",
      "unsortedFile.pdfIsTagged",
      "unsortedFile.uploadedAt",
      "unsortedFile.uploadedByName",
      "storedFile.id as fileId",
      "storedFile.fileName",
      "storedFile.contentType",
      "storedFile.sizeBytes",
    ])
    .orderBy("unsortedFile.uploadedAt")
    .orderBy("storedFile.fileName")
    .execute();
  return rows.map((row) => ({
    id: row.id,
    file: { id: row.fileId, fileName: row.fileName, contentType: row.contentType, sizeBytes: Number(row.sizeBytes) },
    isPdf: row.pdfHasTextLayer !== null,
    accessibilityWarning:
      row.pdfHasTextLayer === null ? null : accessibilityWarning({ hasTextLayer: row.pdfHasTextLayer, tagged: row.pdfIsTagged! }),
    uploadedAt: row.uploadedAt,
    uploadedByName: row.uploadedByName,
  }));
}

function isId(value: string): boolean {
  return /^[0-9a-f-]{36}$/.test(value);
}

/** Every director's entry, with the certificates added to it (D-093), its standing under the chapter (D-282). */
async function directorEntries(
  tx: Tx,
  documents: readonly WorkspaceDocument[],
  chapter: GoverningChapter,
  corrected: string | null,
): Promise<WorkspaceDirector[]> {
  const rows = await tx
    .selectFrom("directorEntry as entry")
    .leftJoin("directorDeparture as departure", "departure.directorEntryId", "entry.id")
    .select([
      "entry.id",
      "entry.directorName",
      "entry.tookOfficeOn",
      "entry.tookOfficeBy",
      "entry.createdAt",
      "entry.createdByName",
      "departure.leftOn",
      "departure.recordedAt",
      "departure.recordedByName",
    ])
    .execute();
  const KIND_ORDER: Record<CertificateKind, number> = { written_certification: 0, education: 1, continuing_education: 2 };
  const kindOrder = (document: WorkspaceDocument) => KIND_ORDER[document.certificateKind!];
  return rows
    .map((row): WorkspaceDirector => {
      const certificates = documents
        .filter((document) => document.directorEntryId === row.id)
        .toSorted((a, b) => kindOrder(a) - kindOrder(b) || b.documentDate.localeCompare(a.documentDate));
      const certification = certificationOf(
        {
          tookOfficeOn: row.tookOfficeOn,
          certificates: certificates.map((document) => ({ kind: document.certificateKind!, on: document.documentDate })),
        },
        chapter,
        corrected,
      );
      const departure =
        row.leftOn === null ? null : { leftOn: row.leftOn, recordedAt: row.recordedAt!, recordedByName: row.recordedByName! };
      return {
        id: row.id,
        directorName: row.directorName,
        tookOfficeOn: row.tookOfficeOn,
        tookOfficeBy: row.tookOfficeBy === "appointed" ? "appointed" : "elected",
        createdAt: row.createdAt,
        createdByName: row.createdByName,
        departure,
        standing: standingOf(departure, certification, chapter),
        certification,
        certificates,
      };
    })
    .toSorted(
      (a, b) =>
        Number(a.departure !== null) - Number(b.departure !== null) ||
        a.directorName.localeCompare(b.directorName) ||
        a.tookOfficeOn.localeCompare(b.tookOfficeOn),
    );
}

/** A director's standing: no longer serving, certified once nothing is missing, or pending until then (D-093, D-282, D-288). */
function standingOf(
  departure: { leftOn: string } | null,
  { dueOn, missing, educationOn, renewalDueOn, writtenOn, writtenRenewalDueOn }: Certification,
  chapter: GoverningChapter,
): DirectorStanding {
  if (departure) return { kind: "no_longer_serving", leftOn: departure.leftOn };
  if (missing.length === 0 && educationOn !== null) {
    const certified = { kind: "certified", certifiedOn: educationOn, renewalDueOn: renewalDueOn! } as const;
    return writtenOn === null ? certified : { ...certified, written: { on: writtenOn, renewalDueOn: writtenRenewalDueOn! } };
  }
  return chapter === "718" ? { kind: "pending", dueOn, missing } : { kind: "pending", dueOn };
}

/** Which copy-or-notice duty a document carries, if any (D-097). */
function dutyKind(document: Pick<WorkspaceDocument, "amendsDocumentId" | "section" | "proposed">): CopyOrNoticeKind | null {
  if (document.amendsDocumentId !== null) return "amendment";
  if (document.section === "budgets" && !document.proposed) return "budget";
  if (document.section === "financial_reports") return "financial_report";
  return null;
}

/**
 * The copy-or-notice duties of some documents, each with whether it was ticked
 * done. A condominium's open duties are its financial reports' only, on its
 * own clock; a duty ticked or closed before staff corrected the chapter stays as
 * it was (D-283).
 */
async function copyOrNoticeDuties(
  tx: Tx,
  documents: readonly WorkspaceDocument[],
  { calendar, chapter }: AssociationCalendar,
  /** Where to look for the delivery affidavits: every document, when `documents` is only some. */
  allDocuments: readonly WorkspaceDocument[] = documents,
): Promise<WorkspaceDuty[]> {
  const withDuty = documents.flatMap((document) => {
    const kind = dutyKind(document);
    return kind ? [{ document, kind }] : [];
  });
  if (withDuty.length === 0) return [];
  const closed = new Map(
    (
      await tx
        .selectFrom("copyOrNoticeDone")
        .select(["documentId", "doneOn", "notDoneReason", "recordedAt", "recordedByName", "affidavitDocumentId"])
        .where(
          "documentId",
          "in",
          withDuty.map(({ document }) => document.id),
        )
        .execute()
    ).map((row) => [row.documentId, row]),
  );
  const titleOf = (documentId: string) => allDocuments.find((document) => document.id === documentId)?.title ?? "Delivery affidavit";
  return withDuty.flatMap(({ document, kind }) => {
    const row = closed.get(document.id);
    if (!row && !hasCopyOrNoticeDuty(kind, chapter)) return [];
    const duty = copyOrNoticeDuty({
      kind,
      documentDate: document.documentDate,
      fiscalYear: document.fiscalYear,
      addedOn: document.addedOn,
      fiscalYearStartMonth: calendar.fiscalYearStartMonth,
      chapter,
    });
    return [
      {
        documentId: document.id,
        title: document.title,
        section: document.section,
        kind,
        ...duty,
        needsAffidavit: !row && needsDeliveryAffidavit(kind, chapter),
        ...closedAs(row, titleOf),
      },
    ];
  });
}

/** How a duty's line was closed, from its row: ticked done, Not done, or neither yet. */
function closedAs(
  row:
    | {
        doneOn: string | null;
        notDoneReason: string | null;
        recordedAt: Date;
        recordedByName: string;
        affidavitDocumentId: string | null;
      }
    | undefined,
  titleOf: (documentId: string) => string,
): Pick<WorkspaceDuty, "done" | "notDone"> {
  if (!row) return { done: null, notDone: null };
  const { recordedAt, recordedByName, affidavitDocumentId } = row;
  const affidavit = affidavitDocumentId === null ? null : { documentId: affidavitDocumentId, title: titleOf(affidavitDocumentId) };
  return row.doneOn !== null
    ? { done: { doneOn: row.doneOn, recordedAt, recordedByName, affidavit }, notDone: null }
    : { done: null, notDone: { reason: row.notDoneReason!, recordedAt, recordedByName } };
}

/** Base documents in date order, each followed by its own amendments in date order (D-087). */
function withAmendmentsUnderBase(documents: WorkspaceDocument[]): WorkspaceDocument[] {
  const ids = new Set(documents.map((document) => document.id));
  return documents
    .filter((document) => document.amendsDocumentId === null || !ids.has(document.amendsDocumentId))
    .flatMap((base) => [base, ...documents.filter((document) => document.amendsDocumentId === base.id)]);
}

/**
 * Every document, each with all its versions: by the latest version's own date,
 * except budgets and financial reports, which go by fiscal year, newest first.
 */
async function workspaceDocuments(
  tx: Tx,
  { timeZone, today, calendar, longerRetentionYears, chapter }: AssociationCalendar,
): Promise<WorkspaceDocument[]> {
  const rows = await tx
    .selectFrom("associationDocumentVersion as version")
    .innerJoin("associationDocument as document", "document.id", "version.documentId")
    .leftJoin("storedFile as posted", "posted.id", "version.postedFileId")
    .leftJoin("storedFile as original", "original.id", "version.originalFileId")
    .leftJoin("associationDocumentPublication as publication", "publication.documentVersionId", "version.id")
    .leftJoin("associationDocumentRemoval as removal", "removal.documentVersionId", "version.id")
    .leftJoin("directorDeparture as departure", "departure.directorEntryId", "document.directorEntryId")
    .select([
      "document.id",
      "document.section",
      "document.amendsDocumentId",
      "document.fiscalYear",
      "document.proposed",
      "document.directorEntryId",
      "document.certificateKind",
      "document.biddingClosedOn",
      "document.noticeId",
      "document.createdAt",
      "departure.leftOn as directorLeftOn",
      "version.id as versionId",
      "version.version",
      "version.title",
      "version.documentDate",
      "version.expiresOn",
      "version.adoptionDirector",
      "version.retentionRulesDraftId",
      "version.addedAt",
      "version.addedByName",
      "version.postedHasTextLayer",
      "version.postedIsTagged",
      "version.postedLink",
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

  // A version stops being current when the next one is added, or with its own
  // end (L-25); a condominium's governing documents, rules, minutes, studies,
  // reports, recordings and other bid summaries count otherwise (D-266, D-281).
  const disposal = (row: (typeof rows)[number], next: (typeof rows)[number] | undefined): DisposalDate =>
    documentDisposal({
      chapter,
      section: row.section,
      documentDate: row.documentDate,
      publishedOn: row.publishedAt === null ? null : localDate(row.publishedAt, timeZone),
      longerRetentionYears,
      addedOn: localDate(row.addedAt, timeZone),
      replacedOn: next ? localDate(next.addedAt, timeZone) : null,
      expiresOn: row.expiresOn,
      fiscalYear: row.fiscalYear === null ? null : { year: row.fiscalYear, startMonth: calendar.fiscalYearStartMonth },
      directorLeftOn: row.directorLeftOn,
    });
  // Rows come newest first, so a version's successor is the row before it.
  const toVersion = (row: (typeof rows)[number], index: number, documentRows: (typeof rows)[number][]): WorkspaceDocumentVersion => ({
    id: row.versionId,
    version: row.version,
    title: row.title,
    documentDate: row.documentDate,
    expiresOn: row.expiresOn,
    addedAt: row.addedAt,
    addedByName: row.addedByName,
    postedCopy:
      row.postedId === null
        ? null
        : {
            id: row.postedId,
            fileName: row.postedFileName,
            contentType: row.postedContentType!,
            sizeBytes: Number(row.postedSizeBytes),
          },
    postedLink: row.postedLink,
    original:
      row.originalId === null
        ? null
        : {
            id: row.originalId,
            fileName: row.originalFileName,
            contentType: row.originalContentType!,
            sizeBytes: Number(row.originalSizeBytes),
          },
    accessibilityWarning:
      row.postedHasTextLayer === null
        ? null
        : accessibilityWarning({ hasTextLayer: row.postedHasTextLayer, tagged: row.postedIsTagged! }),
    adoptionDirector: row.adoptionDirector,
    madeFromDraft: row.retentionRulesDraftId !== null,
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
    disposal: disposal(row, documentRows[index - 1]),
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
        fiscalYear: first!.fiscalYear,
        proposed: first!.proposed,
        directorEntryId: first!.directorEntryId,
        certificateKind: first!.certificateKind,
        biddingClosedOn: first!.biddingClosedOn,
        noticeId: first!.noticeId,
        addedOn: localDate(first!.createdAt, timeZone),
        versionId,
        ownerArea: ownerAreaState(versions, first!.directorLeftOn, first!, today),
        versions,
      };
    })
    .sort(
      (a, b) =>
        (b.fiscalYear ?? 0) - (a.fiscalYear ?? 0) ||
        Number(a.proposed) - Number(b.proposed) ||
        a.documentDate.localeCompare(b.documentDate) ||
        a.title.localeCompare(b.title),
    );
}

/**
 * Owners see the latest Published version, unless it was removed, its director
 * no longer serves, or it is shown for a year only and the year has gone by
 * (D-087, D-093, D-145, D-262). Versions come newest first.
 */
function ownerAreaState(
  versions: WorkspaceDocumentVersion[],
  directorLeftOn: string | null,
  document: { section: UploadSection; biddingClosedOn: string | null },
  today: string,
): OwnerAreaState {
  const [shown, ...earlier] = versions.filter((version) => version.publication !== null);
  if (!shown) return { kind: "not_published" };
  const yearFrom = shownForAYearFrom({ ...document, documentDate: shown.documentDate });
  if (shown.removal) return { kind: "removed", version: shown.version, ...shown.removal };
  if (directorLeftOn !== null) return { kind: "director_left", version: shown.version, leftOn: directorLeftOn };
  if (yearFrom !== null && !isShown({ kind: "bid_list", closedOn: yearFrom }, today)) {
    return { kind: "past_year", version: shown.version, lastDayShown: lastDayShown({ kind: "bid_list", closedOn: yearFrom })! };
  }
  return { kind: "shown", version: shown.version, publishedAt: shown.publication!.publishedAt, updated: earlier.length > 0 };
}
