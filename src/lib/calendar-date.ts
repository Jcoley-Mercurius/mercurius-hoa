/**
 * Arithmetic on calendar dates held as YYYY-MM-DD, with no time of day and no
 * time zone: a date is a day on the Association's calendar. Pure.
 */

function toUtc(date: string): Date {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) throw new RangeError(`"${date}" is not a calendar date.`);
  return parsed;
}

function fromUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The date a number of days after (or, negative, before) another. */
export function addCalendarDays(date: string, days: number): string {
  const moved = toUtc(date);
  moved.setUTCDate(moved.getUTCDate() + days);
  return fromUtc(moved);
}

/** The same day a number of years later; 29 February becomes 28 February in a common year. */
export function addCalendarYears(date: string, years: number): string {
  const [year = NaN, month = NaN, day = NaN] = date.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year + years, month, 0)).getUTCDate();
  return fromUtc(new Date(Date.UTC(year + years, month - 1, Math.min(day, lastDay))));
}

/** The calendar date from a year, a month (1–12) and a day. */
export function calendarDate(year: number, month: number, day: number): string {
  return fromUtc(new Date(Date.UTC(year, month - 1, day)));
}

/** The later of two dates. */
export function laterDate(a: string, b: string): string {
  return a > b ? a : b;
}

/** The earlier of two dates. */
export function earlierDate(a: string, b: string): string {
  return a < b ? a : b;
}
