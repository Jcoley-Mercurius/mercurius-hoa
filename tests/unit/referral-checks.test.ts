import { describe, expect, it } from "vitest";

import {
  introductionEmail,
  referralEligibility,
  type EligibilityInput,
  type IntroductionFacts,
} from "@/server/referrals/referral-checks";

/** The Referral checks (D-034, D-105) and the introduction e-mail (D-107). */

const TERMS = {
  id: "terms-2027",
  label: "2027 terms",
  effectiveOn: "2027-01-01",
  rateBasisPoints: 500,
  publishedAt: new Date("2026-12-01T15:00:00Z"),
};

const ACCEPTED: EligibilityInput["terms"] = {
  kind: "accepted",
  terms: TERMS,
  acceptance: {
    id: "acceptance-1",
    termsId: TERMS.id,
    acceptedOn: "2027-01-05",
    correctsId: null,
    recordedAt: new Date("2027-01-05T15:00:00Z"),
  },
};

const ELIGIBLE: EligibilityInput = {
  marketplaceActive: true,
  checklistCurrent: true,
  licenceExpiresOn: "2028-06-30",
  insuranceExpiresOn: "2028-03-31",
  terms: ACCEPTED,
  today: "2027-02-10",
  desiredStartOn: "2027-04-01",
};

describe("referralEligibility", () => {
  it("refers a Vendor that is active, current, unexpired and on the terms in effect, with no warnings", () => {
    expect(referralEligibility(ELIGIBLE)).toEqual({
      eligible: true,
      termsId: "terms-2027",
      acceptanceId: "acceptance-1",
      warnings: [],
    });
  });

  it.each<[string, Partial<EligibilityInput>, string[]]>([
    ["not shown active", { marketplaceActive: false }, ["Confirm that Marketplace shows the Vendor as active."]],
    [
      "checklist not confirmed",
      { checklistCurrent: false },
      ["Confirm that all nine Marketplace checklist items are current."],
    ],
    ["no licence expiry", { licenceExpiresOn: "" }, ["Enter the licence expiry date from Marketplace."]],
    [
      "an unreadable insurance expiry",
      { insuranceExpiresOn: "31/03/2028" },
      ["Enter the insurance expiry date from Marketplace."],
    ],
    [
      "a licence that expired yesterday",
      { licenceExpiresOn: "2027-02-09" },
      ["The licence expired on February 9, 2027, so the Vendor can't be referred."],
    ],
    [
      "insurance that lapsed before the desired start and before today",
      { insuranceExpiresOn: "2026-12-31" },
      ["The insurance expired on December 31, 2026, so the Vendor can't be referred."],
    ],
    [
      "no terms in effect",
      { terms: { kind: "no_terms" } },
      ["No Referral Terms are in effect yet, so no Vendor can be referred."],
    ],
    [
      "the terms in effect not accepted",
      { terms: { kind: "not_accepted", terms: TERMS } },
      ["The Vendor hasn't accepted 2027 terms, the Referral Terms in effect. Record its acceptance first."],
    ],
    [
      "everything wrong at once",
      {
        marketplaceActive: false,
        checklistCurrent: false,
        licenceExpiresOn: "2027-01-31",
        insuranceExpiresOn: "",
        terms: { kind: "no_terms" },
      },
      [
        "Confirm that Marketplace shows the Vendor as active.",
        "Confirm that all nine Marketplace checklist items are current.",
        "The licence expired on January 31, 2027, so the Vendor can't be referred.",
        "Enter the insurance expiry date from Marketplace.",
        "No Referral Terms are in effect yet, so no Vendor can be referred.",
      ],
    ],
  ])("refuses a Vendor with %s", (_, change, problems) => {
    expect(referralEligibility({ ...ELIGIBLE, ...change })).toEqual({ eligible: false, problems });
  });

  it.each<[string, Partial<EligibilityInput>, string[]]>([
    [
      "a licence expiring today",
      { licenceExpiresOn: "2027-02-10" },
      ["The licence expires on February 10, 2027, before the desired start on April 1, 2027."],
    ],
    [
      "insurance expiring the day before the desired start",
      { insuranceExpiresOn: "2027-03-31" },
      ["The insurance expires on March 31, 2027, before the desired start on April 1, 2027."],
    ],
    [
      "both expiring before the desired start",
      { licenceExpiresOn: "2027-03-01", insuranceExpiresOn: "2027-03-15" },
      [
        "The licence expires on March 1, 2027, before the desired start on April 1, 2027.",
        "The insurance expires on March 15, 2027, before the desired start on April 1, 2027.",
      ],
    ],
  ])("refers a Vendor with %s, with a warning", (_, change, warnings) => {
    const result = referralEligibility({ ...ELIGIBLE, ...change });
    expect(result).toEqual({ eligible: true, termsId: "terms-2027", acceptanceId: "acceptance-1", warnings });
  });

  it.each<[string, Partial<EligibilityInput>]>([
    ["an expiry on the desired start itself", { insuranceExpiresOn: "2027-04-01" }],
    ["an expiry before today's date but no desired start", { licenceExpiresOn: "2027-03-01", desiredStartOn: null }],
  ])("doesn't warn of %s", (_, change) => {
    expect(referralEligibility({ ...ELIGIBLE, ...change })).toMatchObject({ eligible: true, warnings: [] });
  });

  it("refuses on the problems alone, never on a warning", () => {
    const result = referralEligibility({ ...ELIGIBLE, marketplaceActive: false, licenceExpiresOn: "2027-03-01" });
    expect(result).toEqual({ eligible: false, problems: ["Confirm that Marketplace shows the Vendor as active."] });
  });
});

describe("introductionEmail", () => {
  const FACTS: IntroductionFacts = {
    associationName: "Heron Reach",
    vendor: { businessName: "Palmetto Edge Landscaping Inc.", contactName: "Marisol Vega" },
    manager: { name: "Dana Whitfield", email: "dana.whitfield@bayline.example.com" },
    firm: { name: "Bayline Community Management", phone: "(239) 555-0142" },
    title: "Common-area landscape maintenance, 2027",
    scope: "Weekly mowing, edging and blowing of all common areas.",
    scopeLines: ["Mowing, edging, blowing", "Annual mulch"],
    documents: ["Landscape maintenance scope of work"],
    county: "Lee",
    communityZip: "33913",
    bidDueOn: "2026-12-07",
    desiredStartOn: "2027-02-07",
    mercuriusEmail: "referrals@mercurius.example.com",
  };

  it("carries the scope, location, timeline and the Manager's business contact", () => {
    const { subject, text } = introductionEmail(FACTS);
    expect(subject).toBe("Introduction: Heron Reach, Common-area landscape maintenance, 2027");
    expect(text).toContain("Dear Marisol Vega,");
    expect(text).toContain("Weekly mowing, edging and blowing of all common areas.");
    expect(text).toContain("1. Mowing, edging, blowing\n2. Annual mulch");
    expect(text).toContain("Scope documents: Landscape maintenance scope of work. Ask Dana Whitfield for copies.");
    expect(text).toContain("Location: Lee County, ZIP 33913");
    expect(text).toContain("Bids due: December 7, 2026");
    expect(text).toContain("Desired start: February 7, 2027");
    expect(text).toContain(
      "The Manager: Dana Whitfield, Bayline Community Management, (239) 555-0142, dana.whitfield@bayline.example.com",
    );
    expect(text).toContain("copying Mercurius at referrals@mercurius.example.com");
  });

  it("says approved and active on Mercurius Marketplace, never licensed, insured or vetted", () => {
    const { text } = introductionEmail(FACTS);
    expect(text).toContain("approved and active on Mercurius Marketplace");
    expect(text).not.toMatch(/licensed|insured|vetted/i);
  });

  it("leaves out what the Bid Request doesn't have", () => {
    const { text } = introductionEmail({
      ...FACTS,
      scopeLines: [],
      documents: [],
      desiredStartOn: null,
      firm: { name: null, phone: null },
    });
    expect(text).not.toContain("Scope Lines:");
    expect(text).not.toContain("Scope documents:");
    expect(text).toContain("Desired start: not set");
    expect(text).toContain("The Manager: Dana Whitfield, dana.whitfield@bayline.example.com");
  });
});
