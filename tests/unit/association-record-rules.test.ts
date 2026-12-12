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
    [
      "under 100 declared",
      80,
      null,
      [{ kind: "website_voluntary", reasons: ["under_100_parcels"], count: 80, source: "declared" }],
    ],
    ["exactly 100 declared", 100, null, []],
    [
      "under 100 on the Roster, none declared",
      null,
      99,
      [{ kind: "website_voluntary", reasons: ["under_100_parcels"], count: 99, source: "roster" }],
    ],
    [
      "under 100 declared and differing",
      90,
      104,
      [
        { kind: "roster_differs", declared: 90, onRoster: 104 },
        { kind: "website_voluntary", reasons: ["under_100_parcels"], count: 90, source: "declared" },
      ],
    ],
  ] as const)("Chapter 720: %s", (_label, declared, onRoster, notes) => {
    expect(parcelCountNotes({ governingChapter: "720", containsTimeshareUnits: false, declared, onRoster })).toEqual(notes);
  });
});

// The boundary cases in docs/product/chapter-718-proposal.md (D-258, D-259, D-271).
describe("the website-voluntary note follows the governing chapter", () => {
  const notesFor = (
    governingChapter: "720" | "718",
    { declared, onRoster = null, timeshare = false }: { declared: number | null; onRoster?: number | null; timeshare?: boolean },
  ) => parcelCountNotes({ governingChapter, containsTimeshareUnits: timeshare, declared, onRoster });

  it("B1: a condominium of 24 units declared, no timeshare units, gets the note: under 25 units", () => {
    expect(notesFor("718", { declared: 24 })).toEqual([
      { kind: "website_voluntary", reasons: ["under_25_units"], count: 24, source: "declared" },
    ]);
  });

  it("B2: a condominium of 25 units declared, no timeshare units, gets no note", () => {
    expect(notesFor("718", { declared: 25 })).toEqual([]);
  });

  it("B3: a condominium of 60 units with timeshare units gets the note at any size: contains timeshare units", () => {
    expect(notesFor("718", { declared: 60, timeshare: true })).toEqual([
      { kind: "website_voluntary", reasons: ["contains_timeshare_units"], count: 60, source: "declared" },
    ]);
  });

  it("B4: Chapter 720 with 99 parcels declared gets the note: under 100 parcels", () => {
    expect(notesFor("720", { declared: 99 })).toEqual([
      { kind: "website_voluntary", reasons: ["under_100_parcels"], count: 99, source: "declared" },
    ]);
  });

  it("B5: Chapter 720 with 100 parcels declared gets no note", () => {
    expect(notesFor("720", { declared: 100 })).toEqual([]);
  });

  it("B6: a condominium of 25 declared and 24 on the Roster shows the mismatch and no note, as the declared count drives it", () => {
    expect(notesFor("718", { declared: 25, onRoster: 24 })).toEqual([
      { kind: "roster_differs", declared: 25, onRoster: 24 },
    ]);
  });

  it("B7: a condominium with no count declared and 24 on the Roster gets the note from the Roster count", () => {
    expect(notesFor("718", { declared: null, onRoster: 24 })).toEqual([
      { kind: "website_voluntary", reasons: ["under_25_units"], count: 24, source: "roster" },
    ]);
  });

  it("gives both reasons for a small condominium with timeshare units", () => {
    expect(notesFor("718", { declared: 12, timeshare: true })).toEqual([
      { kind: "website_voluntary", reasons: ["under_25_units", "contains_timeshare_units"], count: 12, source: "declared" },
    ]);
  });

  it("shows the timeshare note before any count is known", () => {
    expect(notesFor("718", { declared: null, timeshare: true })).toEqual([
      { kind: "website_voluntary", reasons: ["contains_timeshare_units"], count: null, source: null },
    ]);
  });

  it("keeps Chapter 720's threshold for a homeowners' association between 25 and 99 parcels", () => {
    expect(notesFor("720", { declared: 60 })).toEqual([
      { kind: "website_voluntary", reasons: ["under_100_parcels"], count: 60, source: "declared" },
    ]);
  });

  it("ignores a timeshare flag on a Chapter 720 Association", () => {
    expect(notesFor("720", { declared: 120, timeshare: true })).toEqual([]);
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
