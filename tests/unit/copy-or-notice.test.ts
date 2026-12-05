import { describe, expect, it } from "vitest";

import { copyOrNoticeDuty, type CopyOrNoticeFacts } from "@/server/association-documents/copy-or-notice";

/**
 * Ticket 19: copy-or-notice duties (D-097, D-139 C1–C3; L-26). Each amendment,
 * adopted budget and financial report carries a duty with its due date. Posting
 * in the Owner Area never meets it, so it is worked out from the document alone.
 */

const facts = (overrides: Partial<CopyOrNoticeFacts>): CopyOrNoticeFacts => ({
  kind: "amendment",
  documentDate: "2026-03-10",
  fiscalYear: null,
  addedOn: "2026-11-16",
  fiscalYearStartMonth: 1,
  ...overrides,
});

describe("an amendment (§ 720.306(1)(b))", () => {
  it("is due 30 days after its recorded date", () => {
    expect(copyOrNoticeDuty(facts({ documentDate: "2026-03-10" }))).toEqual({
      description: "Copies or notice of adoption to members by April 9, 2026",
      citation: "§ 720.306(1)(b)",
      dueOn: "2026-04-09",
    });
  });
});

describe("an adopted budget (§ 720.303(6)(a))", () => {
  it.each([
    ["added well before its year: the year's first day", 2027, "2026-11-16", 1, "2027-01-01"],
    ["added within 30 days of its year: 30 days after it is added", 2027, "2026-12-20", 1, "2027-01-19"],
    ["added after its year began: 30 days after it is added", 2026, "2026-11-16", 1, "2026-12-16"],
    ["a July fiscal year", 2027, "2027-02-01", 7, "2027-07-01"],
  ] as const)("%s", (_case, fiscalYear, addedOn, fiscalYearStartMonth, dueOn) => {
    expect(copyOrNoticeDuty(facts({ kind: "budget", fiscalYear, addedOn, fiscalYearStartMonth })).dueOn).toBe(dueOn);
  });

  it("names what goes to members", () => {
    expect(copyOrNoticeDuty(facts({ kind: "budget", fiscalYear: 2027, addedOn: "2026-11-16" }))).toEqual({
      description: "Copy, or notice that it is available, to each member by January 1, 2027",
      citation: "§ 720.303(6)(a)",
      dueOn: "2027-01-01",
    });
  });
});

describe("a financial report (§ 720.303(7))", () => {
  it.each([
    ["added early: 21 days after it is added", 2025, "2026-03-01", 1, "2026-03-22"],
    ["added late: no later than 120 days after its year ends", 2025, "2026-04-20", 1, "2026-04-30"],
    ["a July fiscal year ending June 30, 2026", 2025, "2026-10-20", 7, "2026-10-28"],
  ] as const)("%s", (_case, fiscalYear, addedOn, fiscalYearStartMonth, dueOn) => {
    expect(copyOrNoticeDuty(facts({ kind: "financial_report", fiscalYear, addedOn, fiscalYearStartMonth })).dueOn).toBe(dueOn);
  });

  it("names the 21 days and the 120-day date", () => {
    expect(copyOrNoticeDuty(facts({ kind: "financial_report", fiscalYear: 2025, addedOn: "2026-03-01" }))).toEqual({
      description:
        "Copy, or notice that it is available, to each member within 21 days of completion and by April 30, 2026",
      citation: "§ 720.303(7)",
      dueOn: "2026-03-22",
    });
  });
});
