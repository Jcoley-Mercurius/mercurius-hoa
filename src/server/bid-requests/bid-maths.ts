import { FUTURE_MEETING_WARNING, NOT_CONSIDERED_WARNING } from "@/lib/bid-requests";
import type { BidRequestState, PriceBasis } from "@/server/db/schema.generated";

/**
 * Bid maths (D-052, D-043, D-108): the annual equivalent, the late flag and the
 * possible-duplicate flag, and a Selection's future-meeting warning and close
 * date (D-045, D-149). Pure, so the Bid form, the Workspace and later the
 * Bid Comparison all work them out the same way, when a page is read (D-131).
 */

/**
 * What a Bid comes to over a year, to compare Bids priced differently: a yearly
 * amount as it is, a monthly one times 12. A one-time price or unit rates have
 * none, since the app won't guess how much work a year holds.
 */
export function annualEquivalentCents(amountCents: number | null, basis: PriceBasis): number | null {
  if (amountCents === null) return null;
  switch (basis) {
    case "per_year":
      return amountCents;
    case "per_month":
      return amountCents * 12;
    case "one_time":
    case "unit_rates":
      return null;
  }
}

/**
 * A Bid received after the due date is late (D-043). Both are dates on the
 * Association's calendar, YYYY-MM-DD, so a Bid received on the due date is on
 * time. The due date is advisory: a late Bid is recorded all the same.
 */
export function isLate(receivedOn: string, bidDueOn: string): boolean {
  return receivedOn > bidDueOn;
}

/**
 * Two versions of one Candidate's Bid received on the same day may be the same
 * Bid entered twice, such as by the Manager and by Mercurius Staff from one
 * e-mail (D-108). For each version, the earliest earlier version received the
 * same day, or null. It is only a flag: both versions are kept.
 */
export function possibleDuplicates(
  versions: readonly { version: number; receivedOn: string }[],
): Map<number, number | null> {
  const flags = new Map<number, number | null>();
  const ordered = [...versions].sort((a, b) => a.version - b.version);
  for (const current of ordered) {
    const earlier = ordered.find((other) => other.version < current.version && other.receivedOn === current.receivedOn);
    flags.set(current.version, earlier?.version ?? null);
  }
  return flags;
}

/**
 * Once the due date has passed, the Manager is prompted to close bidding (D-044).
 * Only a prompt: bidding never closes by itself. Today and the due date are on
 * the Association's calendar, so on the due date itself there is no prompt yet.
 */
export function biddingPastDue(state: BidRequestState, bidDueOn: string, today: string): boolean {
  return state === "open" && today > bidDueOn;
}

/**
 * A Selection whose meeting is after today is recorded with a warning and never
 * refused (D-149). Both dates are on the Association's calendar, so a meeting
 * today is not in the future.
 */
export function futureMeetingWarning(meetingOn: string, today: string): string | null {
  return meetingOn > today ? FUTURE_MEETING_WARNING : null;
}

/**
 * Everything a Selection is recorded with a warning for, none of it a refusal:
 * a meeting after today (D-149), and a Candidate marked Not considered, whose
 * Bid is in neither the Bid Comparison nor the Bid List (D-110).
 */
export function selectionWarnings(meetingOn: string, today: string, notConsidered: boolean): string[] {
  const future = futureMeetingWarning(meetingOn, today);
  return [...(future ? [future] : []), ...(notConsidered ? [NOT_CONSIDERED_WARNING] : [])];
}

/**
 * Recording a Selection on an Open Bid Request closes bidding as of the meeting
 * date (D-045). A close can't be after today, so for a meeting still to come
 * bidding closes as of today.
 */
export function selectionCloseDate(meetingOn: string, today: string): string {
  return meetingOn > today ? today : meetingOn;
}
