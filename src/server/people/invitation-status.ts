/**
 * Whether a Manager invitation can still be accepted (D-068). Pure: it takes the
 * invitation's facts and the clock's "now".
 */

export const INVITATION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

export type InvitationStatus = "open" | "accepted" | "replaced" | "expired";

export function invitationExpiry(invitedAt: Date): Date {
  return new Date(invitedAt.getTime() + INVITATION_LIFETIME_MS);
}

export function invitationStatus(
  invitation: {
    expiresAt: Date;
    /** Whether a Manager role was granted through it. */
    accepted: boolean;
    /** Whether a newer invitation went to the same address for the same Association. */
    replaced: boolean;
  },
  now: Date,
): InvitationStatus {
  if (invitation.accepted) return "accepted";
  if (invitation.replaced) return "replaced";
  if (now.getTime() >= invitation.expiresAt.getTime()) return "expired";
  return "open";
}

/**
 * A Manager invitation's status: as any invitation's, except that a change of
 * Management Firm withdraws one sent before it (D-067).
 */
export type ManagerInvitationStatus = InvitationStatus | "withdrawn";

export function managerInvitationStatus(
  invitation: Parameters<typeof invitationStatus>[0] & {
    /** Whether a change of Management Firm since it was sent withdrew it. */
    withdrawn: boolean;
  },
  now: Date,
): ManagerInvitationStatus {
  if (invitation.accepted) return "accepted";
  if (invitation.withdrawn) return "withdrawn";
  return invitationStatus(invitation, now);
}
