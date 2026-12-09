import { formatCalendarDate } from "@/lib/format";
import { isCalendarDate } from "@/server/commands/fields";
import type { TermsStanding } from "./terms";

/**
 * The Referral checks (D-034, D-105, D-107). Pure, so the rules are tested on
 * their own; the Staff Console runs them before it records a Referral.
 *
 * - At each Referral, staff confirm that Marketplace shows the Vendor active and
 *   that all nine Marketplace checklist items are current, and enter the licence
 *   and insurance expiry dates from Marketplace. The Vendor must have accepted
 *   the Referral Terms in effect (D-034, D-112).
 * - An expiry date that has passed refuses the Referral. One that falls before
 *   the Bid Request's desired start is allowed, with a warning.
 * - The check is recorded with its date and staff name; the Manager sees only
 *   "Approved and active on Mercurius Marketplace as of <date>", never licensed,
 *   insured or vetted.
 *
 * Matching against the Candidates already on the Bid Request (D-106) is the
 * database's, since the Staff Console can't read Candidates (ADR-0001, D-121).
 */

export interface EligibilityInput {
  /** Staff saw Marketplace show the Vendor as active. */
  marketplaceActive: boolean;
  /** Staff saw all nine Marketplace checklist items current. */
  checklistCurrent: boolean;
  /** YYYY-MM-DD, as entered from Marketplace; empty if not entered. */
  licenceExpiresOn: string;
  insuranceExpiresOn: string;
  /** Where the Vendor stands on the Referral Terms in effect today. */
  terms: TermsStanding<{ id: string; label: string; effectiveOn: string; rateBasisPoints: number; publishedAt: Date }>;
  /** Today on Mercurius's calendar, YYYY-MM-DD. */
  today: string;
  /** The Bid Request's desired start, YYYY-MM-DD, if it has one. */
  desiredStartOn: string | null;
}

export type Eligibility =
  | { eligible: false; problems: string[] }
  | { eligible: true; termsId: string; acceptanceId: string; warnings: string[] };

/** Whether a Vendor can be referred now, and what to warn of if so. */
export function referralEligibility(input: EligibilityInput): Eligibility {
  const problems: string[] = [];
  const warnings: string[] = [];

  if (!input.marketplaceActive) problems.push("Confirm that Marketplace shows the Vendor as active.");
  if (!input.checklistCurrent) problems.push("Confirm that all nine Marketplace checklist items are current.");

  for (const [label, value] of [
    ["licence", input.licenceExpiresOn.trim()],
    ["insurance", input.insuranceExpiresOn.trim()],
  ] as const) {
    if (!isCalendarDate(value)) {
      problems.push(`Enter the ${label} expiry date from Marketplace.`);
    } else if (value < input.today) {
      problems.push(`The ${label} expired on ${formatCalendarDate(value)}, so the Vendor can't be referred.`);
    } else if (input.desiredStartOn && value < input.desiredStartOn) {
      warnings.push(
        `The ${label} expires on ${formatCalendarDate(value)}, before the desired start on ${formatCalendarDate(input.desiredStartOn)}.`,
      );
    }
  }

  switch (input.terms.kind) {
    case "no_terms":
      problems.push("No Referral Terms are in effect yet, so no Vendor can be referred.");
      break;
    case "not_accepted":
      problems.push(
        `The Vendor hasn't accepted ${input.terms.terms.label}, the Referral Terms in effect. Record its acceptance first.`,
      );
      break;
    case "accepted":
      break;
  }

  if (problems.length > 0 || input.terms.kind !== "accepted") return { eligible: false, problems };
  return { eligible: true, termsId: input.terms.terms.id, acceptanceId: input.terms.acceptance.id, warnings };
}

/** D-106's refusal: it never says which Candidate matched, or how it came in. */
export const ALREADY_A_CANDIDATE = "This Vendor is already a Candidate on this Bid Request.";

// ---------------------------------------------------------------------------
// The introduction (D-107)
// ---------------------------------------------------------------------------

export interface IntroductionFacts {
  associationName: string;
  vendor: { businessName: string; contactName: string };
  manager: { name: string; email: string };
  /** The Management Firm's business contact, as far as the Association has it. */
  firm: { name: string | null; phone: string | null };
  title: string;
  scope: string;
  scopeLines: readonly string[];
  /** The titles of the scope documents the Manager shared. */
  documents: readonly string[];
  county: string;
  communityZip: string;
  bidDueOn: string;
  desiredStartOn: string | null;
  /** The shared Mercurius Staff address, copied on the Bid. */
  mercuriusEmail: string;
}

/**
 * The e-mail introducing a referred Vendor to the Manager (D-107): it goes to the
 * Vendor, copying the Manager, with Reply-To set to the Manager. It carries the
 * shared scope, the general location, the timeline and the Manager's business
 * contact, and asks for the Bid to go to the Manager with Mercurius copied.
 * Mercurius only introduces; everything else runs between Manager and Vendor.
 */
export function introductionEmail(facts: IntroductionFacts): { subject: string; text: string } {
  const { manager } = facts;
  const contact = [manager.name, facts.firm.name, facts.firm.phone, manager.email].filter(Boolean).join(", ");
  const lines = [
    `Dear ${facts.vendor.contactName},`,
    "",
    `Mercurius is introducing ${facts.vendor.businessName}, as a Vendor approved and active on Mercurius Marketplace, ` +
      `to a Bid Request from ${facts.associationName}. ${manager.name} manages the Association and runs the Bid ` +
      "Request: please deal with them directly about site visits, questions and your Bid. Replying to this e-mail " +
      "reaches them.",
    "",
    `The work: ${facts.title}`,
    "",
    facts.scope,
  ];
  if (facts.scopeLines.length > 0) {
    lines.push("", "Scope Lines:", ...facts.scopeLines.map((line, index) => `${index + 1}. ${line}`));
  }
  if (facts.documents.length > 0) {
    lines.push("", `Scope documents: ${facts.documents.join("; ")}. Ask ${manager.name} for copies.`);
  }
  lines.push(
    "",
    `Location: ${facts.county} County, ZIP ${facts.communityZip}`,
    `Bids due: ${formatCalendarDate(facts.bidDueOn)}`,
    `Desired start: ${facts.desiredStartOn ? formatCalendarDate(facts.desiredStartOn) : "not set"}`,
    "",
    `The Manager: ${contact}`,
    "",
    `Please send your Bid to ${manager.name} at ${manager.email}, copying Mercurius at ${facts.mercuriusEmail}, ` +
      `by ${formatCalendarDate(facts.bidDueOn)}.`,
    "",
    "Mercurius does not negotiate price or terms for either side, and will not follow up on your Bid. If the " +
      "Association selects you, the Mercurius Referral Terms you accepted apply.",
  );
  return { subject: `Introduction: ${facts.associationName}, ${facts.title}`, text: lines.join("\n") };
}
