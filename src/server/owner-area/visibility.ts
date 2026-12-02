/**
 * The Owner Area visibility rule module (pure, no I/O): whether a posted item is
 * shown today. It works in calendar dates (YYYY-MM-DD) on the Association's own
 * calendar (D-069); the caller reads "today" in the Association's time zone.
 *
 * Notices come first (D-081): a Notice is shown for 12 months after its meeting,
 * and a withdrawn one until the meeting date. The Notices Page and the meeting's
 * posted documents in the Owner Area share these windows (D-080). Later tickets
 * add Bid Lists, Contracts, replaced documents, fiscal years and certificates.
 */

export type PostedItem = {
  kind: "notice";
  /** The meeting's date, YYYY-MM-DD. */
  meetingDate: string;
  withdrawn: boolean;
};

/** How long a Notice stays after its meeting (D-081). */
const NOTICE_MONTHS_AFTER_MEETING = 12;

/** The last day an item is shown, YYYY-MM-DD. It is gone from the day after. */
export function lastDayShown(item: PostedItem): string {
  switch (item.kind) {
    case "notice":
      return item.withdrawn ? item.meetingDate : addCalendarMonths(item.meetingDate, NOTICE_MONTHS_AFTER_MEETING);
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
