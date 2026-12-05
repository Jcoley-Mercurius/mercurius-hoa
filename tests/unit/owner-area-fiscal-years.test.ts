import { describe, expect, it } from "vitest";

import { arrangeFiscalYears } from "@/server/owner-area/fiscal-years";
import { isShown, lastDayShown } from "@/server/owner-area/visibility";

/**
 * Ticket 19: budgets and financial reports by fiscal year in the Owner Area
 * (D-098). The leading year first, then "Earlier years" back 7 years only, and
 * a proposed budget as "Proposed <year>" until the adopted one is posted.
 */

const year = (fiscalYear: number, proposed = false) => ({ fiscalYear, proposed, title: `${proposed ? "Proposed " : ""}${fiscalYear}` });
const years = (entries: { fiscalYear: number; adopted: { title: string } | null; proposed: { title: string } | null }[]) =>
  entries.map((entry) => [entry.fiscalYear, entry.adopted?.title ?? null, entry.proposed?.title ?? null]);

describe("the 7-year window", () => {
  it.each([
    ["a calendar year", 2019, 1, "2026-12-31"],
    ["a July year", 2019, 7, "2027-06-30"],
  ])("%s: fiscal year %i is shown through %s", (_case, fiscalYear, fiscalYearStartMonth, last) => {
    const item = { kind: "fiscal_year_document" as const, fiscalYear, fiscalYearStartMonth };
    expect(lastDayShown(item)).toBe(last);
    expect(isShown(item, last)).toBe(true);
  });

  it("is gone the day after", () => {
    expect(isShown({ kind: "fiscal_year_document", fiscalYear: 2019, fiscalYearStartMonth: 1 }, "2027-01-01")).toBe(false);
  });
});

describe("budgets", () => {
  const documents = [2016, 2018, 2019, 2020, 2024, 2025, 2026].map((y) => year(y));

  it("lead with the current fiscal year, then earlier years newest first, back 7 years only", () => {
    const { current, earlier } = arrangeFiscalYears("budgets", documents, "2026-11-16", 1);
    expect(years(current)).toEqual([[2026, "2026", null]]);
    expect(years(earlier)).toEqual([
      [2025, "2025", null],
      [2024, "2024", null],
      [2020, "2020", null],
      [2019, "2019", null],
    ]);
  });

  it("show the current year as not yet posted when its budget isn't", () => {
    const { current, earlier } = arrangeFiscalYears("budgets", documents, "2027-01-04", 1);
    expect(years(current)).toEqual([[2027, null, null]]);
    expect(earlier.map((entry) => entry.fiscalYear)).toEqual([2026, 2025, 2024, 2020]);
  });

  it("show next year's budget, proposed until the adopted one is posted", () => {
    const proposed = arrangeFiscalYears("budgets", [...documents, year(2027, true)], "2026-11-16", 1);
    expect(years(proposed.current)).toEqual([
      [2027, null, "Proposed 2027"],
      [2026, "2026", null],
    ]);
    const adopted = arrangeFiscalYears("budgets", [...documents, year(2027, true), year(2027)], "2026-12-10", 1);
    expect(years(adopted.current)).toEqual([
      [2027, "2027", null],
      [2026, "2026", null],
    ]);
  });
});

describe("financial reports", () => {
  it("lead with the preceding fiscal year, then earlier years back 7 years only", () => {
    const documents = [2018, 2019, 2024, 2025].map((y) => year(y));
    const { current, earlier } = arrangeFiscalYears("financial_reports", documents, "2026-11-16", 1);
    expect(years(current)).toEqual([[2025, "2025", null]]);
    expect(years(earlier)).toEqual([
      [2024, "2024", null],
      [2019, "2019", null],
    ]);
  });
});
