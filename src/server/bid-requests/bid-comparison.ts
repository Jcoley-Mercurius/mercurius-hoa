import {
  BID_CHANNEL_NAMES,
  BID_STATEMENT_NAMES,
  CANDIDATE_OUTCOME_NAMES,
  CANDIDATE_SOURCE_NAMES,
  describeAmount,
  REFERRAL_FEE_LINE,
  GENERAL_LIABILITY_NAMES,
  SCOPE_LINE_MARK_NAMES,
  WORKERS_COMP_NAMES,
} from "@/lib/bid-requests";
import { formatCalendarDate } from "@/lib/format";
import { formatDollars } from "@/lib/money";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import type { BidRequestState, CandidateOutcome } from "@/server/db/schema.generated";
import type { BidVersionView, CandidateView, ScopeLineView } from "./queries";

/**
 * The Bid Comparison model (D-022, D-043, D-045, D-051 to D-053). Pure: given a
 * Bid Request's Scope Lines, Candidates with their latest Bids, and the Manager's
 * notes, it lays out the neutral comparison that both the Workspace view and the
 * Board Packet show.
 *
 * - Vendors run across in alphabetical order. Nothing reorders them: not price,
 *   not being the Incumbent, not the Manager (D-053).
 * - Scope Lines run down the side, then the summary rows in the D-052 order.
 * - Each Vendor's cells hold only that Vendor's own Bid. There is no ranking,
 *   score or recommendation, and no figure computed across Bids, such as a
 *   difference in price or from the current Contract (D-022, D-053).
 * - Candidates with no Bid (declined, no response, or still awaiting one) are
 *   listed below. Not considered ones are left out entirely (D-043, D-110).
 * - The Manager's notes, one per Bid and one overall, carry the name of the
 *   Manager who wrote them (D-053).
 *
 * - Each Candidate shows where it came from (D-021). A referred one carries
 *   "Mercurius receives a Referral Fee from this Vendor if selected." (D-030).
 */

/** A note as it stands, with the Manager who wrote it. */
export interface AttributedNote {
  text: string;
  writtenBy: string;
  writtenAt: Date;
}

export interface BidComparisonInput {
  /** The Association's governing chapter, which the statement cites. */
  governingChapter: GoverningChapter;
  state: BidRequestState;
  /** Today on the Association's calendar, YYYY-MM-DD: the date the comparison is "as of". */
  today: string;
  /** When bidding was last closed, YYYY-MM-DD; null while it never has been. */
  closedOn: string | null;
  /** In order. */
  scopeLines: readonly ScopeLineView[];
  /** Every Candidate, with its latest Bid when it has one. */
  candidates: readonly CandidateView[];
  /** The note on each Candidate's Bid, by Candidate. */
  bidNotes: ReadonlyMap<string, AttributedNote>;
  overallNote: AttributedNote | null;
}

export interface BidComparison {
  /** "Bidding open as of November 16, 2026" while Open (D-045); otherwise when bidding closed. */
  stamp: string;
  /** What the comparison is and isn't, and that the Board may select any Bid. */
  statement: string;
  /** The columns, alphabetical. */
  vendors: ComparisonVendor[];
  /** One row per Scope Line, in order; a cell per Vendor. */
  scopeRows: ComparisonRow[];
  /** The rows below the Scope Lines, in the D-052 order; a cell per Vendor. */
  summaryRows: ComparisonRow[];
  /** Candidates with no Bid, alphabetical, with how each responded. */
  withoutBids: CandidateWithoutBid[];
  overallNote: AttributedNote | null;
}

export interface ComparisonVendor {
  candidateId: string;
  businessName: string;
  /** Where the Candidate came from (D-021). */
  source: string;
  /** The D-030 line, on a referred Candidate. */
  referralFee: string | null;
}

export interface ComparisonRow {
  key: string;
  label: string;
  /** In the same order as the Vendors. */
  cells: ComparisonCell[];
}

export interface ComparisonCell {
  lines: string[];
  /** Facts about this Bid to point out, such as being late. Never a judgement of it. */
  flags: string[];
  /** On the original Bid row: the file as received. */
  fileId?: string;
  /** On the Manager's note row: who wrote the note. */
  writtenBy?: string;
}

export interface CandidateWithoutBid {
  candidateId: string;
  businessName: string;
  source: string;
  /** The D-030 line, on a referred Candidate. */
  referralFee: string | null;
  outcome: Exclude<CandidateOutcome, "bid_received">;
  /** "Declined", "Declined: <the Vendor's reason>", "No response" or "Awaiting". */
  response: string;
}

/**
 * The summary rows, in order: amount and basis, term, 30-day cancellation, then
 * beyond the scope, other exclusions, insurance, licences stated, received,
 * version, the original Bid and the Manager's note (D-052).
 */
export const SUMMARY_ROWS = [
  { key: "amount", label: "Amount and basis" },
  { key: "term", label: "Term offered" },
  { key: "cancellation", label: "Board may cancel on 30 days' notice" },
  { key: "beyondScope", label: "Beyond the scope" },
  { key: "otherExclusions", label: "Other exclusions" },
  { key: "insurance", label: "Insurance" },
  { key: "licences", label: "Licences stated (not verified)" },
  { key: "received", label: "Received" },
  { key: "version", label: "Version" },
  { key: "original", label: "Original Bid" },
  { key: "managerNote", label: "Manager's note" },
] as const;

type SummaryKey = (typeof SUMMARY_ROWS)[number]["key"];

/**
 * What the comparison is and isn't (D-022). Both chapters say the association
 * need not accept the lowest bid: § 720.3055(1) and § 718.3026(1).
 */
export function neutralityStatement(chapter: GoverningChapter): string {
  return (
    "This comparison does not rank, score or recommend a Vendor. Vendors are listed alphabetically, and each " +
    `column shows only that Vendor's own Bid. The Board need not select the lowest Bid (${chapter === "718" ? "§ 718.3026(1)" : "§ 720.3055(1)"}).`
  );
}

// Alphabetical as a reader expects: case and accents aside, "Lot 2" before "Lot 10".
const alphabetical = new Intl.Collator("en-US", { sensitivity: "base", numeric: true });

/** Vendors in the one neutral order the Bid Comparison and the Bid List share (D-053). */
export const byName = (a: { businessName: string; id: string }, b: { businessName: string; id: string }) =>
  alphabetical.compare(a.businessName, b.businessName) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function bidComparison(input: BidComparisonInput): BidComparison {
  const considered = input.candidates.filter((candidate) => candidate.notConsidered === null).sort(byName);
  const bidders = considered.flatMap((candidate) => (candidate.bid ? [{ candidate, bid: candidate.bid }] : []));

  const scopeRows = input.scopeLines.map((line) => ({
    key: `scope:${line.id}`,
    label: `${line.position}. ${line.description}`,
    cells: bidders.map(({ bid }) => scopeCell(bid.latest, line)),
  }));
  const summaryRows = SUMMARY_ROWS.map(({ key, label }) => ({
    key,
    label,
    cells: bidders.map(({ candidate, bid }) =>
      summaryCell(key, bid.latest, bid.versionCount, input.bidNotes.get(candidate.id) ?? null),
    ),
  }));

  return {
    stamp: stamp(input.state, input.today, input.closedOn),
    statement: neutralityStatement(input.governingChapter),
    vendors: bidders.map(({ candidate }) => ({
      candidateId: candidate.id,
      businessName: candidate.businessName,
      source: CANDIDATE_SOURCE_NAMES[candidate.source],
      referralFee: referralFee(candidate),
    })),
    scopeRows,
    summaryRows,
    withoutBids: considered.flatMap((candidate) =>
      candidate.bid || candidate.outcome === "bid_received"
        ? []
        : [
            {
              candidateId: candidate.id,
              businessName: candidate.businessName,
              source: CANDIDATE_SOURCE_NAMES[candidate.source],
              referralFee: referralFee(candidate),
              outcome: candidate.outcome,
              response: candidateResponse(candidate),
            },
          ],
    ),
    overallNote: input.overallNote,
  };
}

/** How a Candidate responded: its outcome, with the reason it gave after "Declined" (D-242). */
export function candidateResponse(candidate: Pick<CandidateView, "outcome" | "declinedReason" | "bid">): string {
  const outcome = candidate.bid ? "bid_received" : candidate.outcome;
  const name = CANDIDATE_OUTCOME_NAMES[outcome];
  return outcome === "declined" && candidate.declinedReason ? `${name}: ${candidate.declinedReason}` : name;
}

/** D-030's line, on a Candidate Mercurius Staff referred. */
export function referralFee(candidate: Pick<CandidateView, "source">): string | null {
  return candidate.source === "referral" ? REFERRAL_FEE_LINE : null;
}

/** The comparison can be produced while Open, stamped as of today (D-045); after close it gives the close date. */
function stamp(state: BidRequestState, today: string, closedOn: string | null): string {
  const closed = closedOn ? formatCalendarDate(closedOn) : "on a date not recorded";
  switch (state) {
    case "open":
      return `Bidding open as of ${formatCalendarDate(today)}`;
    case "bidding_closed":
    case "selected":
    case "contracted":
      return `Bidding closed ${closed}`;
    case "cancelled":
      return `Cancelled. Bidding closed ${closed}`;
  }
}

/** A line not marked on the Bid reads as not stated, never as excluded (D-052). */
function scopeCell(bid: BidVersionView, line: ScopeLineView): ComparisonCell {
  const marked = bid.marks.find((mark) => mark.scopeLineId === line.id);
  const lines = [SCOPE_LINE_MARK_NAMES[marked?.mark ?? "not_stated"]];
  if (marked?.note) lines.push(marked.note);
  return { lines, flags: [] };
}

function summaryCell(
  key: SummaryKey,
  bid: BidVersionView,
  versionCount: number,
  note: AttributedNote | null,
): ComparisonCell {
  const cell = (lines: string[], flags: string[] = []): ComparisonCell => ({ lines, flags });
  const stated = (text: string | null) => cell([text ?? "None stated"]);
  const cover = (name: string, expires: string | null) => (expires ? `${name}, expires ${formatCalendarDate(expires)}` : name);

  switch (key) {
    case "amount": {
      // The annual equivalent is this Bid's own figure (D-052), never compared with another's.
      const lines = [describeAmount(bid.amountCents, bid.priceBasis)];
      if (bid.priceBasis !== "per_year" && bid.annualEquivalentCents !== null) {
        lines.push(`Annual equivalent ${formatDollars(bid.annualEquivalentCents)}`);
      }
      if (bid.priceTerms) lines.push(`Price terms: ${bid.priceTerms}`);
      return cell(lines);
    }
    case "term": {
      const lines = [bid.termMonths === null ? "Not stated" : `${bid.termMonths} months`];
      if (bid.startOn) lines.push(`Starting ${formatCalendarDate(bid.startOn)}`);
      return cell(lines);
    }
    case "cancellation":
      return cell([BID_STATEMENT_NAMES[bid.thirtyDayCancellation]]);
    case "beyondScope":
      return stated(bid.beyondScope);
    case "otherExclusions":
      return stated(bid.otherExclusions);
    case "insurance":
      return cell([
        `General liability: ${cover(GENERAL_LIABILITY_NAMES[bid.generalLiability], bid.generalLiabilityExpiresOn)}`,
        `Workers' compensation: ${cover(WORKERS_COMP_NAMES[bid.workersComp], bid.workersCompExpiresOn)}`,
      ]);
    case "licences":
      return stated(bid.licencesStated);
    case "received":
      return cell(
        [formatCalendarDate(bid.receivedOn), `By ${BID_CHANNEL_NAMES[bid.channel].toLowerCase()}`],
        bid.late ? ["Late: received after the bid due date"] : [],
      );
    case "version": {
      const lines = [versionCount > 1 ? `Version ${bid.version} of ${versionCount}` : "Version 1"];
      if (bid.reason) lines.push(`Why a new version: ${bid.reason}`);
      return cell(
        lines,
        bid.possibleDuplicateOf === null
          ? []
          : [`Possible duplicate: received the same day as version ${bid.possibleDuplicateOf}`],
      );
    }
    case "original":
      return { lines: [`${asReceived(bid.version)} (PDF)`], flags: [], fileId: bid.fileId };
    case "managerNote":
      return note ? { lines: [note.text], flags: [], writtenBy: note.writtenBy } : cell(["No note"]);
  }
}

/**
 * The start of the original Bid cell: "Version 2 as received". The Workspace
 * links it to the file; the Board Packet says where the Bid is in its appendix (D-245).
 */
export function asReceived(version: number): string {
  return `Version ${version} as received`;
}

/** One printed page of a Bid Comparison: some of its Vendors, with every row cut to just their cells. */
export interface ComparisonPage {
  /** 1-based, of `pageCount`. */
  page: number;
  pageCount: number;
  /** The position of this page's first and last Vendor among all of them, 1-based. */
  firstVendor: number;
  lastVendor: number;
  vendorCount: number;
  vendors: ComparisonVendor[];
  scopeRows: ComparisonRow[];
  summaryRows: ComparisonRow[];
}

/** Four Vendors to a landscape page in the Board Packet (D-054). */
export const VENDORS_PER_PRINTED_PAGE = 4;

/**
 * The Bid Comparison cut into printed pages of at most `perPage` Vendors each,
 * still in alphabetical order, every page with every row (D-054): the Scope Line
 * column repeats on each. A comparison with no Bids has no pages.
 */
export function comparisonPages(comparison: BidComparison, perPage = VENDORS_PER_PRINTED_PAGE): ComparisonPage[] {
  if (!Number.isInteger(perPage) || perPage < 1) throw new Error(`A printed page holds at least one Vendor, not ${perPage}.`);
  const vendorCount = comparison.vendors.length;
  const pageCount = Math.ceil(vendorCount / perPage);
  const slice = (rows: ComparisonRow[], start: number) =>
    rows.map((row) => ({ ...row, cells: row.cells.slice(start, start + perPage) }));
  return Array.from({ length: pageCount }, (_, index) => {
    const start = index * perPage;
    const vendors = comparison.vendors.slice(start, start + perPage);
    return {
      page: index + 1,
      pageCount,
      firstVendor: start + 1,
      lastVendor: start + vendors.length,
      vendorCount,
      vendors,
      scopeRows: slice(comparison.scopeRows, start),
      summaryRows: slice(comparison.summaryRows, start),
    };
  });
}
