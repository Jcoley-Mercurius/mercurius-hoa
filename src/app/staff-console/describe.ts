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
