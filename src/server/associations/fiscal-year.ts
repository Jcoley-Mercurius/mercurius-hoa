import { TZDate } from "@date-fns/tz";

/**
 * Fiscal years (D-069). A fiscal year is named by the calendar year it starts in,
 * and is always shown with its months, so "Fiscal year 2026" starting in July
 * reads "July 2026 to June 2027". Pure.
 */

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

export function monthName(month: number): string {
  const name = MONTHS[month - 1];
  if (!name) throw new RangeError(`${month} is not a month.`);
  return name;
}

/** The fiscal year an instant falls in, in the Association's time zone. */
export function fiscalYearOf(instant: Date, startMonth: number, timeZone: string): number {
  const local = new TZDate(instant, timeZone);
  const month = local.getMonth() + 1;
  return month >= startMonth ? local.getFullYear() : local.getFullYear() - 1;
}

/** "January to December 2026", or "July 2026 to June 2027". */
export function fiscalYearMonths(year: number, startMonth: number): string {
  if (startMonth === 1) return `January to December ${year}`;
  return `${monthName(startMonth)} ${year} to ${monthName(startMonth - 1)} ${year + 1}`;
}
