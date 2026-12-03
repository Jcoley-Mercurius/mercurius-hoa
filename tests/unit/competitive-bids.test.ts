import { describe, expect, it } from "vitest";

import { competitiveBidsFigure } from "@/server/bid-requests/competitive-bids";

/** The 10% figure shown beside "competitive Bids required?" (D-042, § 720.3055(1), L-4). */

const EASTERN = "America/New_York";
const budgets = [
  { fiscalYear: 2026, amountCents: 412_000_00 },
  { fiscalYear: 2027, amountCents: 430_000_00 },
];

describe("competitiveBidsFigure", () => {
  it.each([
    // A calendar fiscal year: the year changes at local midnight on 1 January, not at UTC midnight.
    ["31 December, 11:30 pm Eastern", new Date("2027-01-01T04:30:00Z"), 1, 2026, 41_200_00],
    ["1 January, 12:00 am Eastern", new Date("2027-01-01T05:00:00Z"), 1, 2027, 43_000_00],
    // A fiscal year starting in July is named by the year it starts in.
    ["June 2027, July start", new Date("2027-06-30T16:00:00Z"), 7, 2026, 41_200_00],
    ["July 2027, July start", new Date("2027-07-01T16:00:00Z"), 7, 2027, 43_000_00],
  ])("%s: fiscal year %i", (_when, now, startMonth, fiscalYear, tenPercentCents) => {
    expect(competitiveBidsFigure({ budgets, now, fiscalYearStartMonth: startMonth, timeZone: EASTERN })).toMatchObject({
      fiscalYear,
      tenPercentCents,
    });
  });

  it("gives no figure when the current fiscal year has no budget on file", () => {
    expect(
      competitiveBidsFigure({ budgets, now: new Date("2028-03-01T12:00:00Z"), fiscalYearStartMonth: 1, timeZone: EASTERN }),
    ).toEqual({ fiscalYear: 2028, budgetCents: null, tenPercentCents: null });
  });

  it.each([
    [1_00, 10],
    [1_05, 11],
    [1_04, 10],
    [0, 0],
  ])("10%% of %i cents is %i cents, to the nearest cent", (amountCents, tenPercentCents) => {
    expect(
      competitiveBidsFigure({
        budgets: [{ fiscalYear: 2026, amountCents }],
        now: new Date("2026-11-16T19:00:00Z"),
        fiscalYearStartMonth: 1,
        timeZone: EASTERN,
      }).tenPercentCents,
    ).toBe(tenPercentCents);
  });
});
