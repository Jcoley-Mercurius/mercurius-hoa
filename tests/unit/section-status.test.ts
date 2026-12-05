import { describe, expect, it } from "vitest";

import {
  CHECKLIST_SECTIONS,
  isExpired,
  sectionStatus,
  type ChecklistSection,
} from "@/server/association-documents/section-status";

/**
 * Ticket 17: the base section statuses (D-094). Posted when anything is in the
 * Owner Area; None as of <date> where nothing to post is a lawful answer and the
 * Manager confirmed it; otherwise Missing. Ticket 18 adds the first date-driven
 * rule: an insurance policy past its expiry is Out of date.
 */

const TODAY = "2026-12-04";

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
    expect(sectionStatus(section, { postedCount: 1, noneAsOf: null }, TODAY)).toEqual({ kind: "posted" });
  });

  it.each(CHECKLIST_SECTIONS)("%s is Missing with nothing posted and nothing confirmed", (section) => {
    expect(sectionStatus(section, { postedCount: 0, noneAsOf: null }, TODAY)).toEqual({ kind: "missing" });
  });

  it.each(noneAllowed)("%s is None as of the confirmed date with nothing posted", (section) => {
    expect(sectionStatus(section, { postedCount: 0, noneAsOf: "2026-08-26" }, TODAY)).toEqual({
      kind: "none_as_of",
      date: "2026-08-26",
    });
  });

  it.each(noneNotAllowed)("%s can't be None: a confirmation leaves it Missing", (section) => {
    expect(sectionStatus(section, { postedCount: 0, noneAsOf: "2026-08-26" }, TODAY)).toEqual({ kind: "missing" });
  });

  it("is Posted, not None, once something is posted", () => {
    expect(sectionStatus("conflict_documents", { postedCount: 2, noneAsOf: "2026-08-26" }, TODAY)).toEqual({ kind: "posted" });
  });
});

describe("insurance expiry (D-094)", () => {
  const liability = { title: "Commercial general liability policy", expiresOn: "2026-12-24" };
  const directors = { title: "Directors and officers liability policy", expiresOn: "2027-06-22" };
  const insurance = (today: string, policies = [liability, directors]) =>
    sectionStatus("insurance", { postedCount: policies.length, noneAsOf: null, policies }, today);

  it("covers through its expiry date and is past it the day after", () => {
    expect(isExpired("2026-12-24", "2026-12-23")).toBe(false);
    expect(isExpired("2026-12-24", "2026-12-24")).toBe(false);
    expect(isExpired("2026-12-24", "2026-12-25")).toBe(true);
  });

  it("is Posted while every posted policy is in force", () => {
    expect(insurance("2026-12-24")).toEqual({ kind: "posted" });
  });

  it("is Out of date once a posted policy is past its expiry, naming it", () => {
    expect(insurance("2026-12-25")).toEqual({
      kind: "out_of_date",
      reason: "Commercial general liability policy expired December 24, 2026",
    });
  });

  it("names every expired policy, the earliest first", () => {
    expect(insurance("2027-07-01", [directors, liability])).toEqual({
      kind: "out_of_date",
      reason:
        "Commercial general liability policy expired December 24, 2026; Directors and officers liability policy expired June 22, 2027",
    });
  });

  it("is Missing, not Out of date, with nothing posted", () => {
    expect(sectionStatus("insurance", { postedCount: 0, noneAsOf: null, policies: [] }, "2027-07-01")).toEqual({
      kind: "missing",
    });
  });
});
