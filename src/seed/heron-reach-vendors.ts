import { randomUUID } from "node:crypto";

import { sql } from "kysely";

import { addDays, localDate } from "@/server/clock/calendar";
import type { Database } from "@/server/db/database";
import { MERCURIUS_FILES, type FileStore } from "@/server/files/file-store";
import { MERCURIUS_TIME_ZONE, type AcceptanceMethod } from "@/server/referrals/terms";
import { fictionalPdf } from "./pdf";

/**
 * The demo's Mercurius side (D-152): the Demonstration terms at a placeholder 5%,
 * which does not settle the Referral Fee rate (D-032), and the two demo Vendors
 * Morgan Reyes refers to the landscape re-bid, each having accepted those terms.
 *
 * They are Mercurius-side records, shared by every demo Association, so the seed
 * makes them only the first time it runs on a database; a later reset finds them
 * made and leaves them as they are. They are flagged demo, and the Staff Console
 * leaves them out of its lists.
 */

export const DEMO_REFERRAL_TERMS = {
  label: "Demonstration terms",
  /** 5%, a placeholder (D-152). */
  rateBasisPoints: 500,
  fileName: "demonstration-referral-terms.pdf",
} as const;

export interface DemoVendor {
  marketplaceId: string;
  businessName: string;
  contactName: string;
  email: string;
  phone: string;
  website: string | null;
  services: string;
  /** Who signed the Demonstration terms for the Vendor, and how. */
  signer: { name: string; title: string };
  method: AcceptanceMethod;
}

export const DEMO_VENDORS: readonly DemoVendor[] = [
  {
    marketplaceId: "DEMO-0001",
    businessName: "Palmetto Edge Landscaping Inc.",
    contactName: "Marisol Vega",
    email: "bids@palmettoedge.example.com",
    phone: "(239) 555-0152",
    website: "https://palmettoedge.example.com",
    services: "Commercial landscape maintenance, irrigation, mulch and seasonal planting",
    signer: { name: "Marisol Vega", title: "President" },
    method: "electronic_signature",
  },
  {
    marketplaceId: "DEMO-0002",
    businessName: "Sunrise Lawn Pros",
    contactName: "Darnell Price",
    email: "office@sunriselawnpros.example.com",
    phone: "(239) 555-0171",
    website: null,
    services: "Lawn mowing, edging and shrub trimming",
    signer: { name: "Darnell Price", title: "Owner" },
    method: "signed_copy",
  },
];

/** When, in days from R, the Demonstration terms were published and the demo Vendors accepted them. */
export const DEMO_REFERRAL_TIMELINE = {
  termsPublished: -210,
  termsAccepted: -200,
} as const;

/** The fictional terms document: what a Vendor accepts before a Referral (D-112). */
function demoTermsPdf(): Uint8Array {
  return fictionalPdf({
    title: "Mercurius Referral Terms (Demonstration terms)",
    paragraphs: [
      "These are demonstration terms for a fictional demo. They bind no one, and their rate is a placeholder.",
      "When a Vendor that Mercurius referred to a Bid Request is selected and signs a contract, the Vendor pays " +
        "Mercurius a Referral Fee of 5% of the contract's first-year value. The Association never pays it.",
      "Mercurius only introduces. The Vendor deals directly with the Association's Manager on its Bid, and Mercurius " +
        "never negotiates on its behalf.",
    ],
  });
}

function demoAcceptancePdf(vendor: DemoVendor, acceptedOn: string): Uint8Array {
  return fictionalPdf({
    title: `${vendor.businessName}: acceptance of the Demonstration terms`,
    paragraphs: [
      `${vendor.businessName} (Marketplace ID ${vendor.marketplaceId}) accepts the Mercurius Referral Terms, ` +
        `Demonstration terms, on ${acceptedOn}.`,
      `Signed for the Vendor by ${vendor.signer.name}, ${vendor.signer.title}.`,
    ],
  });
}

/**
 * Makes the Demonstration terms and the demo Vendors, unless an earlier run has,
 * as Morgan Reyes at R−210 and R−200. Morgan must already be a staff actor.
 */
export async function seedDemoReferralSide({
  database,
  files,
  resetMoment,
  staffId,
}: {
  database: Database;
  files: FileStore;
  resetMoment: Date;
  staffId: string;
}): Promise<void> {
  const at = (days: number) => addDays(resetMoment, days, MERCURIUS_TIME_ZONE);
  const day = (days: number) => localDate(at(days), MERCURIUS_TIME_ZONE);

  const kept = async (bytes: Uint8Array, fileName: string, now: Date) => {
    const { storageKey, id, contentType, sizeBytes, sha256 } = await files.keepMadeUnrecorded({
      associationId: MERCURIUS_FILES,
      bytes,
      type: "pdf",
      now,
      fileName,
    });
    return JSON.stringify({ id, storageKey, contentType, sizeBytes, sha256, fileName });
  };

  const existing = await database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string | null }>`select staff.demo_referral_terms_id() as id`.execute(tx);
    return rows[0]!.id;
  });
  let termsId = existing;
  if (!termsId) {
    const now = at(DEMO_REFERRAL_TIMELINE.termsPublished);
    const document = await kept(demoTermsPdf(), DEMO_REFERRAL_TERMS.fileName, now);
    termsId = await database.outsideAssociation(async (tx) => {
      const { rows } = await sql<{ id: string }>`
        select staff.seed_demo_referral_terms(
          ${staffId}::uuid, ${now}, ${randomUUID()}::uuid, ${DEMO_REFERRAL_TERMS.label},
          ${day(DEMO_REFERRAL_TIMELINE.termsPublished)}::date, ${DEMO_REFERRAL_TERMS.rateBasisPoints}::integer,
          ${document}::jsonb
        ) as id
      `.execute(tx);
      return rows[0]!.id;
    });
  }

  for (const vendor of DEMO_VENDORS) {
    const made = await database.outsideAssociation(async (tx) => {
      const { rows } = await sql<{ made: boolean }>`select staff.demo_vendor_made(${vendor.marketplaceId}) as made`.execute(tx);
      return rows[0]!.made;
    });
    if (made) continue;
    const now = at(DEMO_REFERRAL_TIMELINE.termsAccepted);
    const acceptedOn = day(DEMO_REFERRAL_TIMELINE.termsAccepted);
    const slug = vendor.marketplaceId.toLowerCase();
    const file = await kept(demoAcceptancePdf(vendor, acceptedOn), `${slug}-acceptance.pdf`, now);
    await database.outsideAssociation((tx) =>
      sql`
        select staff.seed_demo_vendor(
          ${staffId}::uuid, ${now}, ${randomUUID()}::uuid, ${vendor.marketplaceId},
          ${JSON.stringify({
            businessName: vendor.businessName,
            contactName: vendor.contactName,
            email: vendor.email,
            phone: vendor.phone,
            website: vendor.website,
            services: vendor.services,
          })}::jsonb,
          ${randomUUID()}::uuid,
          ${JSON.stringify({
            termsId,
            acceptedOn,
            signerName: vendor.signer.name,
            signerTitle: vendor.signer.title,
            method: vendor.method,
          })}::jsonb,
          ${file}::jsonb
        )
      `.execute(tx),
    );
  }
}
