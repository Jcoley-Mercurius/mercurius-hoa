import { formatCalendarDate } from "@/lib/format";
import type { AcceptanceEntry, TermsStanding, TermsVersion } from "@/server/referrals/terms";
import type { QueueStatus } from "@/server/staff-console/referral-requests";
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

/** An Association's status as the Staff Console shows it: its site's, or that it has left (D-073). */
export function setupStatusName(association: { siteStatus: SiteStatus; departure: unknown }): string {
  return association.departure ? "Left Mercurius HOA" : SITE_STATUS_NAMES[association.siteStatus];
}

/** Staff Console times are shown in US Eastern, where Mercurius works. */
export const STAFF_TIME_ZONE = "America/New_York";

/** How the Staff Console names where a Referral Request stands (D-109). */
export const QUEUE_STATUS_NAMES: Record<QueueStatus, string> = {
  waiting: "Waiting for an answer",
  no_fit: "No Marketplace Vendor fits",
  withdrawn: "Withdrawn by the Manager",
};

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
