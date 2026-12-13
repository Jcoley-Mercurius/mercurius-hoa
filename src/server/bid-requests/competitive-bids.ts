import { fiscalYearOf } from "@/server/associations/fiscal-year";
import type { GoverningChapter } from "@/server/associations/governing-chapter";

/**
 * The figure shown beside "competitive Bids required?" (D-042, D-263). Work that
 * requires payment by the association above a share of "the total annual budget
 * of the association, including reserves" needs competitive Bids: 10% for a
 * Chapter 720 Association (§ 720.3055(1)) and 5% for a condominium
 * (§ 718.3026(1)), both statutory requirements. Whether that is measured per year
 * or on the whole contract is unresolved (L-4, extended to condominiums), so the
 * figure is only shown: the Manager answers, and the app never enforces it. Pure.
 */

export interface CompetitiveBidsFigure {
  /** The fiscal year "now" falls in, in the Association's time zone. */
  fiscalYear: number;
  governingChapter: GoverningChapter;
  /** The share of the budget: 10 for Chapter 720, 5 for a condominium. */
  percent: number;
  /** That year's budget, including reserves, as last recorded; null if none is on file. */
  budgetCents: number | null;
  /** The percent of it, to the nearest cent; null with no budget. */
  thresholdCents: number | null;
}

/** The share of the budget above which competitive Bids are needed, by chapter. */
export function competitiveBidsPercent(governingChapter: GoverningChapter): number {
  return governingChapter === "718" ? 5 : 10;
}

export function competitiveBidsFigure({
  budgets,
  now,
  fiscalYearStartMonth,
  timeZone,
  governingChapter,
}: {
  /** The latest figure recorded for each fiscal year. */
  budgets: readonly { fiscalYear: number; amountCents: number }[];
  now: Date;
  fiscalYearStartMonth: number;
  timeZone: string;
  governingChapter: GoverningChapter;
}): CompetitiveBidsFigure {
  const fiscalYear = fiscalYearOf(now, fiscalYearStartMonth, timeZone);
  const percent = competitiveBidsPercent(governingChapter);
  const budget = budgets.find((figure) => figure.fiscalYear === fiscalYear);
  if (!budget) return { fiscalYear, governingChapter, percent, budgetCents: null, thresholdCents: null };
  return {
    fiscalYear,
    governingChapter,
    percent,
    budgetCents: budget.amountCents,
    thresholdCents: Math.round((budget.amountCents * percent) / 100),
  };
}
