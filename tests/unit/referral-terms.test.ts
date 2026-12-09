import { describe, expect, it } from "vitest";

import {
  currentTerms,
  formatRate,
  parseRate,
  standingAcceptances,
  termsStanding,
  type AcceptanceEntry,
  type TermsVersion,
} from "@/server/referrals/terms";

/** Referral Terms versions and acceptances (D-112). */

const version = (id: string, effectiveOn: string, publishedAt = `${effectiveOn}T12:00:00Z`): TermsVersion => ({
  id,
  label: id,
  effectiveOn,
  rateBasisPoints: 500,
  publishedAt: new Date(publishedAt),
});

const entry = (
  id: string,
  termsId: string,
  acceptedOn: string,
  correctsId: string | null = null,
  recordedAt = `${acceptedOn}T15:00:00Z`,
): AcceptanceEntry => ({ id, termsId, acceptedOn, correctsId, recordedAt: new Date(recordedAt) });

describe("currentTerms", () => {
  const versions = [version("2026", "2026-01-01"), version("2027", "2027-01-01")];

  it.each([
    ["2025-12-31", null],
    ["2026-01-01", "2026"],
    ["2026-12-31", "2026"],
    ["2027-01-01", "2027"],
    ["2030-06-30", "2027"],
  ])("on %s is %s", (today, expected) => {
    expect(currentTerms(versions, today)?.id ?? null).toBe(expected);
  });

  it("takes the later-published of two versions effective the same day", () => {
    const same = [version("first", "2026-03-01", "2026-02-01T12:00:00Z"), version("second", "2026-03-01", "2026-02-10T12:00:00Z")];
    expect(currentTerms(same, "2026-03-01")?.id).toBe("second");
    expect(currentTerms([...same].reverse(), "2026-03-01")?.id).toBe("second");
  });
});

describe("standingAcceptances", () => {
  it("drops every entry a correction replaces, keeping the correction", () => {
    const entries = [
      entry("a", "2026", "2026-02-01"),
      entry("a2", "2026", "2026-02-01", "a"),
      entry("a3", "2026", "2026-02-02", "a2"),
      entry("b", "2026", "2026-03-01"),
    ];
    expect(standingAcceptances(entries).map((e) => e.id)).toEqual(["a3", "b"]);
  });
});

describe("termsStanding", () => {
  const versions = [version("2026", "2026-01-01"), version("2027", "2027-01-01")];

  it("has no terms before any version takes effect", () => {
    expect(termsStanding(versions, [entry("a", "2026", "2025-12-15")], "2025-12-31")).toEqual({ kind: "no_terms" });
  });

  it("is accepted when a standing acceptance is of the current version", () => {
    const standing = termsStanding(versions, [entry("a", "2026", "2026-02-01")], "2026-06-01");
    expect(standing).toMatchObject({ kind: "accepted", terms: { id: "2026" }, acceptance: { id: "a" } });
  });

  it("needs the new version once it takes effect, even if accepted ahead of it", () => {
    const accepted = [entry("a", "2026", "2026-02-01")];
    expect(termsStanding(versions, accepted, "2027-01-01")).toMatchObject({ kind: "not_accepted", terms: { id: "2027" } });
    const ahead = [...accepted, entry("b", "2027", "2026-12-15")];
    expect(termsStanding(versions, ahead, "2026-12-20")).toMatchObject({ kind: "accepted", acceptance: { id: "a" } });
    expect(termsStanding(versions, ahead, "2027-01-01")).toMatchObject({ kind: "accepted", acceptance: { id: "b" } });
  });

  it("follows a correction to another version", () => {
    const corrected = [entry("a", "2026", "2026-02-01"), entry("a2", "2027", "2026-12-15", "a")];
    expect(termsStanding(versions, corrected, "2026-12-20")).toMatchObject({ kind: "not_accepted", terms: { id: "2026" } });
  });

  it("takes the latest of several acceptances of the current version", () => {
    const twice = [entry("a", "2026", "2026-02-01"), entry("b", "2026", "2026-05-01")];
    expect(termsStanding(versions, twice, "2026-06-01")).toMatchObject({ kind: "accepted", acceptance: { id: "b" } });
  });
});

describe("rates", () => {
  it.each([
    ["5", 500],
    ["5%", 500],
    [" 7.5 % ", 750],
    ["12.25", 1225],
    ["0.01", 1],
    ["100", 10_000],
  ])("reads %j as %i hundredths of a percent", (text, basisPoints) => {
    expect(parseRate(text)).toBe(basisPoints);
  });

  it.each(["", "0", "0.00", "100.01", "5.125", "-5", "five", "5,5"])("refuses %j", (text) => {
    expect(parseRate(text)).toBeNull();
  });

  it.each([
    [500, "5%"],
    [750, "7.5%"],
    [1225, "12.25%"],
    [1, "0.01%"],
    [10_000, "100%"],
  ])("shows %i as %s", (basisPoints, text) => {
    expect(formatRate(basisPoints)).toBe(text);
  });
});
