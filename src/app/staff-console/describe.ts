import { formatCalendarDate } from "@/lib/format";
import type { AcceptanceEntry, TermsStanding, TermsVersion } from "@/server/referrals/terms";
import { formatDollars } from "@/lib/money";
import type { QueueStatus, ReferralOutcome, ReferralStatus } from "@/server/staff-console/referral-requests";
import type { SiteStatus } from "@/server/associations/site-status";
import type { ManagerInvitationStatus } from "@/server/people/invitation-status";

/** How the Staff Console names an Association's live status (D-071). */
export const SITE_STATUS_NAMES: Record<SiteStatus, string> = {
  not_launched: "Not launched",
  live: "Live",
  offline: "Offline",
};

export const INVITATION_STATUS_NAMES: Record<ManagerInvitationStatus, string> = {
  open: "Waiting",
  accepted: "Accepted",
  replaced: "Replaced by a newer invitation",
  expired: "Expired",
  withdrawn: "Withdrawn by a change of Management Firm",
};

/**
 * An Association's status as the Staff Console shows it: its site's, that it
 * has left (D-073), or that it is a demo archived by a reset (D-157).
 */
export function setupStatusName(association: { siteStatus: SiteStatus; departure: unknown; archive: unknown }): string {
  if (association.archive) return "Archived demo";
  return association.departure ? "Left Mercurius HOA" : SITE_STATUS_NAMES[association.siteStatus];
}

/** Staff Console times are shown in US Eastern, where Mercurius works. */
export const STAFF_TIME_ZONE = "America/New_York";

/** How the Staff Console names where a Referral Request stands (D-109). */
export const QUEUE_STATUS_NAMES: Record<QueueStatus, string> = {
  waiting: "Waiting for an answer",
  no_fit: "No Marketplace Vendor fits",
  referred: "Vendors referred",
  withdrawn: "Withdrawn by the Manager",
};

/** A referred Candidate's status as staff see it: never the Manager's Not considered reason (D-110). */
export const REFERRAL_STATUS_NAMES: Record<ReferralStatus, string> = {
  awaiting: "Awaiting a Bid",
  bid_received: "Bid received",
  declined: "Declined",
  no_response: "No response",
  not_considered: "Not considered by the Manager",
};

/** How a Referral came out, for it alone: never who was selected instead (D-103). */
export function referralOutcomeText(referral: { outcome: ReferralOutcome | null; firstYearValueCents: number | null }): string {
  switch (referral.outcome) {
    case null:
      return "Not decided yet";
    case "selected":
      return referral.firstYearValueCents === null
        ? "Selected"
        : `Selected, ${formatDollars(referral.firstYearValueCents)} first-year Contract value`;
    case "not_selected":
      return "Not selected";
    case "cancelled":
      return "Bid Request cancelled";
  }
}

/** Where a Vendor stands on the Referral Terms in effect today (D-112). */
export function termsStandingText(standing: TermsStanding<{ label: string } & TermsVersion, AcceptanceEntry>): string {
  switch (standing.kind) {
    case "no_terms":
      return "No Referral Terms are in effect yet";
    case "accepted":
      return `Accepted ${standing.terms.label} on ${formatCalendarDate(standing.acceptance.acceptedOn)}`;
    case "not_accepted":
      return `Hasn't accepted ${standing.terms.label}, which is in effect`;
  }
}
