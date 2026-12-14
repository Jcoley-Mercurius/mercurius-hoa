import { describe, expect, it } from "vitest";

import {
  bidDisposal,
  describeDisposal,
  documentDisposal,
  documentStopsBeingCurrentOn,
  recordDisposal,
  retentionYears,
  type DocumentVersionCurrency,
  type DocumentVersionRetention,
} from "@/server/retention/disposal-dates";

/**
 * Ticket 20: disposal dates (D-089; L-25). Bids count 1 year from the close of
 * bidding; every other record counts 7 years, or the Association's longer
 * setting, from when it stops being current. The dates are information only.
 */

describe("a Bid (§ 720.303(4)(a)9)", () => {
  it.each([
    ["1 year from the close of bidding", "2026-11-04", "2027-11-04"],
    ["29 February closes to 28 February", "2028-02-29", "2029-02-28"],
    ["the last day of a year", "2026-12-31", "2027-12-31"],
  ] as const)("%s", (_case, closedOn, date) => {
    expect(bidDisposal(closedOn)).toEqual({ kind: "on", date, from: closedOn, years: 1, counts: "from_close_of_bidding" });
  });

  it("has no date while bidding is open", () => {
    expect(bidDisposal(null)).toEqual({ kind: "after_bidding_closes", years: 1 });
  });
});

describe("any other record (§ 720.303(4)(a))", () => {
  it.each([
    ["7 years from when it stopped being current", "2026-11-04", null, "2033-11-04", 7],
    ["the governing documents' longer period", "2026-11-04", 10, "2036-11-04", 10],
    ["29 February counts to 28 February", "2028-02-29", null, "2035-02-28", 7],
  ] as const)("%s", (_case, stoppedOn, longer, date, years) => {
    expect(recordDisposal(stoppedOn, longer)).toEqual({ kind: "on", date, from: stoppedOn, years, counts: "from_end_of_currency" });
  });

  it("has no date while it is current", () => {
    expect(recordDisposal(null, null)).toEqual({ kind: "after_currency_ends", years: 7 });
    expect(recordDisposal(null, 12)).toEqual({ kind: "after_currency_ends", years: 12 });
  });

  it.each([
    [null, 7],
    [8, 8],
    [25, 25],
  ] as const)("keeps records %s → %i years", (longer, years) => {
    expect(retentionYears(longer)).toBe(years);
  });
});

describe("when an Association document stops being current (L-25)", () => {
  const version = (overrides: Partial<DocumentVersionCurrency>): DocumentVersionCurrency => ({
    addedOn: "2026-03-10",
    replacedOn: null,
    expiresOn: null,
    fiscalYear: null,
    directorLeftOn: null,
    ...overrides,
  });

  it.each([
    ["bylaws still in force: current", version({}), null],
    ["rules replaced: the day the new version was added", version({ replacedOn: "2026-10-05" }), "2026-10-05"],
    ["an insurance policy: the day after it expires", version({ expiresOn: "2026-12-06" }), "2026-12-07"],
    [
      "a policy renewed before it expired: still the day after it expires",
      version({ expiresOn: "2026-12-06", replacedOn: "2026-11-20" }),
      "2026-12-07",
    ],
    [
      "a policy's wrong file replaced after it expired: the day it was replaced",
      version({ expiresOn: "2026-12-06", replacedOn: "2027-01-15" }),
      "2027-01-15",
    ],
    [
      "a budget: the first day of the next fiscal year",
      version({ fiscalYear: { year: 2026, startMonth: 1 }, addedOn: "2025-12-09" }),
      "2027-01-01",
    ],
    [
      "a July budget: the next July",
      version({ fiscalYear: { year: 2026, startMonth: 7 }, addedOn: "2026-06-01" }),
      "2027-07-01",
    ],
    [
      "a financial report added after its year: the day it was added",
      version({ fiscalYear: { year: 2025, startMonth: 1 }, addedOn: "2026-03-12" }),
      "2026-03-12",
    ],
    [
      "a budget's file corrected during its year: still the end of its year",
      version({ fiscalYear: { year: 2026, startMonth: 1 }, addedOn: "2025-12-09", replacedOn: "2026-02-01" }),
      "2027-01-01",
    ],
    ["a serving director's certificate: current", version({ directorLeftOn: null }), null],
    ["a certificate of a director who left: the day after they left", version({ directorLeftOn: "2026-09-30" }), "2026-10-01"],
  ] as const)("%s", (_case, facts, stoppedOn) => {
    expect(documentStopsBeingCurrentOn(facts)).toBe(stoppedOn);
  });
});

describe("the Workspace's words", () => {
  it.each([
    [bidDisposal("2026-11-04"), "November 4, 2027, 1 year after bidding closed on November 4, 2026"],
    [bidDisposal(null), "1 year after bidding closes"],
    [recordDisposal("2026-10-05", null), "October 5, 2033, 7 years after it stopped being current on October 5, 2026"],
    [recordDisposal("2026-12-07", 10), "December 7, 2036, 10 years after it stops being current on December 7, 2026"],
    [recordDisposal(null, null), "7 years after it stops being current"],
  ] as const)("%o", (disposal, words) => {
    expect(describeDisposal(disposal, "2026-11-16")).toBe(words);
  });
});

describe("a condominium's records (§ 718.111(12); D-266, D-281, D-089)", () => {
  const condo = (facts: Partial<DocumentVersionRetention>): DocumentVersionRetention => ({
    chapter: "718",
    section: "other_documents",
    documentDate: "2026-03-10",
    publishedOn: null,
    longerRetentionYears: null,
    addedOn: "2026-04-01",
    replacedOn: null,
    expiresOn: null,
    fiscalYear: null,
    directorLeftOn: null,
    ...facts,
  });

  it("keeps approved minutes permanently", () => {
    expect(documentDisposal(condo({ section: "minutes" }))).toEqual({ kind: "permanent" });
    expect(describeDisposal({ kind: "permanent" }, "2026-11-16")).toBe("Never: kept permanently");
  });

  // § 718.111(12)(a)2.–5., (b): every version and amendment, a superseded set of rules included (L-47).
  it.each(["declaration", "bylaws", "articles", "rules"] as const)("keeps the %s permanently, even once replaced", (section) => {
    expect(documentDisposal(condo({ section }))).toEqual({ kind: "permanent" });
    expect(documentDisposal(condo({ section, replacedOn: "2026-10-05", longerRetentionYears: 10 }))).toEqual({ kind: "permanent" });
  });

  it.each(["declaration", "bylaws", "articles", "rules"] as const)(
    "still keeps a Chapter 720 Association's %s 7 years from when it stops being current",
    (section) => {
      expect(documentDisposal(condo({ section, chapter: "720" }))).toEqual({ kind: "after_currency_ends", years: 7 });
      expect(documentDisposal(condo({ section, chapter: "720", replacedOn: "2026-10-05" }))).toEqual({
        kind: "on",
        date: "2033-10-05",
        from: "2026-10-05",
        years: 7,
        counts: "from_end_of_currency",
      });
    },
  );

  it("keeps building permits 7 years, since they are not the developer's items under (a)1.", () => {
    expect(documentDisposal(condo({ section: "building_permits", replacedOn: "2026-10-05" }))).toEqual(recordDisposal("2026-10-05", null));
  });

  it.each(["reserve_study", "inspection_reports"] as const)("keeps the %s 15 years from its date, or longer", (section) => {
    expect(documentDisposal(condo({ section }))).toEqual({
      kind: "on",
      date: "2041-03-10",
      from: "2026-03-10",
      years: 15,
      counts: "from_document_date",
    });
    expect(documentDisposal(condo({ section, longerRetentionYears: 20 }))).toMatchObject({ date: "2046-03-10", years: 20 });
  });

  it("keeps a recording 1 year from its posting", () => {
    expect(documentDisposal(condo({ section: "recordings" }))).toEqual({ kind: "after_posting", years: 1 });
    expect(documentDisposal(condo({ section: "recordings", publishedOn: "2026-04-02" }))).toEqual({
      kind: "on",
      date: "2027-04-02",
      from: "2026-04-02",
      years: 1,
      counts: "from_posting",
    });
  });

  it("keeps a bid summary 1 year from its date", () => {
    expect(documentDisposal(condo({ section: "other_bid_summaries" }))).toMatchObject({ date: "2027-03-10", years: 1 });
  });

  it("keeps everything else 7 years from when it stops being current, as Chapter 720 does", () => {
    expect(documentDisposal(condo({ replacedOn: "2026-10-05" }))).toEqual(recordDisposal("2026-10-05", null));
    expect(documentDisposal(condo({ section: "minutes", chapter: "720" }))).toEqual(recordDisposal(null, null));
  });

  it.each([
    [{ kind: "after_posting", years: 1 } as const, "1 year after it is posted"],
    [documentDisposal(condo({ section: "reserve_study" })), "March 10, 2041, 15 years after its date, March 10, 2026"],
    [
      documentDisposal(condo({ section: "recordings", publishedOn: "2026-04-02" })),
      "April 2, 2027, 1 year after it was posted on April 2, 2026",
    ],
  ])("says %o", (disposal, words) => {
    expect(describeDisposal(disposal, "2026-11-16")).toBe(words);
  });
});
