import type { AccessRequestChannel, AccessRequestRefusal } from "@/server/db/schema.generated";

/** Access Request words shared by the Workspace, the public form and the e-mails (D-057, D-058). */

/** How a request arrived, as the Workspace names it. */
export const ACCESS_REQUEST_CHANNELS: Record<AccessRequestChannel, string> = {
  online: "Online form",
  paper: "Paper",
  email: "E-mail",
};

/**
 * Why a request is refused (D-058): the Manager's label, and the sentence the
 * requester is e-mailed. A tenant or resident who doesn't own a Parcel has no
 * Owner Area access (D-018).
 */
export const REFUSAL_REASONS: Record<AccessRequestRefusal, { label: string; explanation: string }> = {
  not_on_roster: {
    label: "Not on the Roster",
    explanation: "The Association's Roster of Parcel Owners doesn't show you as owning a Parcel.",
  },
  details_dont_match: {
    label: "Details don't match the Roster",
    explanation: "The name and property address you gave don't match the Association's Roster of Parcel Owners.",
  },
  tenant_or_resident: {
    label: "Tenant or resident, not an owner",
    explanation:
      "The Owner Area is for Parcel Owners. Tenants and other residents who don't own a Parcel can't have access.",
  },
  duplicate: {
    label: "Duplicate request",
    explanation: "You already have a login, or another request of yours is being dealt with.",
  },
  other: {
    label: "Other",
    explanation: "Your request couldn't be granted.",
  },
};

export const REFUSAL_REASON_ORDER: readonly AccessRequestRefusal[] = [
  "not_on_roster",
  "details_dont_match",
  "tenant_or_resident",
  "duplicate",
  "other",
];

/** A request waiting longer than this is prompted, never refused or enforced (D-058). */
export const PROMPT_AFTER_BUSINESS_DAYS = 5;
