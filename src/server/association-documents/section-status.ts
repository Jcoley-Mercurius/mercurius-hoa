import { SECTIONS, type UploadSection } from "@/lib/association-documents";

/**
 * The section status module (pure, no I/O): where each statutory section of
 * Association documents stands, for the Workspace's one checklist (D-094). It
 * never blocks anything.
 *
 * - Posted: at least one document in the section is in the Owner Area.
 * - None as of <date>: nothing is posted, and the Manager confirmed there is
 *   nothing to post (rules, j and k only) since anything was last posted there.
 * - Missing: nothing is posted and nothing is confirmed.
 * - Out of date: a date-driven rule says what is posted no longer covers the
 *   section. Later tickets add those rules: the fiscal year's budget and
 *   financial report, insurance expiry, director certificates, and the 12-month
 *   re-confirmation of j and k.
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

export interface SectionFacts {
  /** How many of the section's documents are in the Owner Area now. */
  postedCount: number;
  /**
   * The latest "None as of" confirmation still standing: made after anything was
   * last Published in the section. YYYY-MM-DD, or null.
   */
  noneAsOf: string | null;
}

export function sectionStatus(section: ChecklistSection, facts: SectionFacts): SectionStatus {
  if (facts.postedCount > 0) return { kind: "posted" };
  const noneAllowed = SECTIONS.find((info) => info.section === section)?.noneAllowed ?? false;
  if (noneAllowed && facts.noneAsOf !== null) return { kind: "none_as_of", date: facts.noneAsOf };
  return { kind: "missing" };
}
