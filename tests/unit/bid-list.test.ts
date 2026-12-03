import { describe, expect, it } from "vitest";

import { biddingPastDue } from "@/server/bid-requests/bid-maths";
import { prepareBidList, type BidListCandidate } from "@/server/bid-requests/bid-list";

/**
 * Ticket 10: Bid List preparation (D-009, D-043, D-046, D-110). The Bid List
 * holds the latest version of each Candidate's Bid, alphabetical, and leaves out
 * every Candidate without a Bid and every declined, no-response and Not
 * considered one, even when it has a Bid on record.
 */

let ids = 0;
function candidate(
  businessName: string,
  overrides: Partial<Omit<BidListCandidate, "bid">> & { bid?: Partial<NonNullable<BidListCandidate["bid"]>["latest"]> | null } = {},
): BidListCandidate {
  const id = `candidate-${++ids}`;
  const { bid, ...rest } = overrides;
  return {
    id,
    businessName,
    outcome: bid === null ? "awaiting" : "bid_received",
    notConsidered: null,
    bid:
      bid === null
        ? null
        : {
            latest: {
              id: `${id}-bid`,
              amountCents: 50_000_00,
              priceBasis: "per_year",
              receivedOn: "2026-11-10",
              ...bid,
            },
          },
    ...rest,
  };
}

const names = (candidates: BidListCandidate[]) => prepareBidList(candidates).map((entry) => entry.businessName);

describe("Bid List preparation", () => {
  it("lists each Candidate with a Bid received: its latest version's Vendor, amount and date received", () => {
    const gulfline = candidate("Gulfline Grounds LLC", {
      bid: { id: "gulfline-v2", amountCents: 4_750_00, priceBasis: "per_month", receivedOn: "2026-11-12" },
    });
    expect(prepareBidList([gulfline])).toEqual([
      {
        candidateId: gulfline.id,
        bidVersionId: "gulfline-v2",
        businessName: "Gulfline Grounds LLC",
        amountCents: 4_750_00,
        priceBasis: "per_month",
        receivedOn: "2026-11-12",
      },
    ]);
  });

  it("keeps a Bid of unit rates alone, which names no amount", () => {
    const [entry] = prepareBidList([candidate("Rate Card Co.", { bid: { amountCents: null, priceBasis: "unit_rates" } })]);
    expect(entry).toMatchObject({ amountCents: null, priceBasis: "unit_rates" });
  });

  it("lists Vendors alphabetically, whatever their price or the order they were added", () => {
    expect(
      names([
        candidate("Sunrise Lawn", { bid: { amountCents: 40_000_00 } }),
        candidate("acme Grounds", { bid: { amountCents: 90_000_00 } }),
        candidate("Évora Landscaping"),
        candidate("Lot 10 Mowing"),
        candidate("Lot 2 Mowing"),
      ]),
    ).toEqual(["acme Grounds", "Évora Landscaping", "Lot 2 Mowing", "Lot 10 Mowing", "Sunrise Lawn"]);
  });

  describe("leaves out", () => {
    const bidder = candidate("Bayside Turf");

    it("a Candidate without a Bid", () => {
      expect(names([bidder, candidate("Still Awaiting Co.", { bid: null })])).toEqual(["Bayside Turf"]);
    });

    it("a declined Candidate, even with a Bid on record", () => {
      expect(names([bidder, candidate("Declined Co.", { outcome: "declined" })])).toEqual(["Bayside Turf"]);
      expect(names([bidder, candidate("Declined Without Bid", { outcome: "declined", bid: null })])).toEqual([
        "Bayside Turf",
      ]);
    });

    it("a no-response Candidate, even with a Bid on record", () => {
      expect(names([bidder, candidate("Silent Co.", { outcome: "no_response" })])).toEqual(["Bayside Turf"]);
      expect(names([bidder, candidate("Silent Without Bid", { outcome: "no_response", bid: null })])).toEqual([
        "Bayside Turf",
      ]);
    });

    it("a Not considered Candidate, even with a Bid received", () => {
      const notConsidered = { at: new Date("2026-11-11T15:00:00Z"), reason: "Not licensed in Lee County" };
      expect(names([bidder, candidate("Unlicensed Co.", { notConsidered })])).toEqual(["Bayside Turf"]);
    });

    it("everyone, when no Candidate has a Bid that counts", () => {
      expect(prepareBidList([candidate("Declined Co.", { outcome: "declined" }), candidate("Awaiting", { bid: null })])).toEqual(
        [],
      );
    });
  });
});

describe("the prompt to close bidding (D-044)", () => {
  it.each([
    ["2026-11-14", false],
    ["2026-11-15", false],
    ["2026-11-16", true],
  ])("on %s, with Bids due 2026-11-15, is shown: %s", (today, shown) => {
    expect(biddingPastDue("open", "2026-11-15", today)).toBe(shown);
  });

  it("is never shown once bidding is closed or the Bid Request is Cancelled", () => {
    expect(biddingPastDue("bidding_closed", "2026-11-15", "2026-12-01")).toBe(false);
    expect(biddingPastDue("cancelled", "2026-11-15", "2026-12-01")).toBe(false);
  });
});
