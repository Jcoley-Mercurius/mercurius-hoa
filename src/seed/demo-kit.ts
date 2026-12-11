import path from "node:path";

import { addCalendarDays, addCalendarYears } from "@/lib/calendar-date";
import {
  GULFLINE_BID,
  GULFLINE_CONTACT,
  HERON_REACH,
  LANDSCAPE_BID_REQUEST,
  LANDSCAPE_CANDIDATES,
  MARJORIE_KEANE,
  PALMETTO_BID_V2,
} from "./heron-reach";
import { DEMO_VENDORS } from "./heron-reach-vendors";
import { PAT_ALVAREZ, PAT_ALVAREZ_EMAIL } from "./heron-reach-roster";
import { fictionalPdf } from "./pdf";

/**
 * The demo kit (D-156): what the presenter uses on stage, kept beside the seed
 * in `src/seed/kit/` and never loaded by a reset. Caloosa's e-mailed Bid, one
 * signed landscape Contract per bidding Vendor (so any Selection can be
 * completed), and a one-page run sheet of the walk (D-155) with the figures to
 * type. The Playwright demo-path test types the same figures and uploads the
 * same files.
 *
 * Every file is made here, so its words can be reviewed. `npm run demo-kit`
 * writes them, and a unit test keeps the files in the repo the same as this.
 */

export const DEMO_KIT_FOLDER = path.join(process.cwd(), "src", "seed", "kit");

const kitFile = (name: string) => path.join(DEMO_KIT_FOLDER, name);

const caloosa = LANDSCAPE_CANDIDATES.find((candidate) => candidate.businessName === "Caloosa Turf & Tree Co.")!;

/**
 * Caloosa's e-mailed Bid (D-155), which arrived at R−1 and is left for the
 * presenter to record: $61,500 a year for 12 months, the Board may cancel on
 * 30 days' notice, and every Scope Line included except debris removal, which
 * it doesn't mention.
 */
export const CALOOSA_BID = {
  file: kitFile("caloosa-bid.pdf"),
  fileName: "caloosa-bid.pdf",
  businessName: caloosa.businessName,
  /** Received the day before R, by e-mail. */
  receivedDaysFromR: -1,
  channel: "E-mail",
  amount: "61,500",
  amountCents: 61_500_00,
  priceBasis: "Per year",
  priceTerms: "Billed monthly at $5,125.",
  termMonths: 12,
  thirtyDayCancellation: "Yes",
  generalLiability: "Certificate on file",
  workersComp: "Certificate on file",
  /** The one Scope Line the e-mail doesn't mention: left Not stated. */
  notStated: "Debris removal",
} as const;

/** Every Scope Line Caloosa includes: all but the one it doesn't mention. */
export const CALOOSA_INCLUDED = LANDSCAPE_BID_REQUEST.scopeLines.filter((line) => line !== CALOOSA_BID.notStated);

function caloosaBidPdf(): Uint8Array {
  return fictionalPdf({
    title: `${caloosa.businessName}: landscape maintenance bid`,
    paragraphs: [
      `From ${caloosa.contactName}, ${caloosa.businessName}, Cape Coral, Florida. ${caloosa.email}, ${caloosa.phone}.`,
      `To Dana Whitfield, ${HERON_REACH.firm.firmName}. Re: ${HERON_REACH.displayName} common-area landscape maintenance.`,
      `Price: $${CALOOSA_BID.amount} a year. ${CALOOSA_BID.priceTerms}`,
      `Term: ${CALOOSA_BID.termMonths} months. The Association may cancel on 30 days' written notice.`,
      "Included: mowing, edging and blowing; shrub and hedge trimming; palm trimming twice a year; fertilisation and " +
        "pest control; monthly irrigation inspection; irrigation repairs; annual mulch of all beds.",
      "Certificates of general liability and workers' compensation insurance are attached.",
      `${caloosa.contactName}, ${caloosa.businessName}`,
    ],
  });
}

/** One signed landscape Contract for each Vendor that bid, so any Selection can be completed (D-156). */
export interface KitContract {
  file: string;
  fileName: string;
  party: string;
  /** As it appears on the Selection form: the Vendor and its latest Bid. */
  selectionLabel: string;
  /** Typed as the first-year value, in dollars, such as 58,800. */
  firstYearValue: string;
  firstYearValueCents: number;
  /** How long it runs from its start date. */
  termYears: number;
  thirtyDayCancellation: "Yes" | "No";
  /** Who signs for the Vendor. */
  signatory: string;
  /** What the Contract says about ending it. */
  ending: string;
}

const dollars = (cents: number) => (cents / 100).toLocaleString("en-US");

const palmetto = DEMO_VENDORS.find((vendor) => vendor.businessName.startsWith("Palmetto Edge"))!;

export const KIT_CONTRACTS: readonly KitContract[] = [
  {
    file: kitFile("signed-contract-caloosa.pdf"),
    fileName: "signed-contract-caloosa.pdf",
    party: caloosa.businessName,
    selectionLabel: `${caloosa.businessName}: $${CALOOSA_BID.amount} per year`,
    firstYearValue: CALOOSA_BID.amount,
    firstYearValueCents: CALOOSA_BID.amountCents,
    termYears: 1,
    thirtyDayCancellation: "Yes",
    signatory: caloosa.contactName,
    ending: "Either party may end this agreement on 30 days' written notice.",
  },
  {
    file: kitFile("signed-contract-gulfline.pdf"),
    fileName: "signed-contract-gulfline.pdf",
    party: "Gulfline Grounds LLC",
    selectionLabel: `Gulfline Grounds LLC: $${dollars(GULFLINE_BID.amountCents)} per year`,
    firstYearValue: dollars(GULFLINE_BID.amountCents),
    firstYearValueCents: GULFLINE_BID.amountCents,
    termYears: GULFLINE_BID.termMonths / 12,
    thirtyDayCancellation: "Yes",
    signatory: GULFLINE_CONTACT.contactName,
    ending: "Either party may end this agreement on 30 days' written notice.",
  },
  {
    file: kitFile("signed-contract-palmetto-edge.pdf"),
    fileName: "signed-contract-palmetto-edge.pdf",
    party: palmetto.businessName,
    selectionLabel: `${palmetto.businessName}: $${dollars(PALMETTO_BID_V2.amountCents)} per year`,
    firstYearValue: dollars(PALMETTO_BID_V2.amountCents),
    firstYearValueCents: PALMETTO_BID_V2.amountCents,
    termYears: PALMETTO_BID_V2.termMonths / 12,
    thirtyDayCancellation: "No",
    signatory: palmetto.contactName,
    ending: "Either party may end this agreement on 60 days' written notice.",
  },
];

/** The Contract's end date for a start date: the day before the anniversary at the end of its term. */
export function kitContractEndsOn(contract: KitContract, startsOn: string): string {
  return addCalendarDays(addCalendarYears(startsOn, contract.termYears), -1);
}

function contractPdf(contract: KitContract): Uint8Array {
  const months = contract.termYears * 12;
  return fictionalPdf({
    title: `Landscape maintenance agreement: ${HERON_REACH.displayName} and ${contract.party}`,
    paragraphs: [
      `This agreement is between ${HERON_REACH.legalName} (the Association) and ${contract.party} (the Contractor).`,
      `The Contractor maintains the Association's common areas as set out in the Association's scope of work: ` +
        `${LANDSCAPE_BID_REQUEST.scopeLines.join("; ").toLowerCase()}.`,
      `The Association pays $${contract.firstYearValue} a year, in twelve equal monthly instalments.`,
      `The agreement runs for ${months} months from the start date the Association gives in writing. ${contract.ending}`,
      "The Contractor keeps general liability and workers' compensation insurance in force throughout, and gives the " +
        "Association a certificate of each.",
      `Signed for the Association: ${MARJORIE_KEANE}, President. Signed for the Contractor: ${contract.signatory}.`,
    ],
  });
}

/**
 * The one-page run sheet: the walk of D-155 with the figures to type. Steps 6
 * and 7 are swapped from D-155's list, because the app produces a Board Packet
 * only from a Published Notice (D-235).
 */
export function runSheet(): string {
  const [caloosaContract, gulflineContract, palmettoContract] = KIT_CONTRACTS;
  const contractRow = (contract: KitContract) =>
    `| ${contract.party} | ${contract.firstYearValue} | ${contract.termYears * 12} months | ${contract.thirtyDayCancellation} | \`${contract.fileName}\` |`;
  return `# Heron Reach demo: run sheet

Reset the demo first (Workspace, Association record, Demo), so today is R. Every date below counts from today. Sign in as yourself: your Manager login, with your authenticator. Type ${MARJORIE_KEANE} wherever an authorising director is asked for.

1. **Needs attention.** Open Heron Reach. Point out: bidding past its due date (Overdue), the draft Board Meeting Notice (Due within 7 days), and the new Referral from Mercurius (Later).
2. **Review the new Referral.** Open the landscape Bid Request from Needs attention. Palmetto Edge was referred and bid twice; Sunrise Lawn Pros was referred and declined.
3. **Record Caloosa's Bid.** Candidates, "Record a Bid from ${CALOOSA_BID.businessName}". Original file \`${CALOOSA_BID.fileName}\`; received yesterday, by ${CALOOSA_BID.channel.toLowerCase()}; amount ${CALOOSA_BID.amount}, ${CALOOSA_BID.priceBasis.toLowerCase()}; price terms "${CALOOSA_BID.priceTerms}"; term ${CALOOSA_BID.termMonths} months; 30 days' notice: ${CALOOSA_BID.thirtyDayCancellation}; both insurance certificates on file. Mark every Scope Line Included except ${CALOOSA_BID.notStated}: leave it Not stated.
4. **The Bid Comparison.** From the Bid Request. Write the overall note, such as "Big Cypress Grounds never sent a Bid."
5. **Close bidding.** On the Bid Request: close date today. The Bid List is now ready to publish.
6. **Publish the Notice.** The draft Board Meeting in 7 days: Publish Notice.
7. **Produce and send the Board Packet.** On the Notice: Produce the Board Packet, then download it (that is a send) or create a share link for the directors.
8. **Publish the Bid List.** On the Bid Request: Publish version 1.
9. **Record the Selection and the signed Contract.** On the Bid Request: the Board's choice, at the Board Meeting in 7 days ("This meeting is in the future" shows, and is fine). Then Attach the signed Contract: signed today, starts today (so owners see it now), ends the day before the anniversary at the end of its term, and its file from the kit. On the Contract, publish its document to the Owner Area.

| Vendor | First-year value | Term | 30 days' notice | Signed Contract |
| --- | --- | --- | --- | --- |
${[caloosaContract!, gulflineContract!, palmettoContract!].map(contractRow).join("\n")}

**Owner Area.** In a private window, open heronreach-demo's website and sign in as ${PAT_ALVAREZ} (\`${PAT_ALVAREZ_EMAIL}\`, password in Mercurius's password manager; no second step). Show Bid Lists and Current contracts.

**Replacement test (D-005).** Ask: would you send this Board Packet and this Notice unedited? Which e-mail, spreadsheet or website step would you stop doing?
`;
}

/** Every file in the kit, as it should be in the repo. */
export function demoKitFiles(): { file: string; bytes: Uint8Array }[] {
  return [
    { file: CALOOSA_BID.file, bytes: caloosaBidPdf() },
    ...KIT_CONTRACTS.map((contract) => ({ file: contract.file, bytes: contractPdf(contract) })),
    { file: kitFile("run-sheet.md"), bytes: new TextEncoder().encode(runSheet()) },
  ];
}
