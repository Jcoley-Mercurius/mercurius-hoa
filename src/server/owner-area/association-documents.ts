import { hasFiscalYear, sectionsFor, type CertificateKind, type Section, type SectionInfo } from "@/lib/association-documents";
import {
  associationCalendar,
  postedDocuments,
  standingNoneConfirmations,
  type PostedDocument,
  type StandingNone,
} from "@/server/association-documents/queries";
import { isExpired } from "@/server/association-documents/section-status";
import { fiscalYearMonths } from "@/server/associations/fiscal-year";
import { localDate } from "@/server/clock/calendar";
import type { Database } from "@/server/db/database";
import type { FileStore, StoredFile } from "@/server/files/file-store";
import { CONTENT_TYPES } from "@/server/files/file-types";
import { ownerBidLists } from "./bid-lists";
import { flaggedFor, ownerContracts, type OwnerContract } from "./contracts";
import { arrangeFiscalYears, type FiscalYearEntry } from "./fiscal-years";

/**
 * The Association documents page of the Owner Area (D-085, D-087, D-095, D-100):
 * every section heading of the governing chapter's catalog, always, in
 * statutory order (D-266). A section shows its documents in the Owner Area,
 * each with its title, its own date, "Posted <date>" or, once a later version
 * replaced it, "Updated <date>", and a download; otherwise "None as of <date>",
 * or a condominium's "None exists" or "Not applicable" with its reason, when the
 * Manager confirmed it, or "Not yet posted". A document Published under the
 * other chapter's catalog, before staff corrected the chapter, stays shown
 * under its own heading, after the catalog's sections (D-260). Amendments are listed under their base document, in date order.
 * An insurance policy past its expiry stays, marked "Expired <date>", until a
 * renewal replaces it. Contracts and bids (e) is generated: here it points to
 * the executory-contracts list and the Bid Lists, and lists any list of bids
 * brought across from the previous website, for 12 months after bidding closed
 * (D-145). A Contract flagged j or k is listed in that section too, with its
 * document when Published (D-096).
 *
 * Budgets and financial reports go by fiscal year (D-098): the leading year
 * first, then "Earlier years" back to 7 years, with a proposed budget as
 * "Proposed <year>" until the adopted one is posted. Director certifications go
 * by director, for directors still serving (D-093).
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
  /**
   * What owners get: a PDF or, for a meeting recording, any file, with its size;
   * or a link to the recording (D-265).
   */
  posted: { kind: "pdf" | "file"; sizeBytes: number } | { kind: "link"; link: string };
  /** A base document's amendments in the Owner Area, in date order. */
  amendments: OwnerDocument[];
  /** A budget's or financial report's fiscal year. */
  fiscalYear: number | null;
  /** A proposed budget: "Proposed <year>". */
  proposed: boolean;
  /** A director certificate's kind. */
  certificateKind: CertificateKind | null;
}

/** One fiscal year of budgets or financial reports, with its months ("January to December 2026"). */
export type OwnerFiscalYear = FiscalYearEntry<OwnerDocument> & { months: string };

export interface OwnerDocumentSection {
  info: SectionInfo;
  /** Every document shown in the section, in the order shown. */
  documents: OwnerDocument[];
  /** Budgets and financial reports: the leading year, then earlier years (D-098). */
  fiscalYears?: { current: OwnerFiscalYear[]; earlier: OwnerFiscalYear[] };
  /** Director certifications: each serving director with a certificate posted, by name (D-093). */
  directors?: { name: string; certificates: OwnerDocument[] }[];
  /** The Manager's standing confirmation when nothing is posted; otherwise null. */
  none: StandingNone | null;
  /** Contracts and bids only: how many Bid Lists the Owner Area shows today. */
  bidListCount?: number;
  /** Contracts and bids only: how many Contracts the executory-contracts list shows today. */
  contractCount?: number;
  /** j and k only: the Contracts flagged for the section on the executory-contracts list today (D-096). */
  contracts?: OwnerContract[];
}

export async function ownerAssociationDocuments(
  database: Database,
  associationId: string,
  now: Date,
): Promise<OwnerDocumentSection[]> {
  const bidListCount = (await ownerBidLists(database, associationId, now)).length;
  const contracts = await ownerContracts(database, associationId, now);
  return database.inAssociation(associationId, async (tx) => {
    const { timeZone, today, calendar, chapter } = await associationCalendar(tx, associationId, now);
    const posted = await postedDocuments(tx, today);
    const none = await standingNoneConfirmations(tx);
    const directorNames = new Map(
      (await tx.selectFrom("directorEntry").select(["id", "directorName"]).execute()).map((row) => [row.id, row.directorName]),
    );

    const byDate = (a: PostedDocument, b: PostedDocument) =>
      a.documentDate.localeCompare(b.documentDate) || a.title.localeCompare(b.title);
    const toOwner = (document: PostedDocument): OwnerDocument => ({
      documentVersionId: document.versionId,
      title: document.title,
      documentDate: document.documentDate,
      postedOn: localDate(document.publishedAt, timeZone),
      updated: document.updated,
      expiredOn: document.expiresOn !== null && isExpired(document.expiresOn, today) ? document.expiresOn : null,
      posted:
        document.postedLink !== null
          ? { kind: "link", link: document.postedLink }
          : { kind: document.contentType === CONTENT_TYPES.pdf ? "pdf" : "file", sizeBytes: document.sizeBytes ?? 0 },
      fiscalYear: document.fiscalYear,
      proposed: document.proposed,
      certificateKind: document.certificateKind,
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

    const byFiscalYear = (section: "budgets" | "financial_reports") => {
      const inYears = documentsIn(section).map((document) => ({ ...document, fiscalYear: document.fiscalYear! }));
      const arranged = arrangeFiscalYears(section, inYears, today, calendar.fiscalYearStartMonth);
      const withMonths = (entry: FiscalYearEntry<OwnerDocument>): OwnerFiscalYear => ({
        ...entry,
        months: fiscalYearMonths(entry.fiscalYear, calendar.fiscalYearStartMonth),
      });
      const current = arranged.current.map(withMonths);
      const earlier = arranged.earlier.map(withMonths);
      const documents = [...current, ...earlier].flatMap((entry) => {
        const shown = entry.adopted ?? entry.proposed;
        return shown ? [shown] : [];
      });
      return { documents, fiscalYears: { current, earlier } };
    };
    // A condominium director's written certification first, then the education certificate (D-282).
    const KIND_ORDER = { written_certification: 0, education: 1, continuing_education: 2 } as const;
    const kindOrder = (document: OwnerDocument) => KIND_ORDER[document.certificateKind!];
    const byDirector = () => {
      const inSection = posted.filter((document) => document.section === "director_certifications");
      const directors = [...Map.groupBy(inSection, (document) => document.directorEntryId!).entries()]
        .map(([entryId, certificates]) => ({
          name: directorNames.get(entryId) ?? "",
          certificates: certificates
            .map(toOwner)
            .toSorted((a, b) => kindOrder(a) - kindOrder(b) || b.documentDate.localeCompare(a.documentDate)),
        }))
        .toSorted((a, b) => a.name.localeCompare(b.name));
      return { documents: directors.flatMap((director) => director.certificates), directors };
    };

    const catalog = sectionsFor(chapter);
    const strays = sectionsFor(chapter === "718" ? "720" : "718").filter(
      (info) =>
        !catalog.some((own) => own.section === info.section) && posted.some((document) => document.section === info.section),
    );
    return [...catalog, ...strays.map((info) => ({ ...info, noneAllowed: false }))].map((info): OwnerDocumentSection => {
      if (info.section === "contracts_and_bids") {
        return { info, documents: documentsIn(info.section), none: null, bidListCount, contractCount: contracts.length };
      }
      const shown = hasFiscalYear(info.section)
        ? byFiscalYear(info.section)
        : info.section === "director_certifications"
          ? byDirector()
          : { documents: documentsIn(info.section) };
      const flagged = info.section === "director_officer_contracts" || info.section === "conflict_documents"
        ? flaggedFor(contracts, info.section)
        : undefined;
      const empty = shown.documents.length === 0 && !flagged?.length;
      return {
        info,
        ...shown,
        contracts: flagged,
        none: empty && info.noneAllowed ? (none.get(info.section) ?? null) : null,
      };
    });
  });
}

/** The posted copy of a version owners see now, for an owner to download; null for anything else. */
export async function ownerDocumentFile(
  database: Database,
  files: FileStore,
  associationId: string,
  documentVersionId: string,
  now: Date,
): Promise<{ file: StoredFile; bytes: Uint8Array } | null> {
  if (!/^[0-9a-f-]{36}$/.test(documentVersionId)) return null;
  return database.inAssociation(associationId, async (tx) => {
    const { today } = await associationCalendar(tx, associationId, now);
    const shown = (await postedDocuments(tx, today)).find((document) => document.versionId === documentVersionId);
    // A recording posted as a link has no file: owners follow the link (D-265).
    if (!shown?.postedFileId) return null;
    return files.read(tx, shown.postedFileId);
  });
}
