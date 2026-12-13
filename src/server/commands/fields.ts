import { CommandRefused } from "./command";

/** Field rules shared by commands. Each refusal names the field as the person knows it. */

export function requiredText(command: string, label: string, value: string): string {
  const text = value.trim();
  if (!text) throw new CommandRefused(command, `${label} is required.`);
  return text;
}

export function optionalText(value: string | null | undefined): string | null {
  const text = value?.trim();
  return text ? text : null;
}

export function wholeNumber(command: string, label: string, value: number, min: number, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isInteger(value) || value < min || value > max) {
    const range = max === Number.MAX_SAFE_INTEGER ? `at least ${min}` : `from ${min} to ${max}`;
    throw new CommandRefused(command, `${label} must be a whole number ${range}.`);
  }
  return value;
}

/** A calendar date written YYYY-MM-DD that exists. */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** A time of day written HH:MM on the 24-hour clock. */
export function isClockTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** The longest web link a field keeps, as the database checks it. */
export const MAX_LINK_LENGTH = 2000;

/**
 * A web link the person typed, such as a meeting link or a recording's link:
 * http or https with a host and no spaces. "https://" is added to one typed
 * without a scheme, as browsers do. Null when blank; refused when it isn't one.
 */
export function optionalLink(command: string, label: string, value: string | null | undefined): string | null {
  const text = optionalText(value);
  if (!text) return null;
  const link = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  let url: URL | null = null;
  try {
    url = new URL(link);
  } catch {
    url = null;
  }
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname.includes(".") || /\s/.test(link)) {
    throw new CommandRefused(command, `${label} must be a web address, such as https://example.com/meeting.`);
  }
  if (link.length > MAX_LINK_LENGTH) throw new CommandRefused(command, `${label} is too long: at most ${MAX_LINK_LENGTH} characters.`);
  return link;
}
