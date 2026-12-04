import type { BidRequestState, PriceBasis } from "@/server/db/schema.generated";
import { byName } from "./bid-comparison";
import type { BidVersionView, CandidateView } from "./queries";

/**
 * Bid List preparation (D-009, D-013, D-043, D-046, D-110). Pure: given a Bid
 * Request's Candidates with their latest Bids, it lists what the Bid List shows:
 * each Vendor, its amount and the date its Bid was received.
 *
 * - Only a Candidate whose outcome is Bid received is listed, with the latest
 *   version of its Bid. A Candidate without a Bid, or one declined or with no
 *   response, is left out even if a Bid is on record. So is one marked Not
 *   considered.
 * - Vendors are listed alphabetically, in the same neutral order as the Bid
 *   Comparison (D-053).
 *
 * Referred Candidates' D-030 Referral Fee line joins with the Referral side.
 */

export type BidListCandidate = Pick<CandidateView, "id" | "businessName" | "outcome" | "notConsidered"> & {
  bid: { latest: Pick<BidVersionView, "id" | "amountCents" | "priceBasis" | "receivedOn"> } | null;
};

export interface BidListEntry {
  candidateId: string;
  /** The latest version of the Candidate's Bid when the list was prepared. */
  bidVersionId: string;
  businessName: string;
  /** Null only for a Bid of unit rates alone. */
  amountCents: number | null;
  priceBasis: PriceBasis;
  receivedOn: string;
}

export function prepareBidList(candidates: readonly BidListCandidate[]): BidListEntry[] {
  return candidates
    .filter((candidate) => candidate.outcome === "bid_received" && candidate.notConsidered === null)
    .flatMap((candidate) => (candidate.bid ? [{ candidate, bid: candidate.bid.latest }] : []))
    .sort((a, b) => byName(a.candidate, b.candidate))
    .map(({ candidate, bid }) => ({
      candidateId: candidate.id,
      bidVersionId: bid.id,
      businessName: candidate.businessName,
      amountCents: bid.amountCents,
      priceBasis: bid.priceBasis,
      receivedOn: bid.receivedOn,
    }));
}

/**
 * Whether a Bid Request's Bid List is flagged in the Workspace as ready, not yet
 * published (D-046): its latest version waits to be Published. While bidding is
 * reopened it waits for the next close instead.
 */
export function bidListAwaitsPublish(state: BidRequestState, latest: { published: unknown } | undefined): boolean {
  return state !== "open" && latest !== undefined && latest.published === null;
}
