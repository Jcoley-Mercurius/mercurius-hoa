import type { Tx, Database } from "@/server/db/database";
import type {
  BidChannel,
  BiddingEventKind,
  BidListCause,
  BidRequestState,
  BidStatement,
  CandidateOutcome,
  CandidateSource,
  CompetitiveBidsAnswer,
  GeneralLiabilityCover,
  PriceBasis,
  ScopeLineMark,
  WorkersCompCover,
} from "@/server/db/schema.generated";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { rebidOf } from "@/server/contracts/queries";
import { localDate } from "@/server/clock/calendar";
import { bidListAwaitsPublish } from "./bid-list";
import { annualEquivalentCents, biddingPastDue, isLate, possibleDuplicates } from "./bid-maths";
import { currentCloseDate } from "./closing";
import { bidComparison, type AttributedNote, type BidComparison } from "./bid-comparison";
import { competitiveBidsFigure, type CompetitiveBidsFigure } from "./competitive-bids";
import { meetingNoticesFor, selectionsOf, type MeetingNotice, type SelectionView } from "./selection";

export type { AttributedNote, BidComparison } from "./bid-comparison";
export type { CompetitiveBidsFigure } from "./competitive-bids";
export type { MeetingNotice, SelectionView } from "./selection";

/** What the Workspace shows of Bid Requests (D-021, D-042, D-043, D-051, D-110). */

export interface BidRequestSummary {
  id: string;
  createdAt: Date;
  state: BidRequestState;
  title: string;
  bidDueOn: string;
  /** Every Candidate, Not considered ones included. */
  candidateCount: number;
  /** The latest Bid List version is ready, not yet published (D-046). */
  bidListAwaitsPublish: boolean;
}

export interface ScopeLineView {
  id: string;
  position: number;
  description: string;
}

export interface CandidateView {
  id: string;
  addedAt: Date;
  source: CandidateSource;
  businessName: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  outcome: CandidateOutcome;
  /** The reason the Vendor gave, if the Manager recorded one; only while declined (D-242). */
  declinedReason: string | null;
  /** Set once the Manager marks it Not considered (D-110). */
  notConsidered: { at: Date; reason: string } | null;
  /**
   * For a Candidate Mercurius Staff referred: what the Referral copied from the
   * Vendor record (D-104), and the day it was checked, for "Approved and active on
   * Mercurius Marketplace as of <date>" (D-105).
   */
  referral: { approvedOn: string; marketplaceId: string; website: string | null; services: string } | null;
  /** Its Bid's latest version and how many there are, once one is recorded. */
  bid: { latest: BidVersionView; versionCount: number } | null;
}

/** One version of a Candidate's Bid, as recorded on the D-052 form. */
export interface BidVersionView {
  id: string;
  version: number;
  /** Why this version was recorded; null for the first. */
  reason: string | null;
  recordedAt: Date;
  /** Who entered it (D-108). */
  enteredBy: { kind: string; name: string };
  fileId: string;
  receivedOn: string;
  channel: BidChannel;
  amountCents: number | null;
  priceBasis: PriceBasis;
  /** Worked out by bid maths: per year as it is, per month × 12, otherwise none. */
  annualEquivalentCents: number | null;
  termMonths: number | null;
  startOn: string | null;
  thirtyDayCancellation: BidStatement;
  generalLiability: GeneralLiabilityCover;
  generalLiabilityExpiresOn: string | null;
  workersComp: WorkersCompCover;
  workersCompExpiresOn: string | null;
  priceTerms: string | null;
  beyondScope: string | null;
  otherExclusions: string | null;
  licencesStated: string | null;
  /** Received after the Bid Request's due date, as it stands now (D-043). */
  late: boolean;
  /** An earlier version received the same day, which this may duplicate (D-108). */
  possibleDuplicateOf: number | null;
  /** A mark for each current Scope Line, in order; a line it wasn't marked on is not stated. */
  marks: { scopeLineId: string; mark: ScopeLineMark; note: string | null }[];
}

export interface ScopeDocumentView {
  id: string;
  title: string;
  fileId: string;
  attachedAt: Date;
}

/** Closing, reopening or cancelling, as recorded (D-044). */
export interface BiddingEventView {
  kind: BiddingEventKind;
  at: Date;
  /** The Manager who acted. */
  by: string;
  /** The close date, for a close or a cancel that closed bidding. */
  closedOn: string | null;
  authorisingDirector: string | null;
  reason: string | null;
}

/** One version of the Bid List, as prepared (D-046). */
export interface BidListView {
  id: string;
  version: number;
  preparedAt: Date;
  /** The close of bidding whose Bids it lists. */
  closedOn: string;
  cause: BidListCause;
  /** For a version a correction prepared: the Bid version that corrected it. */
  correctedBid: { businessName: string; version: number; reason: string | null } | null;
  /**
   * Its Publish to the Owner Area (D-010); null while it is not published. A
   * condominium's carries its Bid Summaries (D-261, D-278).
   */
  published: { at: Date; by: string; authorisingDirector: string; bidSummaries: boolean } | null;
  /** In the order listed: alphabetical by Vendor. */
  entries: {
    candidateId: string;
    businessName: string;
    amountCents: number | null;
    priceBasis: PriceBasis;
    receivedOn: string;
    /** Mercurius Staff referred it, so the list carries the D-030 line. */
    referred: boolean;
  }[];
}

export interface BidRequestDetail extends BidRequestSummary {
  scope: string;
  desiredStartOn: string | null;
  incumbentContractEndsOn: string | null;
  competitiveBidsRequired: CompetitiveBidsAnswer;
  /** In order; lines taken off are left out. */
  scopeLines: ScopeLineView[];
  /** In the order they were added. */
  candidates: CandidateView[];
  /** In the order attached. */
  scopeDocuments: ScopeDocumentView[];
  /** The competitive-bid figure as of now, shown beside the answer (D-042, D-263, L-4). */
  competitiveBids: CompetitiveBidsFigure;
  timeZone: string;
  /** Today on the Association's calendar. */
  today: string;
  /** Open with the due date passed: the Manager is prompted to close bidding (D-044). */
  closePrompt: boolean;
  /** When bidding was last closed; null if it never has been. */
  closedOn: string | null;
  /** Closes, reopenings and the cancel, oldest first. */
  history: BiddingEventView[];
  /** Every Bid List version, newest first. */
  bidLists: BidListView[];
  /** The latest Bid List version is ready, not yet published (D-046). */
  bidListAwaitsPublish: boolean;
  /** The Contract this Bid Request re-bids, if it was opened as a re-bid (D-049). */
  rebidOf: { contractId: string; party: string; subject: string } | null;
  /** Every Selection, oldest first, each with its undoing and Contract (D-045, D-047). At most the last stands. */
  selections: SelectionView[];
  /** The Board Meetings a Selection's picker offers first (D-082). */
  meetingNotices: MeetingNotice[];
}

/** Every Bid Request, newest first. */
export async function listBidRequests(database: Database, associationId: string): Promise<BidRequestSummary[]> {
  return database.inAssociation(associationId, async (tx) => {
    const rows = await tx
      .selectFrom("bidRequest")
      .leftJoin("candidate", "candidate.bidRequestId", "bidRequest.id")
      .select(({ fn }) => [
        "bidRequest.id",
        "bidRequest.createdAt",
        "bidRequest.state",
        "bidRequest.title",
        "bidRequest.bidDueOn",
        fn.count<string>("candidate.id").as("candidateCount"),
      ])
      .where("bidRequest.associationId", "=", associationId)
      .groupBy("bidRequest.id")
      .orderBy("bidRequest.createdAt", "desc")
      .execute();
    const latestBidLists = await tx
      .selectFrom("bidListVersion")
      .leftJoin("bidListPublication", "bidListPublication.bidListVersionId", "bidListVersion.id")
      .select(["bidListVersion.bidRequestId", "bidListPublication.publishedAt as published"])
      .distinctOn("bidListVersion.bidRequestId")
      .orderBy("bidListVersion.bidRequestId")
      .orderBy("bidListVersion.version", "desc")
      .execute();
    const latestOf = new Map(latestBidLists.map((list) => [list.bidRequestId, list]));
    return rows.map((row) => ({
      ...row,
      candidateCount: Number(row.candidateCount),
      bidListAwaitsPublish: bidListAwaitsPublish(row.state, latestOf.get(row.id)),
    }));
  });
}

export async function getBidRequest(
  database: Database,
  associationId: string,
  bidRequestId: string,
  now: Date,
): Promise<BidRequestDetail | null> {
  return database.inAssociation(associationId, (tx) => bidRequestDetail(tx, associationId, bidRequestId, now));
}

/** A Bid Request as the Workspace shows it, read in a transaction already scoped to its Association. */
export async function bidRequestDetail(
  tx: Tx,
  associationId: string,
  bidRequestId: string,
  now: Date,
): Promise<BidRequestDetail | null> {
  const request = await tx
    .selectFrom("bidRequest")
    .select([
      "id",
      "createdAt",
      "state",
      "title",
      "scope",
      "bidDueOn",
      "desiredStartOn",
      "incumbentContractEndsOn",
      "competitiveBidsRequired",
    ])
    .where("id", "=", bidRequestId)
    .where("associationId", "=", associationId)
    .executeTakeFirst();
  if (!request) return null;

  const scopeLines = await currentScopeLines(tx, bidRequestId);
  const candidates = await candidatesOf(tx, bidRequestId);
  const versions = await bidVersionsOf(tx, bidRequestId, request.bidDueOn, scopeLines);
  const scopeDocuments = await tx
    .selectFrom("bidRequestDocument")
    .select(["id", "title", "fileId", "attachedAt"])
    .where("bidRequestId", "=", bidRequestId)
    .orderBy("attachedAt")
    .orderBy("id")
    .execute();
  const { timeZone, competitiveBids } = await figureAsOf(tx, associationId, now);
  const today = localDate(now, timeZone);
  const bidLists = await bidListsOf(tx, bidRequestId);

  return {
    ...request,
    candidateCount: candidates.length,
    scopeLines,
    candidates: candidates.map((candidate) => withBid(candidate, versions.get(candidate.id) ?? [])),
    scopeDocuments,
    competitiveBids,
    timeZone,
    today,
    closePrompt: biddingPastDue(request.state, request.bidDueOn, today),
    closedOn: await currentCloseDate(tx, bidRequestId),
    history: await historyOf(tx, bidRequestId),
    bidLists,
    bidListAwaitsPublish: bidListAwaitsPublish(request.state, bidLists[0]),
    rebidOf: await rebidOf(tx, bidRequestId),
    selections: await selectionsOf(tx, associationId, bidRequestId),
    meetingNotices: await meetingNoticesFor(tx, associationId, bidRequestId),
  };
}

/** One Candidate's Bid, every version, for the Bid form's page. */
export interface CandidateBids {
  bidRequest: {
    id: string;
    title: string;
    state: BidRequestState;
    bidDueOn: string;
    scopeLines: ScopeLineView[];
    timeZone: string;
  };
  candidate: CandidateView;
  /** Newest first. */
  versions: BidVersionView[];
  /** The Manager's note on this Bid, as it stands (D-053). */
  note: AttributedNote | null;
}

/** A Bid Request's Bid Comparison as of now, with the notes the Manager can change (D-045, D-053). */
export interface BidComparisonView {
  bidRequest: { id: string; title: string; state: BidRequestState; timeZone: string };
  comparison: BidComparison;
  /** The note on each Bid as it stands, by Candidate, for the note forms. */
  bidNotes: ReadonlyMap<string, AttributedNote>;
}

export async function getBidComparison(
  database: Database,
  associationId: string,
  bidRequestId: string,
  now: Date,
): Promise<BidComparisonView | null> {
  return database.inAssociation(associationId, async (tx) => {
    const request = await tx
      .selectFrom("bidRequest")
      .innerJoin("association", "association.id", "bidRequest.associationId")
      .select([
        "bidRequest.id",
        "bidRequest.title",
        "bidRequest.state",
        "bidRequest.bidDueOn",
        "association.timeZone",
        "association.governingChapter",
      ])
      .where("bidRequest.id", "=", bidRequestId)
      .where("bidRequest.associationId", "=", associationId)
      .executeTakeFirst();
    if (!request) return null;
    const scopeLines = await currentScopeLines(tx, bidRequestId);
    const versions = await bidVersionsOf(tx, bidRequestId, request.bidDueOn, scopeLines);
    const candidates = (await candidatesOf(tx, bidRequestId)).map((candidate) =>
      withBid(candidate, versions.get(candidate.id) ?? []),
    );
    const notes = await currentNotes(tx, bidRequestId);
    return {
      bidRequest: { id: request.id, title: request.title, state: request.state, timeZone: request.timeZone },
      comparison: bidComparison({
        governingChapter: request.governingChapter as GoverningChapter,
        state: request.state,
        today: localDate(now, request.timeZone),
        closedOn: await currentCloseDate(tx, bidRequestId),
        scopeLines,
        candidates,
        bidNotes: notes.byCandidate,
        overallNote: notes.overall,
      }),
      bidNotes: notes.byCandidate,
    };
  });
}

/**
 * The Manager's notes as they stand: the latest written for each Bid and
 * overall, leaving out any cleared (D-053).
 */
export async function currentNotes(
  tx: Tx,
  bidRequestId: string,
  candidateId?: string,
): Promise<{ overall: AttributedNote | null; byCandidate: Map<string, AttributedNote> }> {
  let query = tx
    .selectFrom("bidComparisonNote")
    .select(["candidateId", "body", "writtenByName", "writtenAt"])
    .distinctOn("candidateId")
    .where("bidRequestId", "=", bidRequestId);
  if (candidateId) query = query.where("candidateId", "=", candidateId);
  const rows = await query.orderBy("candidateId").orderBy("writtenAt", "desc").orderBy("sequence", "desc").execute();

  let overall: AttributedNote | null = null;
  const byCandidate = new Map<string, AttributedNote>();
  for (const row of rows) {
    if (row.body === null) continue;
    const note = { text: row.body, writtenBy: row.writtenByName, writtenAt: row.writtenAt };
    if (row.candidateId === null) overall = note;
    else byCandidate.set(row.candidateId, note);
  }
  return { overall, byCandidate };
}

export async function getCandidateBids(
  database: Database,
  associationId: string,
  bidRequestId: string,
  candidateId: string,
): Promise<CandidateBids | null> {
  return database.inAssociation(associationId, async (tx) => {
    const request = await tx
      .selectFrom("bidRequest")
      .innerJoin("association", "association.id", "bidRequest.associationId")
      .select(["bidRequest.id", "bidRequest.title", "bidRequest.state", "bidRequest.bidDueOn", "association.timeZone"])
      .where("bidRequest.id", "=", bidRequestId)
      .where("bidRequest.associationId", "=", associationId)
      .executeTakeFirst();
    if (!request) return null;
    const candidate = (await candidatesOf(tx, bidRequestId)).find((other) => other.id === candidateId);
    if (!candidate) return null;
    const scopeLines = await currentScopeLines(tx, bidRequestId);
    const versions = (await bidVersionsOf(tx, bidRequestId, request.bidDueOn, scopeLines, candidateId)).get(candidateId) ?? [];
    const { timeZone, ...bidRequest } = request;
    const notes = await currentNotes(tx, bidRequestId, candidateId);
    return {
      bidRequest: { ...bidRequest, scopeLines, timeZone },
      candidate: withBid(candidate, versions),
      versions: [...versions].reverse(),
      note: notes.byCandidate.get(candidateId) ?? null,
    };
  });
}

async function historyOf(tx: Tx, bidRequestId: string): Promise<BiddingEventView[]> {
  const rows = await tx
    .selectFrom("biddingEvent")
    .select(["kind", "occurredAt", "actorName", "closedOn", "authorisingDirector", "reason"])
    .where("bidRequestId", "=", bidRequestId)
    .orderBy("occurredAt")
    .orderBy("sequence")
    .execute();
  return rows.map((row) => ({
    kind: row.kind,
    at: row.occurredAt,
    by: row.actorName,
    closedOn: row.closedOn,
    authorisingDirector: row.authorisingDirector,
    reason: row.reason,
  }));
}

/** Every Bid List version, newest first, each with what it lists read from the Bid versions it names. */
async function bidListsOf(tx: Tx, bidRequestId: string): Promise<BidListView[]> {
  const versions = await tx
    .selectFrom("bidListVersion")
    .leftJoin("bidVersion", "bidVersion.id", "bidListVersion.bidVersionId")
    .leftJoin("candidate", "candidate.id", "bidVersion.candidateId")
    .leftJoin("bidListPublication", "bidListPublication.bidListVersionId", "bidListVersion.id")
    .select([
      "bidListVersion.id",
      "bidListVersion.version",
      "bidListVersion.preparedAt",
      "bidListVersion.closedOn",
      "bidListVersion.cause",
      "candidate.businessName as correctedName",
      "bidVersion.version as correctedVersion",
      "bidVersion.reason as correctedReason",
      "bidListPublication.publishedAt",
      "bidListPublication.publisherName",
      "bidListPublication.authorisingDirector",
      "bidListPublication.bidSummaries",
    ])
    .where("bidListVersion.bidRequestId", "=", bidRequestId)
    .orderBy("bidListVersion.version", "desc")
    .execute();
  if (versions.length === 0) return [];

  const entries = await tx
    .selectFrom("bidListEntry")
    .innerJoin("bidVersion", "bidVersion.id", "bidListEntry.bidVersionId")
    .innerJoin("candidate", "candidate.id", "bidListEntry.candidateId")
    .select([
      "bidListEntry.bidListVersionId",
      "bidListEntry.candidateId",
      "candidate.businessName",
      "candidate.source",
      "bidVersion.amountCents",
      "bidVersion.priceBasis",
      "bidVersion.receivedOn",
    ])
    .where("bidListEntry.bidRequestId", "=", bidRequestId)
    .orderBy("bidListEntry.position")
    .execute();

  return versions.map((version) => ({
    id: version.id,
    version: version.version,
    preparedAt: version.preparedAt,
    closedOn: version.closedOn,
    cause: version.cause,
    correctedBid:
      version.correctedName && version.correctedVersion
        ? { businessName: version.correctedName, version: version.correctedVersion, reason: version.correctedReason }
        : null,
    published:
      version.publishedAt && version.publisherName && version.authorisingDirector
        ? {
            at: version.publishedAt,
            by: version.publisherName,
            authorisingDirector: version.authorisingDirector,
            bidSummaries: version.bidSummaries ?? false,
          }
        : null,
    entries: entries
      .filter((entry) => entry.bidListVersionId === version.id)
      .map((entry) => ({
        candidateId: entry.candidateId,
        businessName: entry.businessName,
        amountCents: entry.amountCents === null ? null : Number(entry.amountCents),
        priceBasis: entry.priceBasis,
        receivedOn: entry.receivedOn,
        referred: entry.source === "referral",
      })),
  }));
}

async function currentScopeLines(tx: Tx, bidRequestId: string): Promise<ScopeLineView[]> {
  const rows = await tx
    .selectFrom("scopeLine")
    .select(["id", "position", "description"])
    .where("bidRequestId", "=", bidRequestId)
    .where("position", "is not", null)
    .orderBy("position")
    .execute();
  return rows.map((line) => ({ ...line, position: line.position! }));
}

/** A Bid Request's Candidates in the order added, without their Bids. */
async function candidatesOf(tx: Tx, bidRequestId: string): Promise<Omit<CandidateView, "bid">[]> {
  const rows = await tx
    .selectFrom("candidate")
    .leftJoin("referral", "referral.candidateId", "candidate.id")
    .select([
      "candidate.id",
      "candidate.createdAt",
      "candidate.source",
      "candidate.businessName",
      "candidate.contactName",
      "candidate.email",
      "candidate.phone",
      "candidate.outcome",
      "candidate.declinedReason",
      "candidate.notConsideredAt",
      "candidate.notConsideredReason",
      "referral.approvedOn",
      "referral.marketplaceId",
      "referral.website",
      "referral.services",
    ])
    .where("candidate.bidRequestId", "=", bidRequestId)
    .orderBy("candidate.createdAt")
    .orderBy("candidate.sequence")
    .execute();
  return rows.map((row) => ({
    id: row.id,
    addedAt: row.createdAt,
    source: row.source,
    businessName: row.businessName,
    contactName: row.contactName,
    email: row.email,
    phone: row.phone,
    outcome: row.outcome,
    declinedReason: row.declinedReason,
    notConsidered:
      row.notConsideredAt && row.notConsideredReason ? { at: row.notConsideredAt, reason: row.notConsideredReason } : null,
    referral:
      row.approvedOn && row.marketplaceId && row.services
        ? { approvedOn: row.approvedOn, marketplaceId: row.marketplaceId, website: row.website, services: row.services }
        : null,
  }));
}

function withBid(candidate: Omit<CandidateView, "bid">, versions: BidVersionView[]): CandidateView {
  const latest = versions.at(-1);
  return { ...candidate, bid: latest ? { latest, versionCount: versions.length } : null };
}

/**
 * Every Bid version on a Bid Request, or of one Candidate, oldest first for each
 * Candidate, with late and possible duplicate worked out now (D-131).
 */
async function bidVersionsOf(
  tx: Tx,
  bidRequestId: string,
  bidDueOn: string,
  scopeLines: readonly ScopeLineView[],
  candidateId?: string,
): Promise<Map<string, BidVersionView[]>> {
  let query = tx.selectFrom("bidVersion").selectAll().where("bidRequestId", "=", bidRequestId);
  if (candidateId) query = query.where("candidateId", "=", candidateId);
  const rows = await query.orderBy("candidateId").orderBy("version").execute();
  if (rows.length === 0) return new Map();

  const markRows = await tx
    .selectFrom("bidScopeLineMark")
    .select(["bidVersionId", "scopeLineId", "mark", "note"])
    .where(
      "bidVersionId",
      "in",
      rows.map((row) => row.id),
    )
    .execute();
  const marksOf = new Map<string, Map<string, { mark: ScopeLineMark; note: string | null }>>();
  for (const row of markRows) {
    const marks = marksOf.get(row.bidVersionId) ?? new Map();
    marks.set(row.scopeLineId, { mark: row.mark, note: row.note });
    marksOf.set(row.bidVersionId, marks);
  }

  const byCandidate = new Map<string, typeof rows>();
  for (const row of rows) byCandidate.set(row.candidateId, [...(byCandidate.get(row.candidateId) ?? []), row]);

  const views = new Map<string, BidVersionView[]>();
  for (const [candidate, versions] of byCandidate) {
    const duplicates = possibleDuplicates(versions);
    views.set(
      candidate,
      versions.map((row) => {
        const amountCents = row.amountCents === null ? null : Number(row.amountCents);
        const marks = marksOf.get(row.id);
        return {
          id: row.id,
          version: row.version,
          reason: row.reason,
          recordedAt: row.recordedAt,
          enteredBy: { kind: row.enteredByKind, name: row.enteredByName },
          fileId: row.fileId,
          receivedOn: row.receivedOn,
          channel: row.channel,
          amountCents,
          priceBasis: row.priceBasis,
          annualEquivalentCents: annualEquivalentCents(amountCents, row.priceBasis),
          termMonths: row.termMonths,
          startOn: row.startOn,
          thirtyDayCancellation: row.thirtyDayCancellation,
          generalLiability: row.generalLiability,
          generalLiabilityExpiresOn: row.generalLiabilityExpiresOn,
          workersComp: row.workersComp,
          workersCompExpiresOn: row.workersCompExpiresOn,
          priceTerms: row.priceTerms,
          beyondScope: row.beyondScope,
          otherExclusions: row.otherExclusions,
          licencesStated: row.licencesStated,
          late: isLate(row.receivedOn, bidDueOn),
          possibleDuplicateOf: duplicates.get(row.version) ?? null,
          marks: scopeLines.map((line) => ({
            scopeLineId: line.id,
            mark: marks?.get(line.id)?.mark ?? "not_stated",
            note: marks?.get(line.id)?.note ?? null,
          })),
        };
      }),
    );
  }
  return views;
}

/** The competitive-bid figure as of now, for the form that opens a Bid Request (D-042, D-263). */
export async function competitiveBidsFigureNow(
  database: Database,
  associationId: string,
  now: Date,
): Promise<CompetitiveBidsFigure> {
  return database.inAssociation(associationId, async (tx) => (await figureAsOf(tx, associationId, now)).competitiveBids);
}

/** The current fiscal year's budget, as last recorded, and its 10% (5% for a condominium). */
async function figureAsOf(tx: Tx, associationId: string, now: Date) {
  const { timeZone, fiscalYearStartMonth, governingChapter } = await tx
    .selectFrom("association")
    .select(["timeZone", "fiscalYearStartMonth", "governingChapter"])
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  // The latest figure for each year: a corrected figure is a new row.
  const rows = await tx
    .selectFrom("associationBudget")
    .select(["fiscalYear", "amountCents"])
    .distinctOn("fiscalYear")
    .where("associationId", "=", associationId)
    .orderBy("fiscalYear")
    .orderBy("recordedAt", "desc")
    .orderBy("sequence", "desc")
    .execute();
  const budgets = rows.map((row) => ({ fiscalYear: row.fiscalYear, amountCents: Number(row.amountCents) }));
  const competitiveBids = competitiveBidsFigure({
    budgets,
    now,
    fiscalYearStartMonth,
    timeZone,
    governingChapter: governingChapter as GoverningChapter,
  });
  return { timeZone, competitiveBids };
}
