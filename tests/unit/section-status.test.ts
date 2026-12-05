import { describe, expect, it } from "vitest";

import { CHECKLIST_SECTIONS, sectionStatus, type ChecklistSection } from "@/server/association-documents/section-status";

/**
 * Ticket 17: the base section statuses (D-094). Posted when anything is in the
 * Owner Area; None as of <date> where nothing to post is a lawful answer and the
 * Manager confirmed it; otherwise Missing. Later tickets add the date-driven
 * Out of date rules.
 */

describe("the checklist", () => {
  it("covers every statutory section in order, without the generated e or the voluntary Other documents", () => {
    expect(CHECKLIST_SECTIONS).toEqual([
      "articles",
      "bylaws",
      "declaration",
      "rules",
      "budgets",
      "financial_reports",
      "insurance",
      "director_certifications",
      "director_officer_contracts",
      "conflict_documents",
      "retention_rules",
    ]);
  });
});

describe("sectionStatus", () => {
  const noneAllowed: ChecklistSection[] = ["rules", "director_officer_contracts", "conflict_documents"];
  const noneNotAllowed = CHECKLIST_SECTIONS.filter((section) => !noneAllowed.includes(section));

  it.each(CHECKLIST_SECTIONS)("%s is Posted when a document is in the Owner Area", (section) => {
    expect(sectionStatus(section, { postedCount: 1, noneAsOf: null })).toEqual({ kind: "posted" });
  });

  it.each(CHECKLIST_SECTIONS)("%s is Missing with nothing posted and nothing confirmed", (section) => {
    expect(sectionStatus(section, { postedCount: 0, noneAsOf: null })).toEqual({ kind: "missing" });
  });

  it.each(noneAllowed)("%s is None as of the confirmed date with nothing posted", (section) => {
    expect(sectionStatus(section, { postedCount: 0, noneAsOf: "2026-08-26" })).toEqual({
      kind: "none_as_of",
      date: "2026-08-26",
    });
  });

  it.each(noneNotAllowed)("%s can't be None: a confirmation leaves it Missing", (section) => {
    expect(sectionStatus(section, { postedCount: 0, noneAsOf: "2026-08-26" })).toEqual({ kind: "missing" });
  });

  it("is Posted, not None, once something is posted", () => {
    expect(sectionStatus("conflict_documents", { postedCount: 2, noneAsOf: "2026-08-26" })).toEqual({ kind: "posted" });
  });
});
