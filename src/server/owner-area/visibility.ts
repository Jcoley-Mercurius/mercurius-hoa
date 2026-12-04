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
 *
 * Later tickets add Contracts, replaced documents, fiscal years and certificates.
 */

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
    };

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
