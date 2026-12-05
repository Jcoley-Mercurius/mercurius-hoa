import { addCalendarDays, addCalendarYears, laterDate } from "@/lib/calendar-date";
import { formatCalendarDate } from "@/lib/format";
import { fiscalYearStartsOn } from "@/server/associations/fiscal-year";

/**
 * The disposal dates module (pure, no I/O): each record's earliest lawful
 * disposal date, shown in the Workspace for information only (D-089; L-25).
 * Nothing is ever deleted in the first release, so nothing reads these dates
 * to act on them.
 *
 * - A Bid is kept 1 year from the close of bidding (§ 720.303(4)(a)9). While
 *   bidding is open, or after it is reopened, the year hasn't started.
 * - Every other record is kept 7 years (§ 720.303(4)(a)), or the longer period
 *   the governing documents require, set on the Association record, from when
 *   it stops being current (L-25, a working reading needing legal review).
 *
 * When an Association document stops being current: the day it is replaced by
 * a new version, or the day after its natural end, whichever is later, and
 * never before the version was added:
 *
 * - An insurance policy ends with its expiry date. A renewal uploaded early
 *   doesn't end the old policy before it expires.
 * - A budget or financial report is for its fiscal year, and ends with it. A
 *   report added after its year ended counts from the day it was added.
 * - A director certificate ends when its director leaves the Board.
 * - Anything else (the governing documents, rules, retention rules and other
 *   documents) is current until it is replaced.
 */

/** § 720.303(4)(a): official records are kept at least 7 years. */
export const MINIMUM_RETENTION_YEARS = 7;

/** § 720.303(4)(a)9: Bids are kept 1 year. */
export const BID_RETENTION_YEARS = 1;

export type DisposalDate =
  /** The earliest day it may be disposed of: `years` after `from`. */
  | { kind: "on"; date: string; from: string; years: number; counts: "from_close_of_bidding" | "from_end_of_currency" }
  /** A Bid whose bidding hasn't closed: its year hasn't started. */
  | { kind: "after_bidding_closes"; years: number }
  /** A record still current: its years haven't started. */
  | { kind: "after_currency_ends"; years: number };

/** How long a record other than a Bid is kept: 7 years, or the governing documents' longer period. */
export function retentionYears(longerRetentionYears: number | null): number {
  return Math.max(MINIMUM_RETENTION_YEARS, longerRetentionYears ?? MINIMUM_RETENTION_YEARS);
}

/** A Bid's earliest disposal date, from the day bidding closed (YYYY-MM-DD), or null while it is open. */
export function bidDisposal(closedOn: string | null): DisposalDate {
  if (closedOn === null) return { kind: "after_bidding_closes", years: BID_RETENTION_YEARS };
  return {
    kind: "on",
    date: addCalendarYears(closedOn, BID_RETENTION_YEARS),
    from: closedOn,
    years: BID_RETENTION_YEARS,
    counts: "from_close_of_bidding",
  };
}

/** Any other record's earliest disposal date, from the day it stopped being current, or null while it is current. */
export function recordDisposal(stoppedBeingCurrentOn: string | null, longerRetentionYears: number | null): DisposalDate {
  const years = retentionYears(longerRetentionYears);
  if (stoppedBeingCurrentOn === null) return { kind: "after_currency_ends", years };
  return {
    kind: "on",
    date: addCalendarYears(stoppedBeingCurrentOn, years),
    from: stoppedBeingCurrentOn,
    years,
    counts: "from_end_of_currency",
  };
}

/** What decides when one version of an Association document stops being current. Dates are YYYY-MM-DD. */
export interface DocumentVersionCurrency {
  /** The day this version was added. */
  addedOn: string;
  /** The day the next version was added, or null for the latest version. */
  replacedOn: string | null;
  /** Insurance policies: the last day the policy covers. */
  expiresOn: string | null;
  /** Budgets and financial reports: the fiscal year it is for, and the month fiscal years start. */
  fiscalYear: { year: number; startMonth: number } | null;
  /** Director certificates: the last day the director served, once they have left. */
  directorLeftOn: string | null;
}

/** The first day a version is no longer current, or null while it is current with no end in sight. */
export function documentStopsBeingCurrentOn(facts: DocumentVersionCurrency): string | null {
  const ends = naturalEnd(facts);
  if (facts.replacedOn === null && ends === null) return null;
  return [facts.replacedOn, ends].reduce<string>((latest, date) => (date === null ? latest : laterDate(latest, date)), facts.addedOn);
}

/** The first day after the version's own end: its expiry, its fiscal year or its director's service. */
function naturalEnd({ expiresOn, fiscalYear, directorLeftOn }: DocumentVersionCurrency): string | null {
  if (expiresOn !== null) return addCalendarDays(expiresOn, 1);
  if (fiscalYear !== null) return fiscalYearStartsOn(fiscalYear.year + 1, fiscalYear.startMonth);
  if (directorLeftOn !== null) return addCalendarDays(directorLeftOn, 1);
  return null;
}

/** The Workspace's words for a disposal date, today being YYYY-MM-DD on the Association's calendar. */
export function describeDisposal(disposal: DisposalDate, today: string): string {
  const years = (count: number) => `${count} year${count === 1 ? "" : "s"}`;
  switch (disposal.kind) {
    case "after_bidding_closes":
      return `${years(disposal.years)} after bidding closes`;
    case "after_currency_ends":
      return `${years(disposal.years)} after it stops being current`;
    case "on":
      if (disposal.counts === "from_close_of_bidding") {
        return `${formatCalendarDate(disposal.date)}, ${years(disposal.years)} after bidding closed on ${formatCalendarDate(disposal.from)}`;
      }
      return `${formatCalendarDate(disposal.date)}, ${years(disposal.years)} after it ${disposal.from <= today ? "stopped" : "stops"} being current on ${formatCalendarDate(disposal.from)}`;
  }
}
