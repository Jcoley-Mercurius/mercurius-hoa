import type { SiteStatus } from "@/server/associations/site-status";
import type { InvitationStatus } from "@/server/people/invitation-status";

/** How the Staff Console names an Association's live status (D-071). */
export const SITE_STATUS_NAMES: Record<SiteStatus, string> = {
  not_launched: "Not launched",
  live: "Live",
  offline: "Offline",
};

export const INVITATION_STATUS_NAMES: Record<InvitationStatus, string> = {
  open: "Waiting",
  accepted: "Accepted",
  replaced: "Replaced by a newer invitation",
  expired: "Expired",
};

/** Staff Console times are shown in US Eastern, where Mercurius works. */
export const STAFF_TIME_ZONE = "America/New_York";
