import { describe, expect, it } from "vitest";

import { formatDollars, parseDollars } from "@/lib/money";
import {
  financialReportDueOn,
  fiscalYearEndsOn,
  fiscalYearMonths,
  fiscalYearOf,
  fiscalYearOfDate,
  fiscalYearStartsOn,
} from "@/server/associations/fiscal-year";
import { parcelCountNotes } from "@/server/associations/parcel-count";

const EASTERN = "America/New_York";
const CENTRAL = "America/Chicago";

describe("fiscal year", () => {
  it.each([
    // A calendar fiscal year.
    ["2026-07-20T18:00:00Z", 1, EASTERN, 2026],
    // Just after midnight on 1 January in UTC is still 31 December in Florida.
    ["2026-01-01T03:00:00Z", 1, EASTERN, 2025],
    ["2026-01-01T05:00:00Z", 1, EASTERN, 2026],
    ["2026-01-01T05:30:00Z", 1, CENTRAL, 2025],
    // A July fiscal year is named by the year it starts in.
    ["2026-06-30T12:00:00Z", 7, EASTERN, 2025],
    ["2026-07-01T12:00:00Z", 7, EASTERN, 2026],
    ["2027-03-01T12:00:00Z", 7, EASTERN, 2026],
  ] as const)("%s with month %i first in %s is fiscal year %i", (instant, startMonth, zone, year) => {
    expect(fiscalYearOf(new Date(instant), startMonth, zone)).toBe(year);
  });

  it.each([
    [2026, 1, "January to December 2026"],
    [2026, 7, "July 2026 to June 2027"],
    [2026, 10, "October 2026 to September 2027"],
  ])("fiscal year %i starting in month %i runs %s", (year, startMonth, months) => {
    expect(fiscalYearMonths(year, startMonth)).toBe(months);
  });
});

describe("parcel-count notes (D-070)", () => {
  it.each([
    ["no counts at all", null, null, []],
    ["120 declared, no Roster yet", 120, null, []],
    ["the counts agree", 120, 120, []],
    ["the counts differ", 120, 118, [{ kind: "roster_differs", declared: 120, onRoster: 118 }]],
    ["under 100 declared", 80, null, [{ kind: "website_voluntary", parcels: 80, source: "declared" }]],
    ["exactly 100 declared", 100, null, []],
    ["under 100 on the Roster, none declared", null, 99, [{ kind: "website_voluntary", parcels: 99, source: "roster" }]],
    [
      "under 100 declared and differing",
      90,
      104,
      [
        { kind: "roster_differs", declared: 90, onRoster: 104 },
        { kind: "website_voluntary", parcels: 90, source: "declared" },
      ],
    ],
  ] as const)("%s", (_label, declared, onRoster, notes) => {
    expect(parcelCountNotes({ declared, onRoster })).toEqual(notes);
  });
});

describe("dollar amounts", () => {
  it.each([
    ["412000", 412_000_00],
    ["412,000", 412_000_00],
    ["$412,000", 412_000_00],
    ["$ 1,234,567.8", 1_234_567_80],
    [" 58800.25 ", 58_800_25],
    ["0", 0],
    ["12,34", null],
    ["-5", null],
    ["1.234", null],
    ["", null],
    ["four hundred", null],
  ])("%j → %j cents", (text, cents) => {
    expect(parseDollars(text)).toBe(cents);
  });

  it.each([
    [412_000_00, "$412,000"],
    [58_800_25, "$58,800.25"],
    [5, "$0.05"],
  ])("%i cents reads %s", (cents, text) => {
    expect(formatDollars(cents)).toBe(text);
  });
});

describe("financial report due date (§ 720.303(7); D-094)", () => {
  it.each([
    ["90 days after a calendar year", 2025, 1, null, "2026-03-31"],
    ["90 days after a leap-year end", 2027, 1, null, "2028-03-30"],
    ["90 days after a July year", 2025, 7, null, "2026-09-28"],
    ["the bylaws' date after the year ends", 2025, 1, { month: 5, day: 1 }, "2026-05-01"],
    ["the bylaws' date later in the year the July year ends", 2025, 7, { month: 9, day: 30 }, "2026-09-30"],
    ["the bylaws' date falling before the year ends: the next one", 2025, 7, { month: 3, day: 1 }, "2027-03-01"],
  ] as const)("%s: fiscal year %i is due %s", (_case, year, startMonth, bylaws, due) => {
    expect(financialReportDueOn(year, startMonth, bylaws)).toBe(due);
  });

  it("knows each fiscal year's first and last day", () => {
    expect([fiscalYearStartsOn(2026, 7), fiscalYearEndsOn(2026, 7)]).toEqual(["2026-07-01", "2027-06-30"]);
    expect([fiscalYearStartsOn(2026, 1), fiscalYearEndsOn(2026, 1)]).toEqual(["2026-01-01", "2026-12-31"]);
    expect(fiscalYearOfDate("2026-06-30", 7)).toBe(2025);
  });
});
