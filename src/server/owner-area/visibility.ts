/**
 * The Owner Area visibility rule module (pure, no I/O): whether a posted item is
 * shown today. It works in calendar dates (YYYY-MM-DD) on the Association's own
 * calendar (D-069); the caller reads "today" in the Association's time zone.
 *
 * - A Notice is shown for 12 months after its meeting, and a withdrawn one until
 *   the meeting date (D-081). The Notices Page and the meeting's posted
 *   documents in the Owner Area share these windows (D-080).
 * - A Published Bid List is shown for 12 months after the close of bidding whose
 *   Bids it lists (D-046; § 720.303(4)(b)1.e, "bids received … within the past
 *   year"). It is shown from its Publish; this rule only says when it leaves.
 * - A budget or financial report is shown while its fiscal year is no more than
 *   7 years before the current one (D-098): through the last day of the seventh
 *   fiscal year after its own. A product choice, matching the 7 years the
 *   official records are kept (§ 720.303(4)).
 *
 * Replaced documents show only their current version, and a director's
 * certificates leave when the director stops serving (D-087, D-093); the
 * document queries apply those. A later ticket adds Contracts.
 */

import { fiscalYearEndsOn } from "@/server/associations/fiscal-year";

export type PostedItem =
  | {
      kind: "notice";
      /** The meeting's date, YYYY-MM-DD. */
      meetingDate: string;
      withdrawn: boolean;
    }
  | {
      kind: "bid_list";
      /** The close date of the Published version shown, YYYY-MM-DD. */
      closedOn: string;
    }
  | {
      kind: "fiscal_year_document";
      /** The budget's or financial report's fiscal year. */
      fiscalYear: number;
      /** The Association's fiscal-year start month, 1–12 (D-069). */
      fiscalYearStartMonth: number;
    };

/** How many fiscal years before the current one a budget or financial report is still shown (D-098). */
export const EARLIER_FISCAL_YEARS_SHOWN = 7;

/** How long a Notice stays after its meeting (D-081). */
const NOTICE_MONTHS_AFTER_MEETING = 12;

/** How long a Bid List stays after bidding closed (D-046). */
const BID_LIST_MONTHS_AFTER_CLOSE = 12;

/** The last day an item is shown, YYYY-MM-DD. It is gone from the day after. */
export function lastDayShown(item: PostedItem): string {
  switch (item.kind) {
    case "notice":
      return item.withdrawn ? item.meetingDate : addCalendarMonths(item.meetingDate, NOTICE_MONTHS_AFTER_MEETING);
    case "bid_list":
      return addCalendarMonths(item.closedOn, BID_LIST_MONTHS_AFTER_CLOSE);
    case "fiscal_year_document":
      return fiscalYearEndsOn(item.fiscalYear + EARLIER_FISCAL_YEARS_SHOWN, item.fiscalYearStartMonth);
  }
}

/** Whether an item is shown on a given day, YYYY-MM-DD. */
export function isShown(item: PostedItem, today: string): boolean {
  return today <= lastDayShown(item);
}

/** Months later on the calendar; a day the later month lacks becomes its last day (29 February → 28 February). */
function addCalendarMonths(date: string, months: number): string {
  // UTC throughout, so the server's own time zone never shifts the date.
  const [year = NaN, month = NaN, day = NaN] = date.split("-").map(Number);
  const lastDayOfTargetMonth = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDayOfTargetMonth))).toISOString().slice(0, 10);
}
