import { describe, expect, it } from "vitest";

import {
  annualEquivalentCents,
  futureMeetingWarning,
  selectionWarnings,
  isLate,
  possibleDuplicates,
  selectionCloseDate,
} from "@/server/bid-requests/bid-maths";
import type { PriceBasis } from "@/server/db/schema.generated";

/**
 * Bid maths: the annual equivalent, the late flag and the possible-duplicate flag
 * (D-043, D-052, D-108), and a Selection's future-meeting warning and close date
 * (D-045, D-149).
 */

describe("annualEquivalentCents", () => {
  it.each<[string, number | null, PriceBasis, number | null]>([
    ["per year, as it is", 58_800_00, "per_year", 58_800_00],
    ["per month, times 12", 4_900_00, "per_month", 58_800_00],
    ["per month with cents", 4_912_34, "per_month", 58_948_08],
    ["one-time: none", 12_500_00, "one_time", null],
    ["unit rates with a figure: none", 65_00, "unit_rates", null],
    ["unit rates with no figure: none", null, "unit_rates", null],
  ])("%s", (_case, amount, basis, annual) => {
    expect(annualEquivalentCents(amount, basis)).toBe(annual);
  });
});

describe("isLate", () => {
  it.each([
    ["the day before the due date", "2026-11-14", false],
    ["on the due date", "2026-11-15", false],
    ["the day after", "2026-11-16", true],
    ["a month after, across a year end", "2027-01-02", true],
  ])("received %s: late %s", (_case, receivedOn, late) => {
    expect(isLate(receivedOn, "2026-11-15")).toBe(late);
  });

  it("compares calendar dates across a month and a year", () => {
    expect(isLate("2027-01-01", "2026-12-31")).toBe(true);
    expect(isLate("2026-09-30", "2026-10-01")).toBe(false);
  });
});

describe("possibleDuplicates", () => {
  it.each<[string, { version: number; receivedOn: string }[], [number, number | null][]]>([
    ["one version: no flag", [{ version: 1, receivedOn: "2026-11-04" }], [[1, null]]],
    [
      "a revision received on a later day: no flag",
      [
        { version: 1, receivedOn: "2026-11-04" },
        { version: 2, receivedOn: "2026-11-10" },
      ],
      [
        [1, null],
        [2, null],
      ],
    ],
    [
      "two received the same day: the later is flagged against the earlier",
      [
        { version: 1, receivedOn: "2026-11-04" },
        { version: 2, receivedOn: "2026-11-04" },
      ],
      [
        [1, null],
        [2, 1],
      ],
    ],
    [
      "three the same day: each later one points at the first",
      [
        { version: 3, receivedOn: "2026-11-04" },
        { version: 1, receivedOn: "2026-11-04" },
        { version: 2, receivedOn: "2026-11-04" },
      ],
      [
        [1, null],
        [2, 1],
        [3, 1],
      ],
    ],
    [
      "a same-day pair after a different day",
      [
        { version: 1, receivedOn: "2026-11-01" },
        { version: 2, receivedOn: "2026-11-04" },
        { version: 3, receivedOn: "2026-11-04" },
      ],
      [
        [1, null],
        [2, null],
        [3, 2],
      ],
    ],
  ])("%s", (_case, versions, flags) => {
    expect([...possibleDuplicates(versions)].sort(([a], [b]) => a - b)).toEqual(flags);
  });
});

describe("futureMeetingWarning", () => {
  it.each([
    ["a meeting last week: none", "2026-12-01", null],
    ["a meeting today: none", "2026-12-07", null],
    ["a meeting tomorrow: warned", "2026-12-08", "This meeting is in the future"],
    ["a meeting next year: warned", "2027-01-04", "This meeting is in the future"],
  ])("%s", (_case, meetingOn, warning) => {
    expect(futureMeetingWarning(meetingOn, "2026-12-07")).toBe(warning);
  });
});

describe("selectionWarnings", () => {
  const future = "This meeting is in the future";
  const notConsidered = "This Candidate was marked Not considered, so its Bid isn't in the Bid Comparison or the Bid List";
  it.each([
    ["a past meeting, a considered Candidate: none", "2026-12-01", false, []],
    ["a future meeting: warned of it", "2026-12-14", false, [future]],
    ["a Candidate marked Not considered: warned of it", "2026-12-01", true, [notConsidered]],
    ["both: warned of each", "2026-12-14", true, [future, notConsidered]],
  ])("%s", (_case, meetingOn, marked, warnings) => {
    expect(selectionWarnings(meetingOn, "2026-12-07", marked)).toEqual(warnings);
  });
});

describe("selectionCloseDate", () => {
  it.each([
    ["a past meeting: its date", "2026-12-01", "2026-12-01"],
    ["a meeting today: today", "2026-12-07", "2026-12-07"],
    ["a future meeting: today, since bidding can't close in the future", "2026-12-14", "2026-12-07"],
  ])("%s", (_case, meetingOn, closedOn) => {
    expect(selectionCloseDate(meetingOn, "2026-12-07")).toBe(closedOn);
  });
});
