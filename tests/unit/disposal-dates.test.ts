import { describe, expect, it } from "vitest";

import {
  bidDisposal,
  describeDisposal,
  documentStopsBeingCurrentOn,
  recordDisposal,
  retentionYears,
  type DocumentVersionCurrency,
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
