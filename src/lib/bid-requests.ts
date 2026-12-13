import { formatCalendarDate } from "@/lib/format";
import { formatDollars } from "@/lib/money";
import type { CompetitiveBidsFigure } from "@/server/bid-requests/competitive-bids";
import type {
  BidChannel,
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

/** How the Workspace names a Bid Request's states and a Candidate's facts. Pure. */

export const BID_REQUEST_STATE_NAMES: Record<BidRequestState, string> = {
  open: "Open",
  bidding_closed: "Bidding closed",
  selected: "Selected",
  contracted: "Contracted",
  cancelled: "Cancelled",
};

/**
 * Recorded with a Selection whose meeting date is after today (D-149). It never
 * stops the Selection: in a demo, and whenever the Manager records ahead, the
 * meeting is still to come.
 */
export const FUTURE_MEETING_WARNING = "This meeting is in the future";

/**
 * Recorded with a Selection of a Candidate marked Not considered (D-110). It
 * never stops the Selection, but that Bid is in neither the Bid Comparison the
 * Board saw nor the Bid List owners see.
 */
export const NOT_CONSIDERED_WARNING =
  "This Candidate was marked Not considered, so its Bid isn't in the Bid Comparison or the Bid List";

/** Every Candidate shows where it came from (D-021). */
export const CANDIDATE_SOURCE_NAMES: Record<CandidateSource, string> = {
  manager: "Added by the Manager",
  incumbent: "Incumbent",
  referral: "Referred by Mercurius",
};

/** Carried on each referred Candidate in the Bid Comparison, Board Packet and Bid List (D-030; L-10). */
export const REFERRAL_FEE_LINE = "Mercurius receives a Referral Fee from this Vendor if selected.";

/**
 * On a Contract signed after a referred Selection: that the fee exists, and
 * nothing of its rate or amount (D-030, D-113; L-10).
 */
export const CONTRACT_REFERRAL_FEE_LINE = "Mercurius receives a Referral Fee from this Vendor.";

/**
 * All a Manager is told of a referred Vendor's standing (D-105): never licensed,
 * insured or vetted, since Marketplace records that a document was reviewed, not
 * that it is sufficient.
 */
export function approvedLine(approvedOn: string): string {
  return `Approved and active on Mercurius Marketplace as of ${formatCalendarDate(approvedOn)}`;
}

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
 * The figure as shown beside "competitive Bids required?" (D-042, D-263): 10% of
 * the budget for a Chapter 720 Association, 5% for a condominium, whose
 * § 718.3026(2) exceptions follow as help. It is only information: the measure is
 * an open question (L-4), so the Manager answers.
 */
export function describeCompetitiveBidsFigure(figure: CompetitiveBidsFigure): string {
  const exceptions = figure.governingChapter === "718" ? ` ${CONDOMINIUM_COMPETITIVE_BIDS_EXCEPTIONS}` : "";
  if (figure.budgetCents === null || figure.thresholdCents === null) {
    return (
      `No budget is recorded for fiscal year ${figure.fiscalYear}, so the ${figure.percent}% figure can't be shown. ` +
      "You can record it on the Association record." +
      exceptions
    );
  }
  return (
    `${competitiveBidsFigureSentence(figure, figure.budgetCents, figure.thresholdCents)} Whether that is measured per ` +
    "year or over the whole contract is an open legal question, so the answer is yours; the app never checks it." +
    exceptions
  );
}

/** "10% of the fiscal year 2026 budget … needs competitive Bids (§ 720.3055(1))." */
export function competitiveBidsFigureSentence(
  figure: CompetitiveBidsFigure,
  budgetCents: number,
  thresholdCents: number,
): string {
  const citation = figure.governingChapter === "718" ? "§ 718.3026(1)" : "§ 720.3055(1)";
  return (
    `${figure.percent}% of the fiscal year ${figure.fiscalYear} budget, including reserves (${formatDollars(budgetCents)}), ` +
    `is ${formatDollars(thresholdCents)}. A contract that requires payment above ${figure.percent}% of the budget needs ` +
    `competitive Bids (${citation}).`
  );
}

/** The § 718.3026(2) exceptions, shown as help beside a condominium's figure (D-263). */
export const CONDOMINIUM_COMPETITIVE_BIDS_EXCEPTIONS =
  "Competitive Bids aren't needed for contracts with employees of the Association; for attorney, accountant, " +
  "architect, community association manager, timeshare management firm, engineering or landscape architect " +
  "services; in an emergency; or where there is only one source of supply within the county (§ 718.3026(2)).";

// ---------------------------------------------------------------------------
// The Bid form's choices (D-052)
// ---------------------------------------------------------------------------

const options = <T extends string>(names: Record<T, string>) =>
  (Object.entries(names) as [T, string][]).map(([value, label]) => ({ value, label }));

export const BID_CHANNEL_NAMES: Record<BidChannel, string> = {
  email: "E-mail",
  paper: "Paper",
  other: "Other",
};
export const BID_CHANNELS = options(BID_CHANNEL_NAMES);

export const PRICE_BASIS_NAMES: Record<PriceBasis, string> = {
  per_year: "Per year",
  per_month: "Per month",
  one_time: "One-time",
  unit_rates: "Unit rates only",
};
export const PRICE_BASES = options(PRICE_BASIS_NAMES);

export const BID_STATEMENT_NAMES: Record<BidStatement, string> = {
  yes: "Yes",
  no: "No",
  not_stated: "Not stated",
};
export const BID_STATEMENTS = options(BID_STATEMENT_NAMES);

export const GENERAL_LIABILITY_NAMES: Record<GeneralLiabilityCover, string> = {
  on_file: "Certificate on file",
  not_provided: "Not provided",
};
export const GENERAL_LIABILITY_COVERS = options(GENERAL_LIABILITY_NAMES);

export const WORKERS_COMP_NAMES: Record<WorkersCompCover, string> = {
  on_file: "Certificate on file",
  exemption_on_file: "Exemption on file",
  not_provided: "Not provided",
};
export const WORKERS_COMP_COVERS = options(WORKERS_COMP_NAMES);

/** Not stated is the default, and is never read as excluded. */
export const SCOPE_LINE_MARK_NAMES: Record<ScopeLineMark, string> = {
  included: "Included",
  excluded: "Excluded",
  extra_cost: "Extra cost",
  not_stated: "Not stated",
};
export const SCOPE_LINE_MARKS = options(SCOPE_LINE_MARK_NAMES);

const BASIS_SUFFIX: Record<PriceBasis, string> = {
  per_year: " per year",
  per_month: " per month",
  one_time: " one-time",
  unit_rates: " in unit rates",
};

/** "$58,800 per year", or "Unit rates only" when no amount is named. */
export function describeAmount(amountCents: number | null, basis: PriceBasis): string {
  if (amountCents === null) return PRICE_BASIS_NAMES.unit_rates;
  return `${formatDollars(amountCents)}${BASIS_SUFFIX[basis]}`;
}

/** The annual equivalent as shown, or why there is none. */
export function describeAnnualEquivalent(annualCents: number | null): string {
  return annualCents === null ? "None for a one-time price or unit rates" : formatDollars(annualCents);
}
