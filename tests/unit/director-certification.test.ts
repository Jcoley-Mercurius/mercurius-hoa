import { describe, expect, it } from "vitest";

import {
  certificateDueOn,
  certificationOf,
  countsForTakingOffice,
  describeMissing,
  renewalDueOn,
  writtenRenewalDueOn,
  type EntryCertificate,
} from "@/server/association-documents/director-certification";

/**
 * Where a serving director's certification stands, from the certificates on
 * their entry: Chapter 720's education certificate (§ 720.3033(1)(a)), or a
 * condominium's written certification and education certificate
 * (§ 718.112(2)(d)5.b.; D-282, L-49).
 */

const TOOK_OFFICE = "2026-10-07";
const of = (certificates: EntryCertificate[], chapter: "720" | "718", corrected: string | null = null) =>
  certificationOf({ tookOfficeOn: TOOK_OFFICE, certificates }, chapter, corrected);

describe("Chapter 720 (§ 720.3033(1)(a))", () => {
  it("asks for the education certificate, due 90 days after taking office, valid 4 years", () => {
    expect(of([], "720")).toEqual({
      dueOn: "2027-01-05",
      missing: ["education"],
      educationOn: null,
      writtenOn: null,
      renewalDueOn: null,
      writtenRenewalDueOn: null,
      lastCertificateOn: null,
    });
    expect(of([{ kind: "education", on: "2025-01-10" }], "720")).toMatchObject({
      missing: [],
      educationOn: "2025-01-10",
      renewalDueOn: "2029-01-10",
    });
  });

  it("counts an education certificate of any date, and ignores a correction date", () => {
    expect(of([{ kind: "education", on: "2020-01-10" }], "720", "2026-12-01")).toMatchObject({
      dueOn: "2027-01-05",
      missing: [],
    });
  });

  it("gives a written certification no renewal date (D-286)", () => {
    expect(of([{ kind: "written_certification", on: "2015-01-10" }], "720")).toMatchObject({ writtenOn: null, writtenRenewalDueOn: null });
  });
});

describe("a condominium (§ 718.112(2)(d)5.b.; D-282)", () => {
  it("needs both the written certification and the education certificate, in the statute's order", () => {
    expect(of([], "718").missing).toEqual(["written_certification", "education"]);
    expect(of([{ kind: "education", on: "2026-10-20" }], "718").missing).toEqual(["written_certification"]);
    expect(of([{ kind: "written_certification", on: "2026-10-20" }], "718").missing).toEqual(["education"]);
    expect(
      of(
        [
          { kind: "written_certification", on: "2026-10-20" },
          { kind: "education", on: "2026-10-21" },
        ],
        "718",
      ),
    ).toEqual({
      dueOn: "2027-01-05",
      missing: [],
      educationOn: "2026-10-21",
      writtenOn: "2026-10-20",
      renewalDueOn: "2033-10-21",
      writtenRenewalDueOn: "2033-10-20",
      lastCertificateOn: "2026-10-21",
    });
  });

  it("counts a certificate dated up to 1 year before taking office, and no earlier", () => {
    expect(countsForTakingOffice("2025-10-07", TOOK_OFFICE)).toBe(true);
    expect(countsForTakingOffice("2025-10-06", TOOK_OFFICE)).toBe(false);
    const early = of(
      [
        { kind: "written_certification", on: "2025-10-06" },
        { kind: "education", on: "2025-10-06" },
      ],
      "718",
    );
    expect(early).toMatchObject({ missing: ["written_certification", "education"], educationOn: null, writtenOn: null });
    // Kept on the entry, and still the latest for the annual continuing education (D-219).
    expect(early.lastCertificateOn).toBe("2025-10-06");
  });

  it("is due 90 days after a correction to Chapter 718, if that is later than taking office", () => {
    expect(of([], "718", "2026-12-13").dueOn).toBe("2027-03-13");
    expect(of([], "718", "2026-01-01").dueOn).toBe("2027-01-05");
    expect(certificateDueOn(TOOK_OFFICE, null)).toBe("2027-01-05");
  });

  it("renews the education certificate 7 years on (L-49)", () => {
    expect(renewalDueOn("2026-10-21", "718")).toBe("2033-10-21");
    expect(renewalDueOn("2024-02-29", "718")).toBe("2031-02-28");
  });

  it("renews the written certification 7 years after its own date (D-286)", () => {
    expect(writtenRenewalDueOn("2026-10-20")).toBe("2033-10-20");
    expect(writtenRenewalDueOn("2024-02-29")).toBe("2031-02-28");
    expect(
      of(
        [
          { kind: "written_certification", on: "2026-10-20" },
          { kind: "written_certification", on: "2029-05-01" },
          { kind: "education", on: "2026-10-21" },
        ],
        "718",
      ),
    ).toMatchObject({ writtenRenewalDueOn: "2036-05-01", renewalDueOn: "2033-10-21" });
  });

  it("leaves the written certification out of the continuing-education anniversary", () => {
    expect(
      of(
        [
          { kind: "education", on: "2026-10-01" },
          { kind: "written_certification", on: "2026-11-01" },
        ],
        "718",
      ).lastCertificateOn,
    ).toBe("2026-10-01");
  });

  it("names what is missing as S6 and the entry say it", () => {
    expect(describeMissing(["written_certification", "education"])).toBe("written certification and education certificate");
    expect(describeMissing(["education"])).toBe("education certificate");
  });
});
