import { TZDate } from "@date-fns/tz";
import { addDays as addLocalDays, getDay } from "date-fns";

/**
 * Calendar arithmetic in an Association's time zone (D-069). Moving by days keeps
 * the local wall-clock time, so 18:30 stays 18:30 across a daylight-saving change.
 */

export function addDays(instant: Date, days: number, timeZone: string): Date {
  return new Date(addLocalDays(new TZDate(instant, timeZone), days).getTime());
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
