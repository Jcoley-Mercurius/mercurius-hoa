/**
 * How Mercurius has answered a Referral Request, as the Manager sees it on the
 * Bid Request (D-109). Pure, so the rule is tested on its own.
 *
 * - Referred: Mercurius referred Vendors, who are Candidates on the Bid Request.
 *   A Referral replaces a no-fit answer, and still shows once withdrawn.
 * - Withdrawn: the Manager withdrew it, so nothing more is expected (D-102).
 * - No Marketplace Vendor fits: staff's answer, with its optional reason.
 * - Not responded: neither a Referral nor a no-fit answer, and the bid due date
 *   has passed on the Association's calendar ("Mercurius has not responded").
 * - Waiting: neither, but the due date hasn't passed.
 *
 */

export type MercuriusResponse =
  | { kind: "referred"; referrals: number }
  | { kind: "withdrawn" }
  | { kind: "no_fit"; answeredAt: Date; reason: string | null }
  | { kind: "not_responded" }
  | { kind: "waiting" };

export const NOT_RESPONDED = "Mercurius has not responded";

export function mercuriusResponse({
  referrals = 0,
  withdrawn,
  noFit,
  bidDueOn,
  today,
}: {
  /** How many Vendors Mercurius has referred to the Bid Request. */
  referrals?: number;
  withdrawn: boolean;
  noFit: { answeredAt: Date; reason: string | null } | null;
  /** YYYY-MM-DD on the Association's calendar. */
  bidDueOn: string;
  /** Today, YYYY-MM-DD, on the Association's calendar. */
  today: string;
}): MercuriusResponse {
  if (referrals > 0) return { kind: "referred", referrals };
  if (withdrawn) return { kind: "withdrawn" };
  if (noFit) return { kind: "no_fit", ...noFit };
  // After the due date: on it, staff still have the day.
  return today > bidDueOn ? { kind: "not_responded" } : { kind: "waiting" };
}
