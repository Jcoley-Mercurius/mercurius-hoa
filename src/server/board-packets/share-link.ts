import { createHash, randomBytes } from "node:crypto";

import { addCalendarDays } from "@/lib/calendar-date";
import type { ShareLinkExpiry } from "@/server/db/schema.generated";

/**
 * A Board Packet share link's rules (D-055, D-127). Pure: the commands, the
 * viewer and the Workspace share them, and the tests pin them without a
 * database.
 */

export type { ShareLinkExpiry };

/** The expiries a Manager can choose, default first (D-055). */
export const SHARE_LINK_EXPIRIES: readonly { expiry: ShareLinkExpiry; label: string; days: number }[] = [
  { expiry: "seven_days_after", label: "7 days after the meeting", days: 7 },
  { expiry: "meeting_date", label: "On the meeting date", days: 0 },
  { expiry: "thirty_days_after", label: "30 days after the meeting", days: 30 },
];

export const DEFAULT_SHARE_LINK_EXPIRY: ShareLinkExpiry = "seven_days_after";

export function isShareLinkExpiry(value: string): value is ShareLinkExpiry {
  return SHARE_LINK_EXPIRIES.some((option) => option.expiry === value);
}

export function shareLinkExpiryLabel(expiry: ShareLinkExpiry): string {
  return SHARE_LINK_EXPIRIES.find((option) => option.expiry === expiry)!.label;
}

/** The last day a link opens: the meeting date, or so many days after it. */
export function shareLinkExpiresOn(meetingDate: string, expiry: ShareLinkExpiry): string {
  return addCalendarDays(meetingDate, SHARE_LINK_EXPIRIES.find((option) => option.expiry === expiry)!.days);
}

/** A new token: 128 random bits, URL-safe. Shown once, and kept only as its hash. */
export function newShareLinkToken(): string {
  return randomBytes(16).toString("base64url");
}

/** What the database keeps of a token: its SHA-256, hex. */
export function hashShareLinkToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** A token's shape, checked before the database is asked. */
export function isShareLinkTokenShaped(token: string): boolean {
  return /^[A-Za-z0-9_-]{22}$/.test(token);
}

export type ShareLinkStatus = "open" | "expired" | "turned_off";

/**
 * Whether a link opens today, in the Association's time zone (D-131): until the
 * end of its last day, unless a Manager turned it off first.
 */
export function shareLinkStatus(link: { expiresOn: string; turnedOff: boolean }, today: string): ShareLinkStatus {
  if (link.turnedOff) return "turned_off";
  return today > link.expiresOn ? "expired" : "open";
}
