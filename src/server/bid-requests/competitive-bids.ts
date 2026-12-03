import { fiscalYearOf } from "@/server/associations/fiscal-year";

/**
 * The figure shown beside "competitive Bids required?" (D-042). Work that
 * "requires payment by the association that exceeds 10 percent of the total
 * annual budget of the association, including reserves" needs competitive Bids
 * (§ 720.3055(1), statutory requirement). Whether that is measured per year or on
 * the whole contract is unresolved (L-4), so the figure is only shown: the
 * Manager answers, and the app never enforces it. Pure.
 */

export interface CompetitiveBidsFigure {
  /** The fiscal year "now" falls in, in the Association's time zone. */
  fiscalYear: number;
  /** That year's budget, including reserves, as last recorded; null if none is on file. */
  budgetCents: number | null;
  /** 10% of it, to the nearest cent; null with no budget. */
  tenPercentCents: number | null;
}

export function competitiveBidsFigure({
  budgets,
  now,
  fiscalYearStartMonth,
  timeZone,
}: {
  /** The latest figure recorded for each fiscal year. */
  budgets: readonly { fiscalYear: number; amountCents: number }[];
  now: Date;
  fiscalYearStartMonth: number;
  timeZone: string;
}): CompetitiveBidsFigure {
  const fiscalYear = fiscalYearOf(now, fiscalYearStartMonth, timeZone);
  const budget = budgets.find((figure) => figure.fiscalYear === fiscalYear);
  if (!budget) return { fiscalYear, budgetCents: null, tenPercentCents: null };
  return { fiscalYear, budgetCents: budget.amountCents, tenPercentCents: Math.round(budget.amountCents / 10) };
}
