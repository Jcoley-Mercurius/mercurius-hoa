import { describe, expect, it } from "vitest";

import {
  copyOrNoticeDuty,
  hasCopyOrNoticeDuty,
  needsDeliveryAffidavit,
  type CopyOrNoticeFacts,
} from "@/server/association-documents/copy-or-notice";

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
  chapter: "720",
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

describe("a condominium's financial report (§ 718.111(13); D-283)", () => {
  const report = (overrides: Partial<CopyOrNoticeFacts>) =>
    copyOrNoticeDuty(facts({ kind: "financial_report", fiscalYear: 2025, chapter: "718", ...overrides }));

  it.each([
    ["21 days after the report's own date, not the day it was added", "2026-03-01", "2026-05-01", 1, "2026-03-22"],
    ["a report received in May", "2026-05-01", "2026-05-04", 1, "2026-05-22"],
    ["no later than 180 days after its year ends", "2026-06-15", "2026-06-15", 1, "2026-06-29"],
    ["a July fiscal year ending June 30, 2026: by December 27, 2026", "2026-12-10", "2026-12-10", 7, "2026-12-27"],
  ] as const)("is due %s", (_case, documentDate, addedOn, fiscalYearStartMonth, dueOn) => {
    expect(report({ documentDate, addedOn, fiscalYearStartMonth }).dueOn).toBe(dueOn);
  });

  it("names the 21 days, the 180-day date and the affidavit, to each Unit Owner", () => {
    expect(report({ documentDate: "2026-03-01" })).toEqual({
      description:
        "Copy, or notice that it is available, to each Unit Owner within 21 days of the report's date and by June 29, 2026, proved by an officer's or director's affidavit",
      citation: "§ 718.111(13)",
      dueOn: "2026-03-22",
    });
  });

  it("is ticked with the delivery affidavit", () => {
    expect(needsDeliveryAffidavit("financial_report", "718")).toBe(true);
    expect(needsDeliveryAffidavit("financial_report", "720")).toBe(false);
  });
});

describe("which duties each chapter has (D-283)", () => {
  it("gives a condominium no amendment or budget duty: Chapter 718 has none (§ 718.110; § 718.112(2)(e)–(f))", () => {
    expect(hasCopyOrNoticeDuty("amendment", "718")).toBe(false);
    expect(hasCopyOrNoticeDuty("budget", "718")).toBe(false);
    expect(hasCopyOrNoticeDuty("financial_report", "718")).toBe(true);
  });

  it("gives Chapter 720 all three", () => {
    expect(["amendment", "budget", "financial_report"].every((kind) => hasCopyOrNoticeDuty(kind as never, "720"))).toBe(true);
  });
});
