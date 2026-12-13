import { describe, expect, it } from "vitest";

import {
  CONDOMINIUM_REDACTION_CHECKLIST,
  describeNone,
  documentDateLabel,
  inCatalog,
  isUploadSection,
  noneAnswersFor,
  REDACTION_CHECKLIST,
  redactionChecklistFor,
  redactionChecklistLaw,
  sectionsFor,
  shownForAYearFrom,
  uploadSectionsFor,
} from "@/lib/association-documents";

/**
 * Ticket #151: a condominium's document catalog (D-262, D-266) and redaction
 * checklist (D-268), beside Chapter 720's, which stays as it was.
 */

describe("the catalog for each chapter", () => {
  it("keeps Chapter 720's 13 sections", () => {
    expect(sectionsFor("720")).toHaveLength(13);
    expect(inCatalog("insurance", "720")).toBe(true);
    expect(inCatalog("minutes", "720")).toBe(false);
  });

  it("gives a condominium § 718.111(12)(g)2. a–l and o–r, with no Insurance and no retention rules", () => {
    const condo = sectionsFor("718");
    expect(condo.filter((s) => s.required).map((s) => s.section)).toEqual([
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
    expect(condo.filter((s) => s.noneAllowed).map((s) => s.section)).toEqual([
      "director_officer_contracts",
      "conflict_documents",
      "inspection_reports",
      "reserve_study",
      "building_permits",
    ]);
    expect(inCatalog("insurance", "718")).toBe(false);
    expect(inCatalog("retention_rules", "718")).toBe(false);
    expect(isUploadSection("retention_rules", "718")).toBe(false);
    expect(isUploadSection("other_bid_summaries", "718")).toBe(true);
    expect(uploadSectionsFor("718")).not.toContain("contracts_and_bids");
    expect(condo.find((s) => s.section === "other_bid_summaries")?.heading).toBe("Bid summaries (other bids)");
  });
});

describe("a section's None answers", () => {
  it("are None as of for Chapter 720, None exists or Not applicable for a condominium", () => {
    expect(noneAnswersFor("720")).toEqual(["none_as_of"]);
    expect(noneAnswersFor("718")).toEqual(["none_exists", "not_applicable"]);
  });

  it.each([
    [{ answer: "none_as_of", asOf: "2026-12-02", reason: null }, "None as of December 2, 2026"],
    [{ answer: "none_exists", asOf: "2026-12-02", reason: "Never commissioned." }, "None exists as of December 2, 2026: Never commissioned."],
    [{ answer: "not_applicable", asOf: "2026-12-02", reason: "Two storeys." }, "Not applicable as of December 2, 2026: Two storeys."],
  ] as const)("reads %o as words", (none, words) => {
    expect(describeNone(none)).toBe(words);
  });
});

describe("the redaction checklist (D-268)", () => {
  it("is § 720.303(5)(g) for Chapter 720 and § 718.111(12)(c)5. for a condominium", () => {
    expect(redactionChecklistFor("720")).toBe(REDACTION_CHECKLIST);
    expect(redactionChecklistFor("718")).toBe(CONDOMINIUM_REDACTION_CHECKLIST);
    expect(redactionChecklistLaw("718").name).toBe("The (c)5 checklist");
    expect(redactionChecklistLaw("720").name).toBe("The (5)(g) checklist");
  });

  it("names a unit, not a parcel, for a condominium", () => {
    expect(CONDOMINIUM_REDACTION_CHECKLIST.join(" ")).toContain("unit designation");
    expect(CONDOMINIUM_REDACTION_CHECKLIST.join(" ")).not.toContain("parcel");
    expect(CONDOMINIUM_REDACTION_CHECKLIST).toContain("§ 718.121(4)(c) acknowledgments");
  });
});

describe("a section's dates", () => {
  it("shows bid summaries for a year from their date, and lists from the previous website from the close of bidding", () => {
    expect(shownForAYearFrom({ section: "other_bid_summaries", biddingClosedOn: null, documentDate: "2026-05-01" })).toBe("2026-05-01");
    expect(shownForAYearFrom({ section: "contracts_and_bids", biddingClosedOn: "2026-04-01", documentDate: "2026-05-01" })).toBe(
      "2026-04-01",
    );
    expect(shownForAYearFrom({ section: "declaration", biddingClosedOn: null, documentDate: "2026-05-01" })).toBeNull();
  });

  it("labels the date each record counts from", () => {
    expect(documentDateLabel("minutes")).toBe("Approved by the Board");
    expect(documentDateLabel("reserve_study")).toBe("Completed");
    expect(documentDateLabel("declaration")).toBe("Dated");
  });
});
