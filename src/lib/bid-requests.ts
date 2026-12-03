import { formatDollars } from "@/lib/money";
import type { CompetitiveBidsFigure } from "@/server/bid-requests/competitive-bids";
import type {
  BidRequestState,
  CandidateOutcome,
  CandidateSource,
  CompetitiveBidsAnswer,
} from "@/server/db/schema.generated";

/** How the Workspace names a Bid Request's states and a Candidate's facts. Pure. */

export const BID_REQUEST_STATE_NAMES: Record<BidRequestState, string> = {
  open: "Open",
};

/** Every Candidate shows where it came from (D-021). */
export const CANDIDATE_SOURCE_NAMES: Record<CandidateSource, string> = {
  manager: "Added by the Manager",
  incumbent: "Incumbent",
};

export const CANDIDATE_OUTCOME_NAMES: Record<CandidateOutcome, string> = {
  awaiting: "Awaiting",
  bid_received: "Bid received",
  declined: "Declined",
  no_response: "No response",
};

export const COMPETITIVE_BIDS_ANSWERS: readonly { value: CompetitiveBidsAnswer; label: string }[] = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "unsure", label: "Unsure" },
];

export const COMPETITIVE_BIDS_ANSWER_NAMES: Record<CompetitiveBidsAnswer, string> = {
  yes: "Yes",
  no: "No",
  unsure: "Unsure",
};

/**
 * The 10% figure as shown beside "competitive Bids required?" (D-042). It is only
 * information: the measure is an open question (L-4), so the Manager answers.
 */
export function describeCompetitiveBidsFigure(figure: CompetitiveBidsFigure): string {
  if (figure.budgetCents === null || figure.tenPercentCents === null) {
    return (
      `No budget is recorded for fiscal year ${figure.fiscalYear}, so the 10% figure can't be shown. ` +
      "You can record it on the Association record."
    );
  }
  return (
    `10% of the fiscal year ${figure.fiscalYear} budget, including reserves (${formatDollars(figure.budgetCents)}), ` +
    `is ${formatDollars(figure.tenPercentCents)}. A contract that requires payment above 10% of the budget needs ` +
    "competitive Bids (§ 720.3055(1)). Whether that is measured per year or over the whole contract is an open " +
    "legal question, so the answer is yours; the app never checks it."
  );
}
