import { describe, expect, it } from "vitest";

import {
  budgetRequiredYear,
  certificateDueOn,
  CHECKLIST_SECTIONS,
  checklistSectionsFor,
  financialReportRequiredYear,
  isExpired,
  renewalDueOn,
  sectionStatus,
  type ChecklistSection,
  type FiscalCalendar,
  type ServingDirector,
} from "@/server/association-documents/section-status";

/**
 * Ticket 17: the base section statuses (D-094). Posted when anything is in the
 * Owner Area; None as of <date> where nothing to post is a lawful answer and the
 * Manager confirmed it; otherwise Missing. Ticket 18 adds the first date-driven
 * rule: an insurance policy past its expiry is Out of date. Ticket 19 adds the
 * fiscal year's budget, the preceding year's financial report from its 90-day
 * date or the bylaws' date, and the director certificate dates (D-093).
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
    expect(sectionStatus(section, { postedCount: 1, noneAsOf: null }, TODAY, "720")).toEqual({ kind: "posted" });
  });

  it.each(CHECKLIST_SECTIONS)("%s is Missing with nothing posted and nothing confirmed", (section) => {
    expect(sectionStatus(section, { postedCount: 0, noneAsOf: null }, TODAY, "720")).toEqual({ kind: "missing" });
  });

  it.each(noneAllowed)("%s is None as of the confirmed date with nothing posted", (section) => {
    expect(sectionStatus(section, { postedCount: 0, noneAsOf: "2026-08-26" }, TODAY, "720")).toEqual({
      kind: "none_as_of",
      date: "2026-08-26",
      answer: "none_as_of",
      reason: null,
    });
  });

  it.each(noneNotAllowed)("%s can't be None: a confirmation leaves it Missing", (section) => {
    expect(sectionStatus(section, { postedCount: 0, noneAsOf: "2026-08-26" }, TODAY, "720")).toEqual({ kind: "missing" });
  });

  it("is Posted, not None, once something is posted", () => {
    expect(sectionStatus("conflict_documents", { postedCount: 2, noneAsOf: "2026-08-26" }, TODAY, "720")).toEqual({ kind: "posted" });
  });
});

describe("insurance expiry (D-094)", () => {
  const liability = { title: "Commercial general liability policy", expiresOn: "2026-12-24" };
  const directors = { title: "Directors and officers liability policy", expiresOn: "2027-06-22" };
  const insurance = (today: string, policies = [liability, directors]) =>
    sectionStatus("insurance", { postedCount: policies.length, noneAsOf: null, policies }, today, "720");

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
    expect(sectionStatus("insurance", { postedCount: 0, noneAsOf: null, policies: [] }, "2027-07-01", "720")).toEqual({
      kind: "missing",
    });
  });
});

const CALENDAR_YEAR: FiscalCalendar = { fiscalYearStartMonth: 1, financialReportBylawsDate: null };
const JULY_YEAR: FiscalCalendar = { fiscalYearStartMonth: 7, financialReportBylawsDate: null };
const BYLAWS_MAY_1: FiscalCalendar = { fiscalYearStartMonth: 1, financialReportBylawsDate: { month: 5, day: 1 } };

describe("the budget's fiscal year (D-094)", () => {
  it.each([
    ["a calendar year, on its first day", CALENDAR_YEAR, "2027-01-01", 2027],
    ["a calendar year, on its last day", CALENDAR_YEAR, "2026-12-31", 2026],
    ["a July year, the day before it starts", JULY_YEAR, "2026-06-30", 2025],
    ["a July year, on its first day", JULY_YEAR, "2026-07-01", 2026],
  ] as const)("%s (%s): the %s budget is required", (_case, calendar, today, year) => {
    expect(budgetRequiredYear(today, calendar)).toBe(year);
  });

  const budgets = (posted: number[], today: string, calendar = CALENDAR_YEAR) =>
    sectionStatus("budgets", { postedCount: posted.length, noneAsOf: null, fiscalYears: { posted, calendar } }, today, "720");

  it("is Posted while the current fiscal year's budget is posted", () => {
    expect(budgets([2025, 2026], "2026-12-31")).toEqual({ kind: "posted" });
  });

  it("is Out of date from the first day of a fiscal year until its budget is posted", () => {
    expect(budgets([2025, 2026], "2027-01-01")).toEqual({
      kind: "out_of_date",
      reason: "No budget posted for fiscal year 2027, which began January 1, 2027",
    });
  });

  it("counts a budget posted ahead of its year", () => {
    expect(budgets([2026, 2027], "2026-11-16")).toEqual({ kind: "posted" });
  });

  it("follows a fiscal year that starts in July", () => {
    expect(budgets([2025], "2026-06-30", JULY_YEAR)).toEqual({ kind: "posted" });
    expect(budgets([2025], "2026-07-01", JULY_YEAR)).toEqual({
      kind: "out_of_date",
      reason: "No budget posted for fiscal year 2026, which began July 1, 2026",
    });
  });

  it("is Missing with no adopted budget posted at all", () => {
    expect(budgets([], "2026-11-16")).toEqual({ kind: "missing" });
  });
});

describe("the financial report's fiscal year (D-094; § 720.303(7))", () => {
  it.each([
    ["90 days after a calendar year ends is March 31", CALENDAR_YEAR, "2026-03-31", 2024],
    ["the day after it", CALENDAR_YEAR, "2026-04-01", 2025],
    ["late in the year", CALENDAR_YEAR, "2026-11-16", 2025],
    ["a July year ending June 30, 2026: due September 28", JULY_YEAR, "2026-09-28", 2024],
    ["the day after", JULY_YEAR, "2026-09-29", 2025],
    ["the bylaws' May 1, on the day", BYLAWS_MAY_1, "2026-05-01", 2024],
    ["the day after the bylaws' date", BYLAWS_MAY_1, "2026-05-02", 2025],
  ] as const)("%s: on %s the %s report is required", (_case, calendar, today, year) => {
    expect(financialReportRequiredYear(today, calendar)).toBe(year);
  });

  const reports = (posted: number[], today: string, calendar = CALENDAR_YEAR) =>
    sectionStatus("financial_reports", { postedCount: posted.length, noneAsOf: null, fiscalYears: { posted, calendar } }, today, "720");

  it("is Posted until the next report's 90-day date has passed", () => {
    expect(reports([2024], "2026-03-31")).toEqual({ kind: "posted" });
  });

  it("is Out of date from the day after, naming the year and its due date", () => {
    expect(reports([2024], "2026-04-01")).toEqual({
      kind: "out_of_date",
      reason: "No financial report posted for fiscal year 2025, due March 31, 2026",
    });
  });

  it("uses the bylaws' date when they set one", () => {
    expect(reports([2024], "2026-05-01", BYLAWS_MAY_1)).toEqual({ kind: "posted" });
    expect(reports([2024], "2026-05-02", BYLAWS_MAY_1)).toEqual({
      kind: "out_of_date",
      reason: "No financial report posted for fiscal year 2025, due May 1, 2026",
    });
  });

  it("is Posted once the preceding year's report is posted", () => {
    expect(reports([2024, 2025], "2026-11-16")).toEqual({ kind: "posted" });
  });

  it("is Missing with no report posted at all", () => {
    expect(reports([], "2026-11-16")).toEqual({ kind: "missing" });
  });
});

describe("director certificates (D-093, D-094; § 720.3033(1)(a))", () => {
  it("are due 90 days after election or appointment", () => {
    expect(certificateDueOn("2026-10-07")).toBe("2027-01-05");
  });

  it("are valid for 4 years from completion, 29 February to 28 February", () => {
    expect(renewalDueOn("2023-05-10")).toBe("2027-05-10");
    expect(renewalDueOn("2024-02-29")).toBe("2028-02-29");
    expect(renewalDueOn("2020-02-29")).toBe("2024-02-29");
    expect(renewalDueOn("2028-02-29")).toBe("2032-02-29");
  });

  const certifications = (directors: ServingDirector[], today: string, postedCount = 1) =>
    sectionStatus("director_certifications", { postedCount, noneAsOf: null, directors }, today, "720");
  const certified: ServingDirector = {
    name: "Marjorie Keane",
    tookOfficeOn: "2023-03-09",
    certificates: [{ kind: "education", on: "2023-05-10" }],
  };
  const pending: ServingDirector = { name: "Tasha Brooks", tookOfficeOn: "2026-10-07", certificates: [] };

  it("is Posted while a pending director is within the 90 days, on the 90th day included", () => {
    expect(certifications([certified, pending], "2027-01-05")).toEqual({ kind: "posted" });
  });

  it("is Out of date once a pending director is past the 90-day date, naming them", () => {
    expect(certifications([certified, pending], "2027-01-06")).toEqual({
      kind: "out_of_date",
      reason: "Tasha Brooks's certificate was due January 5, 2027",
    });
  });

  it("is Out of date once a certificate is more than 4 years old", () => {
    expect(certifications([certified], "2027-05-10")).toEqual({ kind: "posted" });
    expect(certifications([certified], "2027-05-11")).toEqual({
      kind: "out_of_date",
      reason: "Marjorie Keane's certificate renewal was due May 10, 2027",
    });
  });

  it("names every overdue director, the earliest date first", () => {
    expect(certifications([pending, certified], "2027-06-01")).toEqual({
      kind: "out_of_date",
      reason:
        "Tasha Brooks's certificate was due January 5, 2027; Marjorie Keane's certificate renewal was due May 10, 2027",
    });
  });

  it("is Missing with no certificate posted", () => {
    expect(certifications([pending], "2026-11-16", 0)).toEqual({ kind: "missing" });
  });
});

describe("a condominium's director certifications (§ 718.112(2)(d)5.b.; D-282)", () => {
  const certifications = (directors: ServingDirector[], today: string, correctedTo718On: string | null = null) =>
    sectionStatus("director_certifications", { postedCount: 1, noneAsOf: null, directors, correctedTo718On }, today, "718");
  const both: ServingDirector = {
    name: "Marjorie Keane",
    tookOfficeOn: "2023-03-09",
    certificates: [
      { kind: "written_certification", on: "2023-03-20" },
      { kind: "education", on: "2023-05-10" },
    ],
  };
  const educationOnly: ServingDirector = {
    name: "Tasha Brooks",
    tookOfficeOn: "2026-10-07",
    certificates: [{ kind: "education", on: "2026-10-20" }],
  };

  it("is Out of date once a director is past the 90-day date without the written certification, naming it", () => {
    expect(certifications([both, educationOnly], "2027-01-05")).toEqual({ kind: "posted" });
    expect(certifications([both, educationOnly], "2027-01-06")).toEqual({
      kind: "out_of_date",
      reason: "Tasha Brooks's written certification was due January 5, 2027",
    });
  });

  it("names both when neither is posted", () => {
    expect(certifications([{ ...educationOnly, certificates: [] }], "2027-01-06")).toEqual({
      kind: "out_of_date",
      reason: "Tasha Brooks's written certification and education certificate were due January 5, 2027",
    });
  });

  it("doesn't count a certificate dated more than 1 year before taking office", () => {
    const early: ServingDirector = {
      ...educationOnly,
      certificates: [
        { kind: "written_certification", on: "2025-10-06" },
        { kind: "education", on: "2025-10-07" },
      ],
    };
    expect(certifications([early], "2027-01-06")).toEqual({
      kind: "out_of_date",
      reason: "Tasha Brooks's written certification was due January 5, 2027",
    });
  });

  it("is due 90 days after a correction to Chapter 718, if that is later", () => {
    expect(certifications([{ ...educationOnly, certificates: [] }], "2027-03-01", "2026-12-13")).toEqual({ kind: "posted" });
    expect(certifications([{ ...educationOnly, certificates: [] }], "2027-03-14", "2026-12-13")).toMatchObject({
      reason: "Tasha Brooks's written certification and education certificate were due March 13, 2027",
    });
  });

  it("is Out of date once the education certificate is more than 7 years old, not 4, naming it", () => {
    const writtenLater: ServingDirector = {
      ...both,
      certificates: [
        { kind: "written_certification", on: "2023-06-01" },
        { kind: "education", on: "2023-05-10" },
      ],
    };
    expect(certifications([writtenLater], "2027-05-11")).toEqual({ kind: "posted" });
    expect(certifications([writtenLater], "2030-05-10")).toEqual({ kind: "posted" });
    expect(certifications([writtenLater], "2030-05-11")).toEqual({
      kind: "out_of_date",
      reason: "Marjorie Keane's education certificate renewal was due May 10, 2030",
    });
  });

  it("is Out of date once the written certification alone is more than 7 years old, naming it (D-286, D-288)", () => {
    expect(certifications([both], "2030-03-20")).toEqual({ kind: "posted" });
    expect(certifications([both], "2030-03-21")).toEqual({
      kind: "out_of_date",
      reason: "Marjorie Keane's written certification renewal was due March 20, 2030",
    });
  });

  it("names both once both are more than 7 years old, dated by the earlier", () => {
    expect(certifications([both], "2030-05-11")).toEqual({
      kind: "out_of_date",
      reason: "Marjorie Keane's written certification and education certificate renewals were due March 20, 2030",
    });
  });

  it("is Posted again once a new written certification is added", () => {
    const renewed: ServingDirector = { ...both, certificates: [...both.certificates, { kind: "written_certification", on: "2030-03-25" }] };
    expect(certifications([renewed], "2030-04-01")).toEqual({ kind: "posted" });
  });
});

/**
 * Ticket 22: a Contract flagged j or k counts in that section once its document
 * is Published, and is a gap until then (D-096); j and k's "None as of" is
 * confirmed again every 12 months (D-094).
 */
describe("flagged Contracts and the j/k re-confirmation (D-094, D-096)", () => {
  const flagged = (published: boolean) => ({
    party: "Keane Paving LLC",
    subject: "Driveway apron repairs",
    startsOn: "2026-10-01",
    published,
  });

  it("is posted by a flagged Contract whose document is Published", () => {
    expect(
      sectionStatus("director_officer_contracts", { postedCount: 0, noneAsOf: null, flaggedContracts: [flagged(true)] }, TODAY, "720"),
    ).toEqual({ kind: "posted" });
  });

  it("is missing, naming it, when a flagged Contract's document isn't Published, even with a standing None as of", () => {
    expect(
      sectionStatus("conflict_documents", { postedCount: 0, noneAsOf: "2026-06-01", flaggedContracts: [flagged(false)] }, TODAY, "720"),
    ).toEqual({
      kind: "missing",
      reason: "Keane Paving LLC's contract (Driveway apron repairs) is flagged here, and its document isn't published",
    });
  });

  it("is out of date when something is posted but a flagged Contract's document isn't", () => {
    expect(
      sectionStatus("director_officer_contracts", { postedCount: 1, noneAsOf: null, flaggedContracts: [flagged(false)] }, TODAY, "720"),
    ).toEqual({
      kind: "out_of_date",
      reason: "Keane Paving LLC's contract (Driveway apron repairs) is flagged here, and its document isn't published",
    });
  });

  it.each([
    ["2025-12-04", { kind: "none_as_of", date: "2025-12-04", answer: "none_as_of", reason: null }],
    [
      "2025-12-03",
      { kind: "out_of_date", reason: "“None as of December 3, 2025” is more than 12 months old: confirm it again" },
    ],
  ])("j's None as of %s stands for 12 months, through the same date a year later", (noneAsOf, status) => {
    expect(sectionStatus("director_officer_contracts", { postedCount: 0, noneAsOf }, TODAY, "720")).toEqual(status);
    expect(sectionStatus("conflict_documents", { postedCount: 0, noneAsOf }, TODAY, "720")).toEqual(status);
  });

  it("doesn't ask the rules' None as of to be confirmed again", () => {
    expect(sectionStatus("rules", { postedCount: 0, noneAsOf: "2020-01-01" }, TODAY, "720")).toEqual({
      kind: "none_as_of",
      date: "2020-01-01",
      answer: "none_as_of",
      reason: null,
    });
  });
});

describe("a condominium's sections (D-266)", () => {
  it("checks a–e and h–l, o, p and q: not the recordings, bids, affidavits or Other documents", () => {
    expect(checklistSectionsFor("718")).toEqual([
      "declaration",
      "bylaws",
      "articles",
      "rules",
      "minutes",
      "budgets",
      "financial_reports",
      "director_certifications",
      "director_officer_contracts",
      "conflict_documents",
      "inspection_reports",
      "reserve_study",
      "building_permits",
    ]);
  });

  it.each(["director_officer_contracts", "conflict_documents", "inspection_reports", "reserve_study", "building_permits"] as const)(
    "%s stands as None exists or Not applicable, with its reason",
    (section) => {
      const noneAnswer = { answer: "not_applicable" as const, reason: "No elevator." };
      expect(sectionStatus(section, { postedCount: 0, noneAsOf: "2026-08-26", noneAnswer }, TODAY, "718")).toEqual({
        kind: "none_as_of",
        date: "2026-08-26",
        answer: "not_applicable",
        reason: "No elevator.",
      });
    },
  );

  it.each(["rules", "minutes", "declaration"] as const)("%s can't be None: a confirmation leaves it Missing", (section) => {
    const noneAnswer = { answer: "none_exists" as const, reason: "None." };
    expect(sectionStatus(section, { postedCount: 0, noneAsOf: "2026-08-26", noneAnswer }, TODAY, "718")).toEqual({
      kind: "missing",
    });
  });

  it("asks for each answer to be confirmed again after 12 months", () => {
    const noneAnswer = { answer: "none_exists" as const, reason: "Never done." };
    expect(sectionStatus("reserve_study", { postedCount: 0, noneAsOf: "2025-12-03", noneAnswer }, TODAY, "718")).toEqual({
      kind: "out_of_date",
      reason: "“None exists, as of December 3, 2025” is more than 12 months old: confirm it again",
    });
  });
});
