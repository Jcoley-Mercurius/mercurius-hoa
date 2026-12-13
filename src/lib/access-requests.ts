import type { AccessRequestChannel, AccessRequestRefusal } from "@/server/db/schema.generated";
import type { Words } from "./words";

/** Access Request words shared by the Workspace, the public form and the e-mails (D-057, D-058). */

/** How a request arrived, as the Workspace names it. */
export const ACCESS_REQUEST_CHANNELS: Record<AccessRequestChannel, string> = {
  online: "Online form",
  paper: "Paper",
  email: "E-mail",
};

/**
 * Why a request is refused (D-058): the Manager's label, the same in every
 * chapter. A tenant or resident who doesn't own a Parcel has no Owner Area
 * access (D-018).
 */
export const REFUSAL_LABELS: Record<AccessRequestRefusal, string> = {
  not_on_roster: "Not on the Roster",
  details_dont_match: "Details don't match the Roster",
  tenant_or_resident: "Tenant or resident, not an owner",
  duplicate: "Duplicate request",
  other: "Other",
};

/** The sentence the requester is e-mailed for a refusal, in the chapter's words (D-257). */
export function refusalExplanation(reason: AccessRequestRefusal, words: Words): string {
  switch (reason) {
    case "not_on_roster":
      return `The Association's Roster of ${words.parcelOwners} doesn't show you as owning a ${words.parcel}.`;
    case "details_dont_match":
      return `The name and property address you gave don't match the Association's Roster of ${words.parcelOwners}.`;
    case "tenant_or_resident":
      return `The Owner Area is for ${words.parcelOwners}. Tenants and other residents who don't own a ${words.parcel} can't have access.`;
    case "duplicate":
      return "You already have a login, or another request of yours is being dealt with.";
    case "other":
      return "Your request couldn't be granted.";
  }
}

export const REFUSAL_REASON_ORDER: readonly AccessRequestRefusal[] = [
  "not_on_roster",
  "details_dont_match",
  "tenant_or_resident",
  "duplicate",
  "other",
];

/** A request waiting longer than this is prompted, never refused or enforced (D-058). */
export const PROMPT_AFTER_BUSINESS_DAYS = 5;
