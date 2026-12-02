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
