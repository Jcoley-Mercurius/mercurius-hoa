/**
 * The records that can never be Published to the Owner Area, with no override
 * (D-092, D-144). Pure. Most have no way into a Publish at all; naming them lets
 * the one Owner Area Publish refuse them in plain words rather than as "not
 * found", whatever screen or later feature asks.
 *
 * Each is kept from owners by § 720.303(5)(g) or by its nature: the Roster's
 * e-mail and telephone columns, Bids' vendor contact details, a Notice's
 * affidavit, an emergency's reason, closed-session documents (attorney and
 * personnel matters), Access Requests and the access history and refusal reasons
 * that go with them, and evidence of earlier posting on a previous website.
 * § 720.3085 acknowledgments have no slot at all (D-092).
 */

export const NEVER_PUBLISHED = {
  roster: "The Roster",
  bid_document: "A Bid's documents",
  notice_affidavit: "A Notice's affidavit",
  emergency_reason: "An emergency meeting's reason",
  closed_session_document: "A closed-session document",
  access_request: "An Access Request",
  access_history: "The Owner Area access history",
  refusal_reason: "An Access Request's refusal reason",
  previous_website_evidence: "Evidence of posting on the previous website",
} as const;

export type NeverPublishedRecord = keyof typeof NEVER_PUBLISHED;

export function isNeverPublished(type: string): type is NeverPublishedRecord {
  return Object.hasOwn(NEVER_PUBLISHED, type);
}

/** Why a never-published record is refused. */
export function neverPublishedRefusal(type: NeverPublishedRecord): string {
  return `${NEVER_PUBLISHED[type]} can never be published to the Owner Area.`;
}
