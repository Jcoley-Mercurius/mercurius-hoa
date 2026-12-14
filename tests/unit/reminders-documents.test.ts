import { describe, expect, it } from "vitest";

import { wordsFor } from "@/lib/words";
import type { SectionStatus } from "@/server/association-documents/section-status";
import { addDays, localInstant } from "@/server/clock/calendar";
import type { SnapshotDirector, SnapshotDocuments } from "@/server/reminders/documents";
import { openReminders, type Due, type ReminderAction, type ReminderSnapshot } from "@/server/reminders/reminders";

/**
 * The documents, copy-or-notice and launch lines of the Reminders catalogue
 * (D-136, D-139, D-147): for each line, when it appears, when it is due, the
 * group that puts it in, and what clears it. The documents lines and L1 to L4
 * stand only while the site is live; S11 and C1–C3 don't wait for it.
 */

const EASTERN = "America/New_York";
// R pinned as in the Heron Reach seed tests: 16 November 2026, 14:00 US Eastern.
const R = new Date("2026-11-16T19:00:00Z");
const day = (days: number) => addDays(R, days, EASTERN);
/** Noon on a day of the Association's calendar. */
const on = (date: string) => localInstant(date, "12:00", EASTERN);

const LAUNCH: NonNullable<SnapshotDocuments["launch"]> = {
  id: "launch-1",
  at: day(-90),
  previousWebsite: "none",
  previousWebsiteClosed: false,
};

/** Live since R−90, with every yearly document posted at R. */
function documents(parts: Partial<SnapshotDocuments> = {}): SnapshotDocuments {
  return {
    chapter: "720",
    correctedTo718On: null,
    launch: LAUNCH,
    calendar: { fiscalYearStartMonth: 1, financialReportBylawsDate: null },
    sections: [],
    budgetYears: [2026],
    reportYears: [2025],
    policies: [],
    directors: [],
    noneConfirmed: [],
    awaitingPosting: [],
    flaggedContracts: [],
    unsortedCount: 0,
    openDuties: [],
    contractsTicked: true,
    condominiumLinesTicked: [],
    ...parts,
  };
}

function snapshot(parts: Partial<SnapshotDocuments> = {}, actions: ReminderAction[] = []): ReminderSnapshot {
  return {
    associationId: "assoc",
    words: wordsFor("720"),
    timeZone: EASTERN,
    noticeSettings: { governingChapter: "720", membersMeetingNoticeDays: 14, boardMeetingBylawsOwnRule: false },
    draftNotices: [],
    notices: [],
    bidRequests: [],
    contracts: [],
    accessRequests: [],
    parcelCounts: { declared: null, onRoster: null },
    documents: documents(parts),
    actions,
    lastActed: new Map(),
  };
}

/** The open Reminders one catalogue line raises at `now`. */
function raised(code: string, parts: Partial<SnapshotDocuments>, now = R, actions: ReminderAction[] = []) {
  return openReminders(snapshot(parts, actions), now).filter((r) => r.code === code);
}

const groups = (code: string, parts: Partial<SnapshotDocuments>, now = R) => raised(code, parts, now).map((r) => r.group);

const instant = (at: Date): Due => ({ kind: "instant", at });
const date = (value: string): Due => ({ kind: "date", on: value });
const MISSING: SectionStatus = { kind: "missing" };
const POSTED: SectionStatus = { kind: "posted" };

describe("every documents line and L1 wait for launch, and stop while offline (D-071, D-138)", () => {
  const everything = documents({
    sections: [{ section: "articles", heading: "Articles of incorporation", status: MISSING }],
    budgetYears: [],
    reportYears: [],
    policies: [{ documentId: "policy", title: "Liability", expiresOn: "2026-11-20" }],
    directors: [
      { id: "d", name: "Tasha Brooks", tookOfficeOn: "2026-10-07", educationOn: null, writtenOn: null, lastCertificateOn: null },
    ],
    noneConfirmed: [
      { section: "conflict_documents", heading: "Conflict-of-interest documents", noneAsOf: "2025-11-20", answer: "none_as_of" },
    ],
    flaggedContracts: [{ id: "c", party: "Gate Co", subject: "Gate", headings: ["Director and officer contracts"], neededSince: day(-3) }],
    contractsTicked: false,
  });

  it("raises S1, S3 to S10 and L1 while live", () => {
    expect(openReminders(snapshot(everything), R).map((r) => r.code).sort()).toEqual(
      ["L1", "S1", "S3", "S4", "S5", "S6", "S9", "S10"].sort(),
    );
  });

  it("raises none of them before launch, or while offline", () => {
    expect(openReminders(snapshot({ ...everything, launch: null }), R)).toEqual([]);
  });
});

describe("S1: a base governing document Missing (D-094, D-139)", () => {
  const s1 = (section: "articles" | "bylaws" | "declaration" | "rules", status: SectionStatus) =>
    raised("S1", { sections: [{ section, heading: "Heading", status }] });

  it("appears at launch, due at launch, so Overdue at once, and links the section", () => {
    expect(s1("bylaws", MISSING)).toMatchObject([
      {
        key: "S1:bylaws",
        title: "Missing: publish the base document",
        record: { kind: "document_section", id: "bylaws", name: "Heading" },
        href: "/associations/assoc/documents#section-bylaws",
        due: instant(day(-90)),
        group: "overdue",
        noActionNeeded: false,
      },
    ]);
  });

  it("asks for the rules, or a confirmation that there are none", () => {
    expect(s1("rules", MISSING)[0]?.title).toBe("Missing: publish the rules, or confirm there are none");
  });

  it.each<[string, SectionStatus]>([
    ["once Published", POSTED],
    ["once the rules are confirmed None as of a date", { kind: "none_as_of", date: "2026-11-01", answer: "none_as_of", reason: null }],
  ])("clears %s", (_, status) => {
    expect(s1("rules", status)).toEqual([]);
  });

  it("is raised for a–d only", () => {
    expect(raised("S1", { sections: [{ section: "insurance", heading: "Insurance policies", status: MISSING }] })).toEqual([]);
  });
});

describe("S1 for a condominium: its approved minutes, and rules with no None (D-266)", () => {
  const s1 = (section: "minutes" | "rules", chapter: "718" | "720" = "718") =>
    raised("S1", { chapter, sections: [{ section, heading: "Heading", status: MISSING }] });

  it("asks for the approved minutes of the past 12 months", () => {
    expect(s1("minutes")[0]?.title).toBe("Missing: publish the approved minutes of the past 12 months");
  });

  it("asks for the rules, which a condominium can't answer as None", () => {
    expect(s1("rules")[0]?.title).toBe("Missing: publish the rules");
  });
});

describe("S2: the records retention rules not adopted (§ 720.303(4)(c), D-139)", () => {
  it.each<[string, SectionStatus, string | null]>([
    ["appears at launch with no deadline", MISSING, "later"],
    ["clears once adopted rules are Published", POSTED, null],
  ])("%s", (_, status, group) => {
    const lines = raised("S2", { sections: [{ section: "retention_rules", heading: "Records retention rules", status }] });
    expect(lines.map((r) => [r.group, r.due, r.title])).toEqual(
      group ? [[group, null, "Adopt and publish the records retention rules"]] : [],
    );
  });
});

describe("S3: the current fiscal year's budget (§ 720.303(4)(b)1.f, D-136, D-139)", () => {
  it.each<[string, string, number[], Partial<SnapshotDocuments>, Due | null, string | null]>([
    ["31 days before the year starts: not yet", "2026-12-01", [2026], {}, null, null],
    ["30 days before the year starts: appears", "2026-12-02", [2026], {}, date("2027-01-01"), "later"],
    ["7 days before: due within 7 days", "2026-12-25", [2026], {}, date("2027-01-01"), "due_soon"],
    ["once the year has started: Overdue", "2027-01-02", [2026], {}, date("2027-01-01"), "overdue"],
    ["mid-year with that year's budget missing: Overdue", "2027-06-15", [2026], {}, date("2027-01-01"), "overdue"],
    ["cleared once that year's adopted budget is Published", "2027-01-02", [2026, 2027], {}, null, null],
    [
      "a fiscal year starting in July",
      "2026-06-05",
      [2025],
      { calendar: { fiscalYearStartMonth: 7, financialReportBylawsDate: null } },
      date("2026-07-01"),
      "later",
    ],
  ])("%s", (_, today, budgetYears, parts, due, group) => {
    const lines = raised("S3", { budgetYears, ...parts }, on(today));
    expect(lines.map((r) => [r.due, r.group])).toEqual(due ? [[due, group]] : []);
    expect(lines.map((r) => r.record)).toEqual(due ? [{ kind: "document_section", id: "budgets", name: "Budgets" }] : []);
  });

  it("names the fiscal year with its months", () => {
    expect(raised("S3", {}, on("2026-12-10"))[0]?.title).toBe(
      "Publish the adopted budget for fiscal year 2027 (January to December 2027)",
    );
  });
});

describe("S4: the preceding year's financial report (§ 720.303(7), D-136, D-139)", () => {
  const BYLAWS_JUNE_30 = { calendar: { fiscalYearStartMonth: 1, financialReportBylawsDate: { month: 6, day: 30 } } };
  it.each<[string, string, number[], Partial<SnapshotDocuments>, Due | null, string | null]>([
    ["59 days after the year ends: not yet", "2027-02-28", [2025], {}, null, null],
    ["60 days after the year ends: appears", "2027-03-01", [2025], {}, date("2027-03-31"), "later"],
    ["7 days before its 90-day date: due within 7 days", "2027-03-24", [2025], {}, date("2027-03-31"), "due_soon"],
    ["after its 90-day date: Overdue", "2027-04-01", [2025], {}, date("2027-03-31"), "overdue"],
    ["cleared once Published", "2027-04-01", [2025, 2026], {}, null, null],
    ["the bylaws' own date: not yet, 30 days and more before it", "2027-05-30", [2025], BYLAWS_JUNE_30, null, null],
    ["the bylaws' own date: appears 30 days before it", "2027-05-31", [2025], BYLAWS_JUNE_30, date("2027-06-30"), "later"],
    ["still asks for an older report until the next one appears", "2027-02-01", [2024], {}, date("2026-03-31"), "overdue"],
  ])("%s", (_, today, reportYears, parts, due, group) => {
    expect(raised("S4", { reportYears, ...parts }, on(today)).map((r) => [r.due, r.group])).toEqual(due ? [[due, group]] : []);
  });

  it("names the fiscal year with its months", () => {
    expect(raised("S4", { reportYears: [] }, on("2027-03-01"))[0]?.title).toBe(
      "Publish the financial report for fiscal year 2026 (January to December 2026)",
    );
  });
});

describe("S5: an insurance policy expiring (D-095, D-136, D-139)", () => {
  const s5 = (expiresOn: string) =>
    raised("S5", { policies: [{ documentId: "liability", title: "General liability policy", expiresOn }] });

  it("Heron Reach's, expiring R+20, is due on its expiry date under Later, on the policy", () => {
    expect(s5("2026-12-06")).toMatchObject([
      {
        key: "S5:liability",
        title: "Publish the replacement policy: it expires December 6, 2026",
        record: { kind: "association_document", id: "liability", name: "General liability policy" },
        href: "/associations/assoc/documents/liability",
        due: date("2026-12-06"),
        group: "later",
      },
    ]);
  });

  it.each<[string, string, string | null]>([
    ["31 days before expiry: not yet", "2026-12-17", null],
    ["30 days before expiry: appears", "2026-12-16", "later"],
    ["5 days before expiry: due within 7 days", "2026-11-21", "due_soon"],
    ["on its expiry date: still covers, due today", "2026-11-16", "due_soon"],
    ["expired: Overdue", "2026-11-15", "overdue"],
  ])("%s", (_, expiresOn, group) => {
    expect(s5(expiresOn).map((r) => r.group)).toEqual(group ? [group] : []);
  });

  it("clears once a replacement version with a later expiry is Published", () => {
    expect(s5("2027-12-06")).toEqual([]);
  });
});

describe("S6 to S8: director certifications (§ 720.3033(1)(a), L-27, D-093, D-139)", () => {
  const director = (parts: Partial<SnapshotDirector>): SnapshotDirector => ({
    id: "brooks",
    name: "Tasha Brooks",
    tookOfficeOn: "2026-10-07",
    educationOn: null,
    writtenOn: null,
    lastCertificateOn: null,
    ...parts,
  });

  it("S6: Tasha Brooks, appointed at R−40, is due her certificate at R+50 under Later, on her entry", () => {
    expect(raised("S6", { directors: [director({})] })).toMatchObject([
      {
        key: "S6:brooks",
        title: "Add the director's education certificate",
        record: { kind: "director", id: "brooks", name: "Tasha Brooks, director" },
        href: "/associations/assoc/documents/directors/brooks",
        due: date("2027-01-05"),
        group: "later",
      },
    ]);
  });

  it.each<[string, string, string | null, string | null]>([
    ["S6 appears with the entry", "2026-11-16", null, "later"],
    ["S6 is due within 7 days 85 days on", "2026-08-23", null, "due_soon"],
    ["S6 is Overdue after the 90-day date", "2026-08-01", null, "overdue"],
    ["S6 clears once a certificate is added", "2026-10-07", "2026-11-01", null],
  ])("%s", (_, tookOfficeOn, educationOn, group) => {
    expect(groups("S6", { directors: [director({ tookOfficeOn, educationOn, lastCertificateOn: educationOn })] })).toEqual(
      group ? [group] : [],
    );
  });

  it.each<[string, string, string | null]>([
    ["S7: 4 years less 31 days: not yet", "2022-12-17", null],
    ["S7: 4 years less 30 days: appears", "2022-12-16", "later"],
    ["S7: within 7 days of 4 years", "2022-11-20", "due_soon"],
    ["S7: past 4 years: Overdue", "2022-11-01", "overdue"],
  ])("%s", (_, educationOn, group) => {
    expect(groups("S7", { directors: [director({ educationOn, lastCertificateOn: "2026-11-01" })] })).toEqual(
      group ? [group] : [],
    );
  });

  it("S7 is due 4 years after the certificate, and clears once a newer one is added", () => {
    const lines = raised("S7", { directors: [director({ educationOn: "2022-12-16", lastCertificateOn: "2026-11-01" })] });
    expect(lines.map((r) => [r.due, r.title])).toEqual([
      [date("2026-12-16"), "Add a new education certificate: the one from December 16, 2022 is valid for 4 years"],
    ]);
    expect(raised("S7", { directors: [director({ educationOn: "2026-11-10", lastCertificateOn: "2026-11-10" })] })).toEqual([]);
  });

  it("S7 ignores a written certification under Chapter 720, however old", () => {
    expect(raised("S7", { directors: [director({ writtenOn: "2015-01-01", educationOn: "2026-01-10", lastCertificateOn: "2026-01-10" })] })).toEqual([]);
  });

  it.each<[string, string | null, string | null]>([
    ["S8: no certificate yet: none", null, null],
    ["S8: 31 days before the anniversary: not yet", "2025-12-17", null],
    ["S8: 30 days before the anniversary: appears", "2025-12-16", "later"],
    ["S8: within 7 days of it", "2025-11-20", "due_soon"],
    ["S8: past it: Overdue", "2025-11-01", "overdue"],
    ["S8: clears once another certificate is added", "2026-11-10", null],
  ])("%s", (_, lastCertificateOn, group) => {
    expect(groups("S8", { directors: [director({ educationOn: lastCertificateOn, lastCertificateOn })] })).toEqual(
      group ? [group] : [],
    );
  });

  it("S8 is due on the anniversary of the latest certificate of either kind", () => {
    const lines = raised("S8", { directors: [director({ educationOn: "2024-03-01", lastCertificateOn: "2025-12-01" })] });
    expect(lines.map((r) => [r.due, r.title])).toEqual([[date("2026-12-01"), "Add this year's continuing-education certificate"]]);
  });
});

describe("S6 to S8 for a condominium (§ 718.112(2)(d)5.b., D-282, L-49)", () => {
  const director = (parts: Partial<SnapshotDirector>): SnapshotDirector => ({
    id: "brooks",
    name: "Tasha Brooks",
    tookOfficeOn: "2026-10-07",
    educationOn: null,
    writtenOn: null,
    lastCertificateOn: null,
    ...parts,
  });
  const condo = (parts: Partial<SnapshotDirector>, more: Partial<SnapshotDocuments> = {}) => ({
    chapter: "718" as const,
    directors: [director(parts)],
    ...more,
  });

  it("S6 names both documents while neither is on the entry, due 90 days after taking office", () => {
    expect(raised("S6", condo({}))).toMatchObject([
      {
        key: "S6:brooks",
        title: "Add the director's written certification and education certificate",
        due: date("2027-01-05"),
        group: "later",
      },
    ]);
  });

  it.each<[string, Partial<SnapshotDirector>, string]>([
    ["the written certification alone", { educationOn: "2026-10-20", lastCertificateOn: "2026-10-20" }, "written certification"],
    ["the education certificate alone", { writtenOn: "2026-10-20" }, "education certificate"],
  ])("S6 names %s once the other is on the entry", (_, parts, missing) => {
    expect(raised("S6", condo(parts)).map((r) => r.title)).toEqual([`Add the director's ${missing}`]);
  });

  it("S6 clears once both are on the entry", () => {
    expect(raised("S6", condo({ writtenOn: "2026-10-20", educationOn: "2026-10-20", lastCertificateOn: "2026-10-20" }))).toEqual([]);
  });

  it("S6 says the director is suspended once it is Overdue, and the app changes nothing else", () => {
    expect(raised("S6", condo({ tookOfficeOn: "2026-08-01", writtenOn: "2026-08-02" }))).toMatchObject([
      {
        title: "Add the director's education certificate: the director is suspended from the board until they file it",
        due: date("2026-10-30"),
        group: "overdue",
      },
    ]);
    expect(raised("S6", condo({ tookOfficeOn: "2026-08-01" }))[0]?.title).toBe(
      "Add the director's written certification and education certificate: the director is suspended from the board until they file both",
    );
  });

  it("S6 is due 90 days after a correction to Chapter 718 if that is later, and not Overdue before then", () => {
    expect(raised("S6", condo({ tookOfficeOn: "2026-03-01" }, { correctedTo718On: "2026-11-10" }))).toMatchObject([
      { title: "Add the director's written certification and education certificate", due: date("2027-02-08"), group: "later" },
    ]);
    expect(raised("S6", condo({ tookOfficeOn: "2026-11-15" }, { correctedTo718On: "2026-11-10" }))[0]?.due).toEqual(date("2027-02-13"));
  });

  it("S6 ignores a correction date under Chapter 720", () => {
    expect(raised("S6", { directors: [director({ tookOfficeOn: "2026-03-01" })], correctedTo718On: "2026-11-10" })[0]?.due).toEqual(
      date("2026-05-30"),
    );
  });

  it.each<[string, string, string | null]>([
    ["S7: 7 years less 31 days: not yet", "2019-12-17", null],
    ["S7: 7 years less 30 days: appears", "2019-12-16", "later"],
    ["S7: past 7 years: Overdue, for a director serving without a break too (L-49)", "2019-11-01", "overdue"],
    ["S7: 4 years old: nothing yet, unlike Chapter 720", "2022-11-01", null],
  ])("%s", (_, educationOn, group) => {
    expect(
      groups("S7", condo({ educationOn, writtenOn: educationOn, lastCertificateOn: "2026-11-01" })),
    ).toEqual(group ? [group] : []);
  });

  it("S7 is due 7 years after the education certificate", () => {
    expect(raised("S7", condo({ educationOn: "2019-12-16", writtenOn: "2025-01-01", lastCertificateOn: "2026-11-01" })).map((r) => [r.due, r.title])).toEqual([
      [date("2026-12-16"), "Add a new education certificate: the one from December 16, 2019 is valid for 7 years"],
    ]);
  });

  it("S7 names a written certification 7 years old within 30 days, due 7 years after it (D-286)", () => {
    expect(
      raised("S7", condo({ writtenOn: "2019-12-16", educationOn: "2022-03-01", lastCertificateOn: "2026-03-01" })).map((r) => [r.due, r.group, r.title]),
    ).toEqual([[date("2026-12-16"), "later", "Add a new written certification: the one from December 16, 2019 is valid for 7 years"]]);
    expect(raised("S7", condo({ writtenOn: "2019-12-17", educationOn: "2022-03-01", lastCertificateOn: "2026-03-01" }))).toEqual([]);
  });

  it("S7 names both once both are 7 years old within 30 days, due on the earlier date", () => {
    expect(
      raised("S7", condo({ writtenOn: "2019-12-10", educationOn: "2019-11-01", lastCertificateOn: "2026-03-01" })).map((r) => [r.due, r.group, r.title]),
    ).toEqual([
      [
        date("2026-11-01"),
        "overdue",
        "Add a new written certification and education certificate: the ones from December 10, 2019 and November 1, 2019 are valid for 7 years",
      ],
    ]);
    expect(raised("S7", condo({ writtenOn: "2019-12-16", educationOn: "2019-12-16", lastCertificateOn: "2026-03-01" }))[0]?.title).toBe(
      "Add a new written certification and education certificate: the ones from December 16, 2019 are valid for 7 years",
    );
  });

  it("S7 drops the written certification once a newer one is added, and clears once both are", () => {
    expect(raised("S7", condo({ writtenOn: "2026-11-10", educationOn: "2019-12-16", lastCertificateOn: "2026-03-01" })).map((r) => r.title)).toEqual([
      "Add a new education certificate: the one from December 16, 2019 is valid for 7 years",
    ]);
    expect(raised("S7", condo({ writtenOn: "2026-11-10", educationOn: "2026-11-10", lastCertificateOn: "2026-11-10" }))).toEqual([]);
  });

  it("S8 keeps its timing, and asks for the hour on recent changes to Chapter 718", () => {
    expect(raised("S8", condo({ educationOn: "2024-03-01", writtenOn: "2024-03-01", lastCertificateOn: "2025-12-01" })).map((r) => [r.due, r.title])).toEqual([
      [date("2026-12-01"), "Add this year's continuing-education certificate: 1 hour on recent changes to Chapter 718"],
    ]);
  });
});

describe("S9: j and k “None as of” confirmed again (D-094, D-139)", () => {
  const s9 = (noneAsOf: string) =>
    raised("S9", {
      noneConfirmed: [{ section: "director_officer_contracts", heading: "Director and officer contracts", noneAsOf, answer: "none_as_of" }],
    });

  it.each<[string, string, string | null]>([
    ["11 months less a day: not yet", "2025-12-17", null],
    ["30 days before 12 months: appears", "2025-12-16", "later"],
    ["within 7 days of 12 months", "2025-11-20", "due_soon"],
    ["past 12 months: Overdue", "2025-11-01", "overdue"],
    ["cleared once confirmed again", "2026-11-16", null],
  ])("%s", (_, noneAsOf, group) => {
    expect(s9(noneAsOf).map((r) => r.group)).toEqual(group ? [group] : []);
  });

  it("is due 12 months after the confirmation, on the section", () => {
    expect(s9("2025-12-16")).toMatchObject([
      {
        title: "Confirm again that there is nothing to post: “None as of December 16, 2025” lasts 12 months",
        record: { kind: "document_section", id: "director_officer_contracts" },
        due: date("2026-12-16"),
      },
    ]);
  });

  it("clears once something is Published there", () => {
    expect(raised("S9", { noneConfirmed: [] })).toEqual([]);
  });
});

describe("S10: a flagged Contract's document not Published (D-096, D-139)", () => {
  it("is due when it was flagged, so Overdue at once, on the Contract", () => {
    const lines = raised("S10", {
      flaggedContracts: [
        {
          id: "gate",
          party: "Gate Co",
          subject: "Gate monitoring",
          headings: ["Director and officer contracts", "Conflict-of-interest documents"],
          neededSince: day(-1),
        },
      ],
    });
    expect(lines).toMatchObject([
      {
        key: "S10:gate",
        title: "Publish its document: it is flagged for Director and officer contracts and Conflict-of-interest documents",
        record: { kind: "contract", id: "gate", name: "Gate Co: Gate monitoring" },
        due: instant(day(-1)),
        group: "overdue",
        noActionNeeded: false,
      },
    ]);
  });

  it("clears once Published", () => {
    expect(raised("S10", { flaggedContracts: [] })).toEqual([]);
  });
});

describe("S11: documents in the Unsorted tray (D-141, D-147)", () => {
  it.each<[string, number, Partial<SnapshotDocuments>, string | null]>([
    ["one file, with no deadline", 1, {}, "1 unsorted document: sort each into its section"],
    ["several", 3, {}, "3 unsorted documents: sort each into its section"],
    ["before launch too", 1, { launch: null }, "1 unsorted document: sort each into its section"],
    ["cleared once every file is sorted", 0, {}, null],
  ])("%s", (_, unsortedCount, parts, title) => {
    const lines = raised("S11", { unsortedCount, ...parts });
    expect(lines.map((r) => [r.title, r.due, r.group, r.noActionNeeded])).toEqual(title ? [[title, null, "later", false]] : []);
  });

  it("links the tray", () => {
    expect(raised("S11", { unsortedCount: 1 })[0]).toMatchObject({
      record: { kind: "unsorted", id: "assoc", name: "Unsorted tray" },
      href: "/associations/assoc/documents#unsorted-heading",
    });
  });
});

describe("S12: a condominium's record posted within 30 days (§ 718.111(12)(g)1., D-266, L-39)", () => {
  const awaiting = (documentDate: string) => [{ documentId: "doc", title: "Board minutes", documentDate }];

  it("is due 30 days from the record's date, and links the document", () => {
    expect(raised("S12", { chapter: "718", awaitingPosting: awaiting("2026-11-10") })).toMatchObject([
      {
        key: "S12:doc",
        title: "Publish it: a condominium posts a record within 30 days of its date, November 10, 2026",
        record: { kind: "association_document", id: "doc", name: "Board minutes" },
        due: date("2026-12-10"),
        noActionNeeded: false,
      },
    ]);
  });

  it("is due at launch, so Overdue at once, for a record whose 30 days ran out before launch", () => {
    expect(raised("S12", { chapter: "718", awaitingPosting: awaiting("2026-01-05") })).toMatchObject([
      { due: instant(day(-90)), group: "overdue" },
    ]);
  });

  it("is Overdue the day after its 30th day", () => {
    // R is 16 November: a record of 17 October is due today, one of 16 October was due yesterday.
    expect(groups("S12", { chapter: "718", awaitingPosting: awaiting("2026-10-17") })).toEqual(["due_soon"]);
    expect(groups("S12", { chapter: "718", awaitingPosting: awaiting("2026-10-16") })).toEqual(["overdue"]);
    expect(groups("S12", { chapter: "718", awaitingPosting: awaiting("2026-10-17") }, day(1))).toEqual(["overdue"]);
  });

  it("is a condominium's only, and waits for launch", () => {
    expect(raised("S12", { chapter: "720", awaitingPosting: awaiting("2026-11-10") })).toEqual([]);
    expect(raised("S12", { chapter: "718", launch: null, awaitingPosting: awaiting("2026-11-10") })).toEqual([]);
  });
});

describe("C1 to C3: copy-or-notice duties (§ 720.306(1)(b), § 720.303(6)(a), (7), D-097, D-139)", () => {
  it.each<[string, "C1" | "C2" | "C3", "amendment" | "budget" | "financial_report", string, string, boolean]>([
    ["C1: an amendment's, due later", "C1", "amendment", "2026-12-10", "later", false],
    ["C2: a budget's, due within 7 days", "C2", "budget", "2026-11-20", "due_soon", false],
    ["C3: a financial report's, due today", "C3", "financial_report", "2026-11-16", "due_soon", false],
    ["C3: Overdue, so it can be closed as Not done", "C3", "financial_report", "2026-11-15", "overdue", true],
  ])("%s", (_, code, kind, dueOn, group, notDone) => {
    const lines = raised(code, { openDuties: [{ documentId: "doc", title: "The document", kind, dueOn }] });
    expect(lines).toMatchObject([
      {
        key: `${code}:doc`,
        kind: "checklist",
        record: { kind: "association_document", id: "doc", name: "The document" },
        due: date(dueOn),
        group,
        notDone,
        noActionNeeded: false,
      },
    ]);
  });

  it("raises each kind under its own line, before launch too", () => {
    const openDuties = [
      { documentId: "a", title: "Amendment 1", kind: "amendment" as const, dueOn: "2026-12-10" },
      { documentId: "b", title: "Budget 2027", kind: "budget" as const, dueOn: "2027-01-01" },
      { documentId: "r", title: "Report 2025", kind: "financial_report" as const, dueOn: "2026-04-30" },
    ];
    expect(openReminders(snapshot({ openDuties, launch: null }), R).map((r) => [r.code, r.record.id, r.title])).toEqual([
      ["C3", "r", "Send each member a copy of the financial report, or notice it is available, then tick it done"],
      ["C1", "a", "Send members copies or notice of the amendment's adoption, then tick it done"],
      ["C2", "b", "Send each member a copy of the budget, or notice it is available, then tick it done"],
    ]);
  });

  it("clears once ticked done or closed as Not done", () => {
    expect(openReminders(snapshot({ openDuties: [] }), R)).toEqual([]);
  });
});

describe("C3 for a condominium, and no C1 or C2 (§ 718.111(13), D-283)", () => {
  it("asks each Unit Owner's copy or notice, ticked with the delivery affidavit, before launch too", () => {
    const lines = openReminders(
      snapshot({
        chapter: "718",
        launch: null,
        openDuties: [{ documentId: "r", title: "Report 2025", kind: "financial_report", dueOn: "2026-06-29" }],
      }),
      R,
    );
    expect(lines.map((r) => [r.code, r.title, r.due])).toEqual([
      [
        "C3",
        "Send each Unit Owner a copy of the financial report, or notice it is available, then tick it done with the delivery affidavit",
        date("2026-06-29"),
      ],
    ]);
  });

  it("raises no C1 or C2, even for a duty left open from Chapter 720", () => {
    const openDuties = [
      { documentId: "a", title: "Amendment 1", kind: "amendment" as const, dueOn: "2026-12-10" },
      { documentId: "b", title: "Budget 2027", kind: "budget" as const, dueOn: "2027-01-01" },
    ];
    expect(openReminders(snapshot({ chapter: "718", openDuties }), R).filter((r) => /^C/.test(r.code))).toEqual([]);
  });
});

describe("L1: current contracts entered (D-099, D-139)", () => {
  it.each<[string, Partial<SnapshotDocuments>, boolean]>([
    ["stays after launch while unticked, with no deadline", { contractsTicked: false }, true],
    ["clears once ticked", { contractsTicked: true }, false],
    ["isn't raised before launch: the launch checklist has it", { contractsTicked: false, launch: null }, false],
  ])("%s", (_, parts, open) => {
    expect(raised("L1", parts).map((r) => [r.kind, r.due, r.group, r.href])).toEqual(
      open ? [["checklist", null, "later", "/associations/assoc/contracts"]] : [],
    );
  });
});

describe("L2: retire or redirect the previous website (D-147)", () => {
  const launch = (parts: Partial<NonNullable<SnapshotDocuments["launch"]>>) => ({
    launch: { ...LAUNCH, at: day(-2), previousWebsite: "www.heronreach-old.example.com", ...parts },
  });

  it("is due 7 days after a launch that recorded the address, on the Public Site", () => {
    expect(raised("L2", launch({}))).toMatchObject([
      {
        key: "L2:assoc:launch-1",
        kind: "checklist",
        title: "Retire or redirect the previous website, www.heronreach-old.example.com",
        record: { kind: "site", id: "assoc", name: "Public Site" },
        href: "/associations/assoc/homepage",
        due: date("2026-11-21"),
        group: "due_soon",
        noActionNeeded: true,
        notDone: false,
      },
    ]);
  });

  it.each<[string, Partial<NonNullable<SnapshotDocuments["launch"]>>, string | null, boolean]>([
    ["launched 30 days ago: Overdue, so it can be closed as Not done", { at: day(-30) }, "overdue", true],
    ["launched 7 days ago: due today", { at: day(-7) }, "due_soon", false],
    ["no previous website", { previousWebsite: "none" }, null, false],
    ["the previous website left unanswered (D-181)", { previousWebsite: null }, null, false],
    ["cleared once ticked done or closed as Not done", { previousWebsiteClosed: true }, null, false],
  ])("%s", (_, parts, group, notDone) => {
    expect(raised("L2", launch(parts)).map((r) => [r.group, r.notDone])).toEqual(group ? [[group, notDone]] : []);
  });

  it("isn't raised before launch or while offline", () => {
    expect(raised("L2", { launch: null })).toEqual([]);
  });

  it("clears with No action needed for that launch only: a fresh launch raises it again", () => {
    const answered: ReminderAction[] = [{ kind: "no_action_needed", subject: "L2:assoc:launch-1", recordedAt: day(-1) }];
    expect(raised("L2", launch({}), R, answered)).toEqual([]);
    expect(raised("L2", launch({ id: "launch-2", at: day(0) }), R, answered)).toHaveLength(1);
  });
});

describe("L3 and L4: a condominium's launch lines (D-269)", () => {
  const condominium = (parts: Partial<SnapshotDocuments>) => ({ chapter: "718" as const, ...parts });

  it("stays after launch while unticked, with no deadline, on the Public Site", () => {
    expect(
      openReminders(snapshot(condominium({})), R)
        .filter((r) => r.code === "L3" || r.code === "L4")
        .map((r) => [r.code, r.kind, r.title, r.record, r.href, r.due, r.group, r.noActionNeeded]),
    ).toEqual([
      [
        "L3",
        "checklist",
        "Tick that the website address is entered in the association's online account with the Division",
        { kind: "site", id: "assoc", name: "Public Site" },
        "/associations/assoc/homepage",
        null,
        "later",
        false,
      ],
      [
        "L4",
        "checklist",
        "Tick that a Board rule designates where notices are posted on the condominium property, and the website posting procedure",
        { kind: "site", id: "assoc", name: "Public Site" },
        "/associations/assoc/homepage",
        null,
        "later",
        false,
      ],
    ]);
  });

  it("clears each once ticked", () => {
    expect(raised("L3", condominium({ condominiumLinesTicked: ["division_account"] }))).toEqual([]);
    expect(raised("L4", condominium({ condominiumLinesTicked: ["division_account"] }))).toHaveLength(1);
    expect(raised("L4", condominium({ condominiumLinesTicked: ["notice_location_rule"] }))).toEqual([]);
  });

  it("isn't raised before launch or while offline: the launch checklist has them", () => {
    expect(raised("L3", condominium({ launch: null }))).toEqual([]);
    expect(raised("L4", condominium({ launch: null }))).toEqual([]);
  });

  it("is never raised for a Chapter 720 Association", () => {
    expect(raised("L3", {})).toEqual([]);
    expect(raised("L4", {})).toEqual([]);
  });
});
