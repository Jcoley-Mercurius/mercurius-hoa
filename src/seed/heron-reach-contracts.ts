import { formatDollars } from "@/lib/money";
import { fictionalPdf } from "./pdf";

/**
 * Heron Reach's five Contracts (D-154), all on the executory-contracts list and
 * none flagged j or k. Dana enters them when she brings the Association across,
 * before launch (D-099, D-143), and publishes the management agreement's and
 * Gulfline's documents at launch. Gulfline's landscape Contract ends at R+60 and
 * is re-bid as the landscape Bid Request (D-155). Estero Aquatic's ends at R+100,
 * so "Start renewal or re-bid by" falls at R+10 (B5, with the Reminders).
 *
 * A start date is in days from R, or in whole years before R. Each signed
 * Contract is a short watermarked fictional PDF.
 */

export interface SeedContract {
  party: string;
  subject: string;
  /** Days from R, or whole years before R. */
  starts: { days: number } | { yearsBefore: number };
  /** Days before its start that it was signed. */
  signedBefore: number;
  /** Days from R; none for no fixed end date. */
  ends?: number;
  firstYearValueCents?: number;
  thirtyDayCancellation: boolean;
  /** Dana publishes its document at launch. */
  published: boolean;
  paragraphs: string[];
}

export const GULFLINE_CONTRACT_PARTY = "Gulfline Grounds LLC";

export const HERON_REACH_CONTRACTS: readonly SeedContract[] = [
  {
    party: "Bayline Community Management",
    subject: "Management agreement",
    starts: { yearsBefore: 3 },
    signedBefore: 14,
    thirtyDayCancellation: false,
    published: true,
    paragraphs: [
      "Bayline Community Management provides community association management services to the Association: a licensed community association manager, records, notices, vendor coordination and financial reporting.",
      "Term. This agreement continues until either party ends it on 90 days' written notice.",
    ],
  },
  {
    party: GULFLINE_CONTRACT_PARTY,
    subject: "Common-area landscape maintenance",
    starts: { days: -304 },
    signedBefore: 16,
    ends: 60,
    firstYearValueCents: 58_800_00,
    thirtyDayCancellation: true,
    published: true,
    paragraphs: [
      "Gulfline Grounds LLC maintains the common-area landscaping: mowing, edging and blowing; shrub, hedge and palm trimming; fertilisation and pest control; monthly irrigation inspection; annual mulch; and debris removal.",
      "Term. Twelve months. The Board may cancel on 30 days' written notice.",
    ],
  },
  {
    party: "Estero Aquatic Management",
    subject: "Lake and wetland maintenance",
    starts: { days: -264 },
    signedBefore: 15,
    ends: 100,
    firstYearValueCents: 9_600_00,
    thirtyDayCancellation: true,
    published: false,
    paragraphs: [
      "Estero Aquatic Management treats and inspects the two lakes and the wetland buffer monthly, and removes invasive plants.",
      "Term. Twelve months. The Board may cancel on 30 days' written notice.",
    ],
  },
  {
    party: "Coastal Clear Pools",
    subject: "Pool and spa service",
    starts: { days: -114 },
    signedBefore: 14,
    ends: 250,
    firstYearValueCents: 14_400_00,
    thirtyDayCancellation: true,
    published: false,
    paragraphs: [
      "Coastal Clear Pools cleans and balances the clubhouse pool and spa three times a week and keeps the required logs.",
      "Term. Twelve months. The Board may cancel on 30 days' written notice.",
    ],
  },
  {
    party: "SecureLine Access",
    subject: "Gate access monitoring",
    starts: { yearsBefore: 2 },
    signedBefore: 10,
    thirtyDayCancellation: true,
    published: false,
    paragraphs: [
      "SecureLine Access monitors the entrance gate's access system around the clock and manages resident credentials.",
      "Term. Month to month. The Board may cancel on 30 days' written notice.",
    ],
  },
];

export function seedContractPdf(contract: SeedContract): Uint8Array {
  const value = contract.firstYearValueCents ? [`Price. ${formatDollars(contract.firstYearValueCents)} a year.`] : [];
  return fictionalPdf({
    title: `Heron Reach Homeowners' Association, Inc. and ${contract.party}: ${contract.subject}`,
    paragraphs: [...contract.paragraphs, ...value],
  });
}

export function seedContractFileName(contract: SeedContract): string {
  return `${contract.party} - ${contract.subject}.pdf`;
}
