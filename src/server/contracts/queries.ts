import { CONTRACT_FLAGS, isFlaggedFor, type ContractFlags } from "@/lib/contracts";
import type { UploadSection } from "@/lib/association-documents";
import { localDate } from "@/server/clock/calendar";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import type { Database, Tx } from "@/server/db/database";
import type { BidRequestState, ContractChange } from "@/server/db/schema.generated";
import { accessibilityWarning } from "@/server/files/pdf-accessibility";
import { isShown } from "@/server/owner-area/visibility";
import { referralFeeArises } from "@/server/referrals/fee";
import { recordDisposal, type DisposalDate } from "@/server/retention/disposal-dates";

/**
 * Contracts as the Workspace reads them (D-047, D-049, D-086, D-096, D-099). A
 * Contract stands as its latest version. Its document is Published when the
 * current signed file has been, and a j- or k-flagged Contract on the
 * executory-contracts list without one is a gap on the section checklist. The
 * Owner Area reads Contracts through its own query, which never selects a value
 * (owner-area/contracts.ts).
 */

/** A Publish of a Contract's document: what owners download, and the record kept of it (D-010, D-088). */
export interface ContractPublicationRecord {
  publicationId: string;
  signedFileId: string;
  postedFileId: string;
  postedFileName: string | null;
  postedSizeBytes: number;
  /** A redacted copy was posted, not the signed file itself. */
  redacted: boolean;
  /** The D-159 check of the posted copy, as words for the Workspace; null when it passed. Never shown to owners. */
  accessibilityWarning: string | null;
  publishedAt: Date;
  publisherName: string;
  authorisingDirector: string;
}

export interface ContractAsItStands extends ContractFlags {
  contractId: string;
  /** Its latest version's number. */
  version: number;
  party: string;
  subject: string;
  /** YYYY-MM-DD. */
  signedOn: string;
  startsOn: string;
  /** YYYY-MM-DD, or null for no fixed end date. */
  endsOn: string | null;
  firstYearValueCents: number | null;
  thirtyDayCancellation: boolean;
  signedFileId: string;
  signedFileName: string | null;
  signedSizeBytes: number;
  /** The D-159 check of the signed file, which may be posted as it is; null when it passed. */
  signedAccessibilityWarning: string | null;
  /** The Publish of the current signed file's document, if it has been Published. */
  publication: ContractPublicationRecord | null;
  /** The latest Publish of any of its signed files: what owners download. */
  latestPublication: ContractPublicationRecord | null;
}

/** Where a Contract stands against the executory-contracts list today. */
export type ContractStanding = "upcoming" | "current" | "ended";

export interface WorkspaceContract extends ContractAsItStands {
  standing: ContractStanding;
  /** The j and k sections it is listed in. */
  flaggedSections: UploadSection[];
  /** Flagged j or k and on the list, without its current document Published: a gap (D-096). */
  documentNeeded: boolean;
}

/** Every Contract of the transaction's Association, as its latest version stands, by party then subject. */
export async function contractsAsTheyStand(tx: Tx): Promise<ContractAsItStands[]> {
  const versions = await tx
    .selectFrom("contractVersion")
    .innerJoin("storedFile", "storedFile.id", "contractVersion.signedFileId")
    .select([
      "contractVersion.contractId",
      "contractVersion.version",
      "contractVersion.party",
      "contractVersion.subject",
      "contractVersion.signedOn",
      "contractVersion.startsOn",
      "contractVersion.endsOn",
      "contractVersion.firstYearValueCents",
      "contractVersion.thirtyDayCancellation",
      "contractVersion.directorOfficerInterest",
      "contractVersion.conflictOfInterest",
      "contractVersion.signedFileId",
      "contractVersion.signedHasTextLayer",
      "contractVersion.signedIsTagged",
      "storedFile.fileName",
      "storedFile.sizeBytes",
    ])
    .orderBy("contractVersion.version", "desc")
    .execute();
  const publications = await contractPublications(tx);

  const latest = new Map<string, (typeof versions)[number]>();
  for (const version of versions) if (!latest.has(version.contractId)) latest.set(version.contractId, version);
  return [...latest.values()]
    .map((row): ContractAsItStands => {
      const own = publications.filter((publication) => publication.contractId === row.contractId);
      return {
        contractId: row.contractId,
        version: row.version,
        party: row.party,
        subject: row.subject,
        signedOn: row.signedOn,
        startsOn: row.startsOn,
        endsOn: row.endsOn,
        firstYearValueCents: row.firstYearValueCents === null ? null : Number(row.firstYearValueCents),
        thirtyDayCancellation: row.thirtyDayCancellation,
        directorOfficerInterest: row.directorOfficerInterest,
        conflictOfInterest: row.conflictOfInterest,
        signedFileId: row.signedFileId,
        signedFileName: row.fileName,
        signedSizeBytes: Number(row.sizeBytes),
        signedAccessibilityWarning: accessibilityWarning({ hasTextLayer: row.signedHasTextLayer, tagged: row.signedIsTagged }),
        publication: own.find((publication) => publication.signedFileId === row.signedFileId) ?? null,
        latestPublication: own[0] ?? null,
      };
    })
    .toSorted((a, b) => a.party.localeCompare(b.party) || a.subject.localeCompare(b.subject));
}

/** Every Publish of a Contract's document, newest first. */
async function contractPublications(tx: Tx): Promise<(ContractPublicationRecord & { contractId: string })[]> {
  const rows = await tx
    .selectFrom("contractPublication")
    .innerJoin("storedFile", "storedFile.id", "contractPublication.postedFileId")
    .select([
      "contractPublication.id",
      "contractPublication.contractId",
      "contractPublication.signedFileId",
      "contractPublication.postedFileId",
      "contractPublication.postedHasTextLayer",
      "contractPublication.postedIsTagged",
      "contractPublication.publishedAt",
      "contractPublication.publisherName",
      "contractPublication.authorisingDirector",
      "storedFile.fileName",
      "storedFile.sizeBytes",
    ])
    .orderBy("contractPublication.publishedAt", "desc")
    // Ties (two Publishes in the same instant) go to the later signed file: the renewal's.
    .orderBy(
      (eb) =>
        eb
          .selectFrom("contractVersion")
          .select((v) => v.fn.min("contractVersion.version").as("version"))
          .whereRef("contractVersion.contractId", "=", "contractPublication.contractId")
          .whereRef("contractVersion.signedFileId", "=", "contractPublication.signedFileId"),
      "desc",
    )
    .execute();
  return rows.map((row) => ({
    publicationId: row.id,
    contractId: row.contractId,
    signedFileId: row.signedFileId,
    postedFileId: row.postedFileId,
    postedFileName: row.fileName,
    postedSizeBytes: Number(row.sizeBytes),
    redacted: row.postedFileId !== row.signedFileId,
    accessibilityWarning: accessibilityWarning({ hasTextLayer: row.postedHasTextLayer, tagged: row.postedIsTagged }),
    publishedAt: new Date(row.publishedAt),
    publisherName: row.publisherName,
    authorisingDirector: row.authorisingDirector,
  }));
}

export function contractStanding(contract: Pick<ContractAsItStands, "startsOn" | "endsOn">, today: string): ContractStanding {
  if (today < contract.startsOn) return "upcoming";
  return isShown({ kind: "contract", startsOn: contract.startsOn, endsOn: contract.endsOn }, today) ? "current" : "ended";
}

function inWorkspace(contract: ContractAsItStands, today: string): WorkspaceContract {
  const standing = contractStanding(contract, today);
  const sections = CONTRACT_FLAGS.filter(({ flag }) => contract[flag]).map(({ section }) => section);
  return {
    ...contract,
    standing,
    flaggedSections: sections,
    documentNeeded: sections.length > 0 && standing === "current" && contract.publication === null,
  };
}

/**
 * The Contracts flagged for j or k that are on the executory-contracts list
 * today (D-096): listed in that section too, and needing their document Published.
 */
export async function flaggedContractsShown(tx: Tx, section: UploadSection, today: string): Promise<ContractAsItStands[]> {
  return (await contractsAsTheyStand(tx)).filter(
    (contract) => isFlaggedFor(contract, section) && contractStanding(contract, today) === "current",
  );
}

/**
 * When a Contract's document was last Published while it was flagged for a
 * section: such a Publish ends a standing "None as of" there, as a document's
 * Publish does. Flags are read as the Contract stands now.
 */
export async function lastFlaggedPublishes(tx: Tx): Promise<Map<UploadSection, Date>> {
  const last = new Map<UploadSection, Date>();
  for (const contract of await contractsAsTheyStand(tx)) {
    const at = contract.latestPublication?.publishedAt;
    if (!at) continue;
    for (const { flag, section } of CONTRACT_FLAGS) {
      const known = last.get(section);
      if (contract[flag] && (!known || at > known)) last.set(section, at);
    }
  }
  return last;
}

async function associationToday(tx: Tx, associationId: string, now: Date) {
  const association = await tx
    .selectFrom("association")
    .select(["timeZone", "longerRetentionYears", "governingChapter"])
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  return {
    timeZone: association.timeZone,
    today: localDate(now, association.timeZone),
    longerRetentionYears: association.longerRetentionYears,
    chapter: association.governingChapter as GoverningChapter,
  };
}

export async function listContracts(
  database: Database,
  associationId: string,
  now: Date,
): Promise<{ today: string; contracts: WorkspaceContract[] }> {
  return database.inAssociation(associationId, async (tx) => {
    const { today } = await associationToday(tx, associationId, now);
    return { today, contracts: (await contractsAsTheyStand(tx)).map((contract) => inWorkspace(contract, today)) };
  });
}

/** One entry of a Contract's history: a version as recorded. */
export interface ContractHistoryEntry {
  version: number;
  change: ContractChange;
  recordedAt: Date;
  recordedByName: string;
  /** What a correction changed, by the field's name; empty otherwise. */
  changed: string[];
  /** YYYY-MM-DD, or null. */
  endsOn: string | null;
  firstYearValueCents: number | null;
  thirtyDayCancellation: boolean;
  signedOn: string;
  signedFileId: string;
  signedFileName: string | null;
  /** A renewal's typed authorising director. */
  authorisingDirector: string | null;
  /** A renewal's recorded warning (D-049). */
  warning: string | null;
}

export interface ContractDetail {
  contract: WorkspaceContract;
  /** Newest first. */
  history: ContractHistoryEntry[];
  /** Every Publish of its document, newest first. */
  publications: ContractPublicationRecord[];
  /** The Bid Requests opened as re-bids of it, newest first (D-049). */
  rebids: { bidRequestId: string; title: string; state: BidRequestState; createdAt: Date }[];
  /** The Bid Request whose Selection it was signed after, if any (D-047). */
  fromBidRequest: { bidRequestId: string; title: string } | null;
  /**
   * Whether Mercurius receives a Referral Fee from its Vendor: only that one
   * exists, never the rate or amount (D-030, D-113; L-10).
   */
  referralFee: boolean;
  /** Its earliest lawful disposal date, for information only (D-089; L-25). */
  disposal: DisposalDate;
  today: string;
  timeZone: string;
}

/** The fields a correction can change, named as the Manager knows them. */
const FIELD_NAMES = {
  party: "party",
  subject: "subject",
  signedOn: "signed date",
  startsOn: "start date",
  endsOn: "end date",
  firstYearValueCents: "first-year value",
  thirtyDayCancellation: "30-day cancellation",
  directorOfficerInterest: "director or officer interest (j)",
  conflictOfInterest: "conflict of interest (k)",
} as const;

/** A field's name, with the flags lettered as the chapter's catalog letters them: a condominium's are k and l. */
function fieldName(field: keyof typeof FIELD_NAMES, chapter: GoverningChapter): string {
  if (chapter === "718" && field === "directorOfficerInterest") return "director or officer interest (k)";
  if (chapter === "718" && field === "conflictOfInterest") return "conflict of interest (l)";
  return FIELD_NAMES[field];
}

export async function getContract(
  database: Database,
  associationId: string,
  contractId: string,
  now: Date,
): Promise<ContractDetail | null> {
  if (!isId(contractId)) return null;
  return database.inAssociation(associationId, async (tx) => {
    const { today, timeZone, longerRetentionYears, chapter } = await associationToday(tx, associationId, now);
    const contract = (await contractsAsTheyStand(tx)).find((candidate) => candidate.contractId === contractId);
    if (!contract) return null;

    const versions = await tx
      .selectFrom("contractVersion")
      .innerJoin("storedFile", "storedFile.id", "contractVersion.signedFileId")
      .selectAll("contractVersion")
      .select("storedFile.fileName")
      .where("contractVersion.contractId", "=", contractId)
      .orderBy("contractVersion.version")
      .execute();
    const history = versions
      .map((row, index): ContractHistoryEntry => {
        const before = versions[index - 1];
        const changed =
          row.change === "corrected" && before
            ? (Object.keys(FIELD_NAMES) as (keyof typeof FIELD_NAMES)[])
                .filter((field) => String(row[field]) !== String(before[field]))
                .map((field) => fieldName(field, chapter))
            : [];
        return {
          version: row.version,
          change: row.change,
          recordedAt: new Date(row.recordedAt),
          recordedByName: row.recordedByName,
          changed,
          endsOn: row.endsOn,
          firstYearValueCents: row.firstYearValueCents === null ? null : Number(row.firstYearValueCents),
          thirtyDayCancellation: row.thirtyDayCancellation,
          signedOn: row.signedOn,
          signedFileId: row.signedFileId,
          signedFileName: row.fileName,
          authorisingDirector: row.authorisingDirector,
          warning: row.warning,
        };
      })
      .reverse();

    const publications = (await contractPublications(tx)).filter((publication) => publication.contractId === contractId);
    const rebids = await tx
      .selectFrom("bidRequest")
      .select(["id", "title", "state", "createdAt"])
      .where("rebidOfContractId", "=", contractId)
      .orderBy("createdAt", "desc")
      .execute();
    const from = await tx
      .selectFrom("contract")
      .innerJoin("selection", "selection.id", "contract.selectionId")
      .innerJoin("bidRequest", "bidRequest.id", "selection.bidRequestId")
      .innerJoin("candidate", "candidate.id", "selection.candidateId")
      .leftJoin("selectionUndo", "selectionUndo.selectionId", "selection.id")
      .select(["bidRequest.id", "bidRequest.title", "candidate.source", "selectionUndo.selectionId as undone"])
      .where("contract.id", "=", contractId)
      .executeTakeFirst();

    return {
      contract: inWorkspace(contract, today),
      history,
      publications,
      rebids: rebids.map((row) => ({ bidRequestId: row.id, title: row.title, state: row.state, createdAt: new Date(row.createdAt) })),
      fromBidRequest: from ? { bidRequestId: from.id, title: from.title } : null,
      referralFee: referralFeeArises(from ? { candidateSource: from.source, undone: from.undone !== null } : null).arises,
      // A Contract stops being current at its end date (L-25).
      disposal: recordDisposal(contract.endsOn, longerRetentionYears),
      today,
      timeZone,
    };
  });
}

/**
 * What a re-bid starts from (D-049, D-051): the Contract's party as the
 * Incumbent, its end date as the Incumbent's contract end date, and its subject
 * as the title and scope, for the Manager to edit before opening it. A Contract
 * entered directly has no Scope Lines to copy, so the Manager writes them.
 */
export interface RebidDraft {
  contractId: string;
  party: string;
  subject: string;
  title: string;
  scope: string;
  scopeLines: string[];
  incumbentContractEndsOn: string | null;
}

export async function rebidDraft(database: Database, associationId: string, contractId: string): Promise<RebidDraft | null> {
  if (!isId(contractId)) return null;
  return database.inAssociation(associationId, async (tx) => {
    const contract = (await contractsAsTheyStand(tx)).find((candidate) => candidate.contractId === contractId);
    if (!contract) return null;
    return {
      contractId,
      party: contract.party,
      subject: contract.subject,
      title: contract.subject,
      scope: contract.subject,
      scopeLines: [],
      incumbentContractEndsOn: contract.endsOn,
    };
  });
}

/** The Contract a Bid Request re-bids, if it does (D-049). */
export async function rebidOf(tx: Tx, bidRequestId: string): Promise<{ contractId: string; party: string; subject: string } | null> {
  const request = await tx
    .selectFrom("bidRequest")
    .select("rebidOfContractId")
    .where("id", "=", bidRequestId)
    .executeTakeFirst();
  if (!request?.rebidOfContractId) return null;
  const contract = (await contractsAsTheyStand(tx)).find((candidate) => candidate.contractId === request.rebidOfContractId);
  return contract ? { contractId: contract.contractId, party: contract.party, subject: contract.subject } : null;
}

function isId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}
