import type { PriceBasis, ScopeLineMark } from "@/server/db/schema.generated";
import { annualEquivalentCents } from "./bid-maths";

/**
 * Bid Summaries (D-261, D-278; § 718.111(12)(g)2.g). Pure. A condominium posts
 * "summaries of bids for materials, equipment, or services … which exceed $500".
 * When its Bid List is Published, each Bid on it over $500 gets a Bid Summary.
 *
 * - Over $500 means more than $500.00: a Bid of exactly $500.00 gets none (B10).
 * - A monthly price is measured by its annual equivalent, the larger figure. A
 *   Bid of unit rates can't be shown to come to $500 or less, so it always gets
 *   one. What a "summary" is, and the timing, are open with counsel (L-35).
 * - It shows the D-052 fields: Vendor, amount and price basis with the annual
 *   equivalent, term and start date, received date, and the Scope Lines marked
 *   included and excluded. Never Vendor contact details, and never the Bid
 *   document itself (D-013).
 */

/** $500.00: a Bid must be more than this to need a Bid Summary. */
export const BID_SUMMARY_OVER_CENTS = 500_00;

/** Whether a Bid needs a Bid Summary: more than $500, or unit rates, which can't be shown not to be. */
export function needsBidSummary(bid: { amountCents: number | null; priceBasis: PriceBasis }): boolean {
  if (bid.priceBasis === "unit_rates" || bid.amountCents === null) return true;
  const largest = Math.max(bid.amountCents, annualEquivalentCents(bid.amountCents, bid.priceBasis) ?? 0);
  return largest > BID_SUMMARY_OVER_CENTS;
}

export interface BidSummary {
  candidateId: string;
  businessName: string;
  /** Null only for a Bid of unit rates alone. */
  amountCents: number | null;
  priceBasis: PriceBasis;
  annualEquivalentCents: number | null;
  termMonths: number | null;
  startOn: string | null;
  receivedOn: string;
  /** The Scope Lines the Bid includes, in Scope Line order. */
  included: string[];
  /** The Scope Lines the Bid excludes, in Scope Line order. */
  excluded: string[];
}

export interface BidSummaryInput {
  candidateId: string;
  businessName: string;
  amountCents: number | null;
  priceBasis: PriceBasis;
  termMonths: number | null;
  startOn: string | null;
  receivedOn: string;
  /** The Bid's mark on each Scope Line, in Scope Line order; a line it wasn't marked on is left out. */
  marks: readonly { description: string; mark: ScopeLineMark }[];
}

/** The Bid Summaries of a Published Bid List's entries, in the Bid List's order. */
export function bidSummaries(entries: readonly BidSummaryInput[]): BidSummary[] {
  return entries.filter(needsBidSummary).map((entry) => ({
    candidateId: entry.candidateId,
    businessName: entry.businessName,
    amountCents: entry.amountCents,
    priceBasis: entry.priceBasis,
    annualEquivalentCents: annualEquivalentCents(entry.amountCents, entry.priceBasis),
    termMonths: entry.termMonths,
    startOn: entry.startOn,
    receivedOn: entry.receivedOn,
    included: entry.marks.filter((line) => line.mark === "included").map((line) => line.description),
    excluded: entry.marks.filter((line) => line.mark === "excluded").map((line) => line.description),
  }));
}
