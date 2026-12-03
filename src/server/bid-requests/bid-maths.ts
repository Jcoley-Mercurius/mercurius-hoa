import type { BidRequestState, PriceBasis } from "@/server/db/schema.generated";

/**
 * Bid maths (D-052, D-043, D-108): the annual equivalent, the late flag and the
 * possible-duplicate flag. Pure, so the Bid form, the Workspace and later the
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
