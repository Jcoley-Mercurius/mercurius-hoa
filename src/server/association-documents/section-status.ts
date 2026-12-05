import { SECTIONS, type UploadSection } from "@/lib/association-documents";
import { formatCalendarDate } from "@/lib/format";

/**
 * The section status module (pure, no I/O): where each statutory section of
 * Association documents stands, for the Workspace's one checklist (D-094). It
 * never blocks anything.
 *
 * - Posted: at least one document counting for the section is in the Owner
 *   Area. For the articles, bylaws and declaration (a–c) that is a base
 *   document: amendments alone don't count.
 * - None as of <date>: nothing is posted, and the Manager confirmed there is
 *   nothing to post (rules, j and k only) since anything was last posted there.
 * - Missing: nothing is posted and nothing is confirmed.
 * - Out of date: a date-driven rule says what is posted no longer covers the
 *   section. An insurance policy in the Owner Area is past its expiry date.
 *   Later tickets add the fiscal year's budget and financial report, director
 *   certificates, and the 12-month re-confirmation of j and k.
 *
 * Contracts and bids (e) is generated, so it is never missing; Other documents
 * are voluntary. Neither is on the checklist.
 */

export type SectionStatus =
  | { kind: "posted" }
  | { kind: "none_as_of"; date: string }
  | { kind: "missing" }
  | { kind: "out_of_date"; reason: string };

/** A section on the checklist: every statutory upload section. */
export type ChecklistSection = Exclude<UploadSection, "other_documents">;

export const CHECKLIST_SECTIONS = SECTIONS.filter((info) => info.required).map(
  (info) => info.section as ChecklistSection,
);

/** A posted insurance policy, for the expiry rule. */
export interface PostedPolicy {
  title: string;
  /** YYYY-MM-DD: the last day the policy covers. */
  expiresOn: string;
}

export interface SectionFacts {
  /**
   * How many of the section's documents counting for it are in the Owner Area
   * now: base documents only for a–c, every document elsewhere.
   */
  postedCount: number;
  /**
   * The latest "None as of" confirmation still standing: made after anything was
   * last Published in the section. YYYY-MM-DD, or null.
   */
  noneAsOf: string | null;
  /** Insurance only: each policy in the Owner Area, with its expiry date. */
  policies?: readonly PostedPolicy[];
}

/**
 * A policy is past its expiry once its expiry date has gone by on the
 * Association's calendar: on the expiry date itself it still covers.
 */
export function isExpired(expiresOn: string, today: string): boolean {
  return expiresOn < today;
}

/** Where a section stands today (YYYY-MM-DD, on the Association's calendar). */
export function sectionStatus(section: ChecklistSection, facts: SectionFacts, today: string): SectionStatus {
  if (facts.postedCount > 0) {
    const expired = (facts.policies ?? []).filter((policy) => isExpired(policy.expiresOn, today));
    if (expired.length > 0) {
      return {
        kind: "out_of_date",
        reason: expired
          .toSorted((a, b) => a.expiresOn.localeCompare(b.expiresOn) || a.title.localeCompare(b.title))
          .map((policy) => `${policy.title} expired ${formatCalendarDate(policy.expiresOn)}`)
          .join("; "),
      };
    }
    return { kind: "posted" };
  }
  const noneAllowed = SECTIONS.find((info) => info.section === section)?.noneAllowed ?? false;
  if (noneAllowed && facts.noneAsOf !== null) return { kind: "none_as_of", date: facts.noneAsOf };
  return { kind: "missing" };
}
