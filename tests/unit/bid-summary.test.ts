import { describe, expect, it } from "vitest";

import { bidSummaries, needsBidSummary, type BidSummaryInput } from "@/server/bid-requests/bid-summary";

/** Bid Summaries of a condominium's Bids over $500 (D-261, D-278; § 718.111(12)(g)2.g). */

describe("needsBidSummary", () => {
  it.each([
    // B10: "exceed $500", so exactly $500.00 gets none and $500.01 gets one.
    ["one-time $500.00", 500_00, "one_time", false],
    ["one-time $500.01", 500_01, "one_time", true],
    ["yearly $500.00", 500_00, "per_year", false],
    ["yearly $500.01", 500_01, "per_year", true],
    // A monthly price is measured by its annual equivalent.
    ["monthly $41.66, $499.92 a year", 41_66, "per_month", false],
    ["monthly $41.67, $500.04 a year", 41_67, "per_month", true],
    // Unit rates can't be shown to come to $500 or less.
    ["unit rates alone", null, "unit_rates", true],
    ["unit rates with a $45.00 amount", 45_00, "unit_rates", true],
  ] as const)("%s: %s", (_case, amountCents, priceBasis, expected) => {
    expect(needsBidSummary({ amountCents, priceBasis })).toBe(expected);
  });
});

describe("bidSummaries", () => {
  const bid = (overrides: Partial<BidSummaryInput>): BidSummaryInput => ({
    candidateId: "c1",
    businessName: "Coastal Pool Decks",
    amountCents: 38_500_00,
    priceBasis: "one_time",
    termMonths: null,
    startOn: "2027-03-01",
    receivedOn: "2027-02-10",
    marks: [],
    ...overrides,
  });

  it("summarises only the Bids over $500, in the Bid List's order (B10)", () => {
    const summaries = bidSummaries([
      bid({ candidateId: "a", businessName: "A-1 Handyman", amountCents: 500_00 }),
      bid({ candidateId: "b", businessName: "Bayside Repairs", amountCents: 500_01 }),
      bid({ candidateId: "c", businessName: "Coastal Pool Decks" }),
    ]);
    expect(summaries.map((summary) => summary.businessName)).toEqual(["Bayside Repairs", "Coastal Pool Decks"]);
  });

  it("gives the D-052 fields, with the Scope Lines included and excluded and nothing else", () => {
    const [summary] = bidSummaries([
      bid({
        amountCents: 3_200_00,
        priceBasis: "per_month",
        termMonths: 24,
        marks: [
          { description: "Pressure washing", mark: "included" },
          { description: "Crack repair", mark: "extra_cost" },
          { description: "Sealing", mark: "included" },
          { description: "Furniture removal", mark: "excluded" },
          { description: "Permit fees", mark: "not_stated" },
        ],
      }),
    ]);
    expect(summary).toEqual({
      candidateId: "c1",
      businessName: "Coastal Pool Decks",
      amountCents: 3_200_00,
      priceBasis: "per_month",
      annualEquivalentCents: 38_400_00,
      termMonths: 24,
      startOn: "2027-03-01",
      receivedOn: "2027-02-10",
      included: ["Pressure washing", "Sealing"],
      excluded: ["Furniture removal"],
    });
  });

  it("is empty when no Bid is over $500", () => {
    expect(bidSummaries([bid({ amountCents: 120_00 })])).toEqual([]);
  });
});
