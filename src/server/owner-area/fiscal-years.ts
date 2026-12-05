import { fiscalYearOfDate } from "@/server/associations/fiscal-year";
import { isShown } from "./visibility";

/**
 * Budgets and financial reports by fiscal year in the Owner Area (D-098), pure.
 * Each fiscal year's budget or report is its own document. Owners see the
 * section's leading year first, then "Earlier years", newest first, back to 7
 * years before the current fiscal year (the visibility rule); older ones stay
 * in the Workspace.
 *
 * - Budgets lead with the current fiscal year, and any later year already
 *   posted (a budget adopted ahead of its year).
 * - Financial reports lead with the year before the current one: the latest
 *   year that can have a report.
 * - A proposed budget shows as "Proposed <year>" until that year's adopted
 *   budget is posted; then only the adopted one shows.
 */

export interface FiscalYearDocument {
  fiscalYear: number;
  proposed: boolean;
}

export interface FiscalYearEntry<T> {
  fiscalYear: number;
  /** The adopted budget or the financial report, if posted. */
  adopted: T | null;
  /** A proposed budget, shown only while the adopted one isn't posted. */
  proposed: T | null;
}

export interface ArrangedFiscalYears<T> {
  /** The leading year, always, even with nothing posted, then any later year that has something. Newest first. */
  current: FiscalYearEntry<T>[];
  /** Earlier years with something posted, newest first, back to EARLIER_YEARS_SHOWN years. */
  earlier: FiscalYearEntry<T>[];
}

/** The year a section leads with: the current fiscal year's budget, the preceding year's report. */
export function leadingFiscalYear(section: "budgets" | "financial_reports", currentFiscalYear: number): number {
  return section === "budgets" ? currentFiscalYear : currentFiscalYear - 1;
}

/** Arranges a section's posted documents for owners on a day (YYYY-MM-DD, the Association's calendar). */
export function arrangeFiscalYears<T extends FiscalYearDocument>(
  section: "budgets" | "financial_reports",
  documents: readonly T[],
  today: string,
  fiscalYearStartMonth: number,
): ArrangedFiscalYears<T> {
  const leading = leadingFiscalYear(section, fiscalYearOfDate(today, fiscalYearStartMonth));
  const shown = documents.filter((document) =>
    isShown({ kind: "fiscal_year_document", fiscalYear: document.fiscalYear, fiscalYearStartMonth }, today),
  );
  const years = new Set([leading, ...shown.map((document) => document.fiscalYear)]);

  const entries = [...years]
    .toSorted((a, b) => b - a)
    .map((fiscalYear): FiscalYearEntry<T> => {
      const inYear = shown.filter((document) => document.fiscalYear === fiscalYear);
      const adopted = inYear.find((document) => !document.proposed) ?? null;
      const proposed = adopted ? null : (inYear.find((document) => document.proposed) ?? null);
      return { fiscalYear, adopted, proposed };
    });
  return {
    current: entries.filter((entry) => entry.fiscalYear >= leading),
    earlier: entries.filter((entry) => entry.fiscalYear < leading),
  };
}
