import { describe, expect, it } from "vitest";

import { describeCompetitiveBidsFigure } from "@/lib/bid-requests";
import { competitiveBidsFigureForBoard } from "@/server/board-packets/packet";
import { competitiveBidsFigure } from "@/server/bid-requests/competitive-bids";

/**
 * The figure shown beside "competitive Bids required?" (D-042, L-4): 10% of the
 * budget for Chapter 720 (§ 720.3055(1)), 5% for a condominium (§ 718.3026(1), D-263).
 */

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
  ])("%s: fiscal year %i", (_when, now, startMonth, fiscalYear, thresholdCents) => {
    expect(
      competitiveBidsFigure({ budgets, now, fiscalYearStartMonth: startMonth, timeZone: EASTERN, governingChapter: "720" }),
    ).toMatchObject({ fiscalYear, thresholdCents });
  });

  it("gives no figure when the current fiscal year has no budget on file", () => {
    expect(
      competitiveBidsFigure({
        budgets,
        now: new Date("2028-03-01T12:00:00Z"),
        fiscalYearStartMonth: 1,
        timeZone: EASTERN,
        governingChapter: "720",
      }),
    ).toEqual({ fiscalYear: 2028, governingChapter: "720", percent: 10, budgetCents: null, thresholdCents: null });
  });

  it.each([
    [1_00, 10],
    [1_05, 11],
    [1_04, 10],
    [0, 0],
  ])("10%% of %i cents is %i cents, to the nearest cent", (amountCents, tenPercentCents) => {
    expect(figure("720", amountCents).thresholdCents).toBe(tenPercentCents);
  });

  it.each([
    [1_00, 5],
    [1_10, 6],
    [1_09, 5],
    [0, 0],
  ])("5%% of %i cents is %i cents, to the nearest cent, for a condominium", (amountCents, fivePercentCents) => {
    expect(figure("718", amountCents).thresholdCents).toBe(fivePercentCents);
  });

  it("is 10% for Chapter 720 and 5% for a condominium (D-263)", () => {
    expect(figure("720", 720_000_00)).toMatchObject({ percent: 10, thresholdCents: 72_000_00 });
    // Mangrove Point: 5% of $720,000 is $36,000.
    expect(figure("718", 720_000_00)).toMatchObject({ percent: 5, thresholdCents: 36_000_00 });
  });
});

describe("the figure as shown", () => {
  it("reads 10% and § 720.3055(1) for Chapter 720, with no condominium exceptions", () => {
    const text = describeCompetitiveBidsFigure(figure("720", 412_000_00));
    expect(text).toBe(
      "10% of the fiscal year 2026 budget, including reserves ($412,000), is $41,200. A contract that requires payment " +
        "above 10% of the budget needs competitive Bids (§ 720.3055(1)). Whether that is measured per year or over the " +
        "whole contract is an open legal question, so the answer is yours; the app never checks it.",
    );
    expect(competitiveBidsFigureForBoard(figure("720", 412_000_00))).not.toContain("718");
  });

  it("reads 5% and § 718.3026(1) for a condominium, with the § 718.3026(2) exceptions as help", () => {
    const text = describeCompetitiveBidsFigure(figure("718", 720_000_00));
    expect(text).toContain(
      "5% of the fiscal year 2026 budget, including reserves ($720,000), is $36,000. A contract that requires payment " +
        "above 5% of the budget needs competitive Bids (§ 718.3026(1)).",
    );
    expect(text).toContain("the app never checks it.");
    expect(text).toContain("in an emergency");
    expect(text).toContain("only one source of supply within the county (§ 718.3026(2))");
    expect(text).not.toContain("10%");

    const board = competitiveBidsFigureForBoard(figure("718", 720_000_00));
    expect(board).toContain("is $36,000.");
    expect(board).toContain("(§ 718.3026(2))");
  });

  it("names the condominium's 5% when no budget is on file", () => {
    expect(describeCompetitiveBidsFigure(figure("718", null))).toMatch(
      /^No budget is recorded for fiscal year 2026, so the 5% figure can't be shown\./,
    );
    expect(competitiveBidsFigureForBoard(figure("718", null))).toMatch(/so the 5% figure isn't shown\./);
  });
});

function figure(governingChapter: "720" | "718", amountCents: number | null) {
  return competitiveBidsFigure({
    budgets: amountCents === null ? [] : [{ fiscalYear: 2026, amountCents }],
    now: new Date("2026-11-16T19:00:00Z"),
    fiscalYearStartMonth: 1,
    timeZone: EASTERN,
    governingChapter,
  });
}
