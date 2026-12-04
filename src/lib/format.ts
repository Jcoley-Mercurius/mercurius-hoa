/** Dates and times as Managers and owners read them, in the Association's time zone (D-069). */

/** "July 20, 2026, 2:00 PM EDT" */
export function formatInstant(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    dateStyle: "long",
    timeStyle: "short",
  })
    .format(instant)
    .concat(" ", timeZoneAbbreviation(instant, timeZone));
}

/** "March 14, 2025" for a calendar date held as YYYY-MM-DD. */
export function formatCalendarDate(date: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "long" }).format(new Date(`${date}T00:00:00Z`));
}

function timeZoneAbbreviation(instant: Date, timeZone: string): string {
  const part = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" })
    .formatToParts(instant)
    .find((p) => p.type === "timeZoneName");
  return part?.value ?? "";
}

/** "Monday, November 23, 2026" for a meeting's calendar date held as YYYY-MM-DD. */
export function formatMeetingDate(date: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "full" }).format(new Date(`${date}T00:00:00Z`));
}

/** "6:30 PM" for a wall-clock time held as HH:MM. */
export function formatClockTime(time: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", timeStyle: "short" }).format(new Date(`1970-01-01T${time}:00Z`));
}

/** A file's size for a download link: "48 KB", "2.4 MB". */
export function formatFileSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
