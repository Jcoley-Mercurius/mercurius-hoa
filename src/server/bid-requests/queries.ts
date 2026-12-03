import type { Tx, Database } from "@/server/db/database";
import type {
  BidRequestState,
  CandidateOutcome,
  CandidateSource,
  CompetitiveBidsAnswer,
} from "@/server/db/schema.generated";
import { competitiveBidsFigure, type CompetitiveBidsFigure } from "./competitive-bids";

export type { CompetitiveBidsFigure } from "./competitive-bids";

/** What the Workspace shows of Bid Requests (D-021, D-042, D-043, D-051, D-110). */

export interface BidRequestSummary {
  id: string;
  createdAt: Date;
  state: BidRequestState;
  title: string;
  bidDueOn: string;
  /** Every Candidate, Not considered ones included. */
  candidateCount: number;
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
  /** Set once the Manager marks it Not considered (D-110). */
  notConsidered: { at: Date; reason: string } | null;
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
  /** The 10% figure as of now, shown beside the answer (D-042, L-4). */
  competitiveBids: CompetitiveBidsFigure;
  timeZone: string;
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
    return rows.map((row) => ({ ...row, candidateCount: Number(row.candidateCount) }));
  });
}

export async function getBidRequest(
  database: Database,
  associationId: string,
  bidRequestId: string,
  now: Date,
): Promise<BidRequestDetail | null> {
  return database.inAssociation(associationId, async (tx) => {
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

    const scopeLines = await tx
      .selectFrom("scopeLine")
      .select(["id", "position", "description"])
      .where("bidRequestId", "=", bidRequestId)
      .where("position", "is not", null)
      .orderBy("position")
      .execute();
    const candidates = await tx
      .selectFrom("candidate")
      .selectAll()
      .where("bidRequestId", "=", bidRequestId)
      .orderBy("createdAt")
      .orderBy("sequence")
      .execute();
    const { timeZone, competitiveBids } = await figureAsOf(tx, associationId, now);

    return {
      ...request,
      candidateCount: candidates.length,
      scopeLines: scopeLines.map((line) => ({ ...line, position: line.position! })),
      candidates: candidates.map((row) => ({
        id: row.id,
        addedAt: row.createdAt,
        source: row.source,
        businessName: row.businessName,
        contactName: row.contactName,
        email: row.email,
        phone: row.phone,
        outcome: row.outcome,
        notConsidered:
          row.notConsideredAt && row.notConsideredReason
            ? { at: row.notConsideredAt, reason: row.notConsideredReason }
            : null,
      })),
      competitiveBids,
      timeZone,
    };
  });
}

/** The 10% figure as of now, for the form that opens a Bid Request. */
export async function competitiveBidsFigureNow(
  database: Database,
  associationId: string,
  now: Date,
): Promise<CompetitiveBidsFigure> {
  return database.inAssociation(associationId, async (tx) => (await figureAsOf(tx, associationId, now)).competitiveBids);
}

/** The current fiscal year's budget, as last recorded, and its 10%. */
async function figureAsOf(tx: Tx, associationId: string, now: Date) {
  const { timeZone, fiscalYearStartMonth } = await tx
    .selectFrom("association")
    .select(["timeZone", "fiscalYearStartMonth"])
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
  return { timeZone, competitiveBids: competitiveBidsFigure({ budgets, now, fiscalYearStartMonth, timeZone }) };
}
