import { TZDate } from "@date-fns/tz";
import { addDays as addLocalDays, getDay } from "date-fns";

/**
 * Calendar arithmetic in an Association's time zone (D-069). Moving by days keeps
 * the local wall-clock time, so 18:30 stays 18:30 across a daylight-saving change.
 */

export function addDays(instant: Date, days: number, timeZone: string): Date {
  return new Date(addLocalDays(new TZDate(instant, timeZone), days).getTime());
}

/**
 * The instant a wall-clock date and time ("2026-11-23", "18:30") names in a time
 * zone. A time skipped by the spring daylight-saving change reads as the hour
 * after it; a time that happens twice in the autumn reads as the first.
 */
export function localInstant(date: string, time: string, timeZone: string): Date {
  const [year = NaN, month = NaN, day = NaN] = date.split("-").map(Number);
  const [hours = NaN, minutes = NaN] = time.split(":").map(Number);
  const instant = new TZDate(year, month - 1, day, hours, minutes, 0, 0, timeZone).getTime();
  if (Number.isNaN(instant)) throw new RangeError(`"${date} ${time}" is not a date and time.`);
  return new Date(instant);
}

/** The calendar date (YYYY-MM-DD) an instant falls on in a time zone. */
export function localDate(instant: Date, timeZone: string): string {
  const local = new TZDate(instant, timeZone);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`;
}

/** Business days are Monday to Friday, with no holidays (D-131). */
export function isBusinessDay(instant: Date, timeZone: string): boolean {
  const weekday = getDay(new TZDate(instant, timeZone));
  return weekday !== 0 && weekday !== 6;
}

/**
 * Moves by whole business days, counting only Monday to Friday. Starting on a
 * weekend, the first business day reached counts as one.
 */
export function addBusinessDays(instant: Date, days: number, timeZone: string): Date {
  if (!Number.isInteger(days)) throw new RangeError("Business days must be a whole number.");
  const step = Math.sign(days);
  let remaining = Math.abs(days);
  let current = instant;
  while (remaining > 0) {
    current = addDays(current, step, timeZone);
    if (isBusinessDay(current, timeZone)) remaining -= 1;
  }
  return current;
}

/** A time of day as Postgres gives it (HH:MM:SS), on the minute (HH:MM). */
export function clockTime(time: string): string {
  return time.slice(0, 5);
}
