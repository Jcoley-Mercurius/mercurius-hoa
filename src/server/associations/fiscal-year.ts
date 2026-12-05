import { TZDate } from "@date-fns/tz";

import { addCalendarDays, calendarDate } from "@/lib/calendar-date";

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

/** The fiscal year a calendar date (YYYY-MM-DD) falls in. */
export function fiscalYearOfDate(date: string, startMonth: number): number {
  const [year = NaN, month = NaN] = date.split("-").map(Number);
  return month >= startMonth ? year : year - 1;
}

/** The first day of a fiscal year, YYYY-MM-DD. */
export function fiscalYearStartsOn(year: number, startMonth: number): string {
  return calendarDate(year, startMonth, 1);
}

/** The last day of a fiscal year, YYYY-MM-DD. */
export function fiscalYearEndsOn(year: number, startMonth: number): string {
  return addCalendarDays(fiscalYearStartsOn(year + 1, startMonth), -1);
}

/** A day of the year the bylaws set, such as 1 March. */
export interface MonthDay {
  month: number;
  day: number;
}

/**
 * When a fiscal year's financial report is due (§ 720.303(7)): 90 days after
 * the fiscal year ends, or, when the bylaws set their own date, the first such
 * date after the year ends (D-094). On that day it is still on time.
 */
export function financialReportDueOn(year: number, startMonth: number, bylawsDate: MonthDay | null): string {
  const yearEnd = fiscalYearEndsOn(year, startMonth);
  if (!bylawsDate) return addCalendarDays(yearEnd, 90);
  const endYear = Number(yearEnd.slice(0, 4));
  const sameYear = calendarDate(endYear, bylawsDate.month, bylawsDate.day);
  return sameYear > yearEnd ? sameYear : calendarDate(endYear + 1, bylawsDate.month, bylawsDate.day);
}
