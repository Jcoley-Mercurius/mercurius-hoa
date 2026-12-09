import { randomUUID } from "node:crypto";

import { sql } from "kysely";
import { afterAll, describe, expect, it, vi } from "vitest";

import { MORGAN_REYES, MORGAN_REYES_EMAIL } from "@/seed/heron-reach";
import { DEMO_VENDORS, seedDemoReferralSide } from "@/seed/heron-reach-vendors";
import { addFictionalStaffMember } from "@/server/staff-console/logins";
import { localDate } from "@/server/clock/calendar";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore, MERCURIUS_FILES } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { MERCURIUS_TIME_ZONE } from "@/server/referrals/terms";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { createStaffServices, type SignedInStaff } from "@/server/staff-console/services";
import {
  addVendor,
  correctAcceptance,
  editVendorDetails,
  getVendor,
  listReferralTerms,
  listVendors,
  openMercuriusFile,
  publishReferralTerms,
  recordAcceptance,
  type NewVendor,
} from "@/server/staff-console/vendors";
import { upload } from "./support";

/**
 * Ticket 35: Mercurius-side Vendor records and Referral Terms (D-104, D-112,
 * D-152). Staff keep one record per Marketplace Vendor and publish Referral Terms
 * versions; acceptances are never edited, and a correction is a new entry with a
 * reason. Demo Vendors and terms stay out of the Staff Console's lists. The
 * database tests prove the Workspace role can't read any of it.
 */

// Each case uploads and keeps several files through local Storage.
vi.setConfig({ testTimeout: 120_000 });

const database = createDatabase();
const staffDatabase = createStaffConsoleDatabase();
const files = createFileStore();

/**
 * Referral Terms are Mercurius-wide, and nothing here is ever deleted, so each run
 * works on a day of its own far ahead, later than any earlier run's: its versions
 * are then the ones in effect on its own days.
 */
const RUN_DAY = new Date(Date.UTC(2200, 0, 1) + Math.floor((Date.now() - Date.UTC(2026, 0, 1)) / 60_000) * 86_400_000);
const clock = new FakeClock(new Date(RUN_DAY.getTime() + 15 * 3_600_000));
const services = createStaffServices({ database: staffDatabase, clock, mailer: new MemoryTransport(), files });
const today = () => localDate(clock.now(), MERCURIUS_TIME_ZONE);

afterAll(async () => {
  await database.close();
  await staffDatabase.close();
});

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);
const run = randomUUID().slice(0, 8);

async function staffMember(name = "Sam Staff"): Promise<SignedInStaff> {
  const id = randomUUID();
  const email = `staff-${id.slice(0, 8)}@example.com`;
  await database.outsideAssociation((tx) =>
    sql`select staff.create_fictional_member(${id}::uuid, ${name}, ${email}, ${clock.now()})`.execute(tx),
  );
  return { id, name, email, twoFactorEnabled: true };
}

function newVendor(overrides: Partial<NewVendor> = {}): NewVendor {
  return {
    marketplaceId: `MP-${randomUUID().slice(0, 8)}`,
    businessName: "Gulf Breeze Grounds",
    contactName: "Ana Ruiz",
    email: "Bids@GulfBreeze.example.com",
    phone: "(239) 555-0110",
    website: "",
    services: "Landscape maintenance",
    ...overrides,
  };
}

async function publish(
  staff: SignedInStaff,
  label: string,
  effectiveOn = today(),
  rate = "6",
  // A version the form's checks refuse never reaches its upload.
  { uploaded = true }: { uploaded?: boolean } = {},
) {
  const documentUploadId = uploaded
    ? await upload(files, MERCURIUS_FILES, pdf(label), "application/pdf")
    : `${MERCURIUS_FILES}/${randomUUID()}`;
  return publishReferralTerms(services, staff, {
    label,
    effectiveOn,
    rate,
    documentUploadId,
    documentFileName: "terms.pdf",
  });
}

async function accept(staff: SignedInStaff, vendorId: string, termsId: string, acceptedOn = today()) {
  const fileUploadId = await upload(files, MERCURIUS_FILES, pdf("signed"), "application/pdf");
  return recordAcceptance(services, staff, vendorId, {
    termsId,
    acceptedOn,
    signerName: "Ana Ruiz",
    signerTitle: "Owner",
    method: "signed_copy",
    fileUploadId,
    fileName: "signed.pdf",
  });
}

async function mercuriusAudit(actorId: string) {
  return staffDatabase.transaction((tx) =>
    tx
      .selectFrom("mercurius.auditLog")
      .select(["command", "detail"])
      .where("actorId", "=", actorId)
      .orderBy("id")
      .execute(),
  );
}

describe("Vendor records", () => {
  it("are one per Marketplace Vendor, with copied details kept as versions, each change logged", async () => {
    const sam = await staffMember();
    const input = newVendor();
    const { vendorId } = await addVendor(services, sam, input);

    await expect(addVendor(services, sam, newVendor({ marketplaceId: input.marketplaceId.toLowerCase() }))).rejects.toThrow(
      `There is already a Vendor record for Marketplace ID ${input.marketplaceId.toLowerCase()}.`,
    );
    await expect(addVendor(services, sam, newVendor({ marketplaceId: "DEMO-0099" }))).rejects.toThrow(
      "DEMO- IDs are kept for demo Vendors.",
    );

    clock.advance(3_600_000);
    await editVendorDetails(services, sam, vendorId, { ...input, businessName: "Gulf Breeze Grounds LLC", website: "gulfbreeze.example.com" });
    await expect(
      editVendorDetails(services, sam, vendorId, { ...input, businessName: "Gulf Breeze Grounds LLC", website: "gulfbreeze.example.com" }),
    ).rejects.toThrow("Nothing has changed.");

    const vendor = await getVendor(services, vendorId);
    expect(vendor).toMatchObject({
      marketplaceId: input.marketplaceId,
      demo: false,
      businessName: "Gulf Breeze Grounds LLC",
      email: "bids@gulfbreeze.example.com",
      website: "gulfbreeze.example.com",
      createdByName: "Sam Staff",
    });
    expect(vendor!.detailHistory.map((d) => d.businessName)).toEqual(["Gulf Breeze Grounds LLC", "Gulf Breeze Grounds"]);
    expect((await listVendors(services)).map((v) => v.id)).toContain(vendorId);

    expect((await mercuriusAudit(sam.id)).map((entry) => entry.command)).toEqual(["vendor.add", "vendor.edit_details"]);
  });
});

describe("Referral Terms", () => {
  it("are published with a document and rate, and the latest in effect is current", async () => {
    const sam = await staffMember();
    const { termsId } = await publish(sam, `Terms ${run} A`, today(), "7.5");
    const { termsId: upcomingId } = await publish(sam, `Terms ${run} B`, localDate(new Date(clock.now().getTime() + 30 * 86_400_000), MERCURIUS_TIME_ZONE));

    const terms = await listReferralTerms(services);
    const published = terms.find((t) => t.id === termsId)!;
    expect(published).toMatchObject({ label: `Terms ${run} A`, effectiveOn: today(), rateBasisPoints: 750, staffName: "Sam Staff" });
    expect(terms.some((t) => t.id === upcomingId)).toBe(true);
    expect(terms.every((t) => !t.demo)).toBe(true);

    const document = await openMercuriusFile(services, published.document.id);
    expect(new TextDecoder().decode(document!.bytes)).toContain(`Terms ${run} A`);

    await expect(publish(sam, `terms ${run} a`)).rejects.toThrow(`There is already a Referral Terms version labelled "terms ${run} a".`);
    const yesterday = localDate(new Date(clock.now().getTime() - 86_400_000), MERCURIUS_TIME_ZONE);
    await expect(publish(sam, `Terms ${run} C`, yesterday, "6", { uploaded: false })).rejects.toThrow(
      "The terms can't take effect before today.",
    );
    await expect(publish(sam, `Terms ${run} D`, today(), "0", { uploaded: false })).rejects.toThrow(
      "Enter the rate as a percentage",
    );
  });

  it("are accepted by a Vendor, which then stands accepted on the current version", async () => {
    clock.advance(86_400_000);
    const sam = await staffMember();
    const { vendorId } = await addVendor(services, sam, newVendor());
    expect((await getVendor(services, vendorId))!.standing).toMatchObject({ kind: "not_accepted" });

    const { termsId } = await publish(sam, `Terms ${run} E`);
    const { acceptanceId } = await accept(sam, vendorId, termsId);

    const vendor = await getVendor(services, vendorId);
    expect(vendor!.standing).toMatchObject({ kind: "accepted", terms: { id: termsId }, acceptance: { id: acceptanceId } });
    expect(vendor!.acceptances[0]).toMatchObject({
      termsLabel: `Terms ${run} E`,
      acceptedOn: today(),
      signerName: "Ana Ruiz",
      signerTitle: "Owner",
      method: "signed_copy",
      staffName: "Sam Staff",
      correctsId: null,
    });

    const tomorrow = localDate(new Date(clock.now().getTime() + 86_400_000), MERCURIUS_TIME_ZONE);
    await expect(accept(sam, vendorId, termsId, tomorrow)).rejects.toThrow("can't be in the future");
  });

  it("acceptances are never edited: a correction is a new entry with a reason, and the mistaken one stays", async () => {
    clock.advance(86_400_000);
    const sam = await staffMember();
    const { vendorId } = await addVendor(services, sam, newVendor());
    const { termsId } = await publish(sam, `Terms ${run} F`);
    const { acceptanceId } = await accept(sam, vendorId, termsId);

    const correction = {
      termsId,
      acceptedOn: today(),
      signerName: "Ana Ruiz",
      signerTitle: "President",
      method: "signed_copy",
      fileUploadId: null,
      fileName: null,
    };
    await expect(correctAcceptance(services, sam, acceptanceId, { ...correction, reason: " " })).rejects.toThrow(
      "Say what was wrong with the entry.",
    );

    clock.advance(300_000);
    const { acceptanceId: correctionId } = await correctAcceptance(services, sam, acceptanceId, {
      ...correction,
      reason: "Ana signed as President, not Owner.",
    });

    const vendor = await getVendor(services, vendorId);
    expect(vendor!.acceptances.map((a) => [a.id, a.signerTitle, a.correctsId, a.correctionReason, a.correctedById])).toEqual([
      [correctionId, "President", acceptanceId, "Ana signed as President, not Owner.", null],
      [acceptanceId, "Owner", null, null, correctionId],
    ]);
    // Without a new file, the correction keeps the signed copy it corrects.
    expect(vendor!.acceptances[0]!.file.id).toBe(vendor!.acceptances[1]!.file.id);
    expect(vendor!.standing).toMatchObject({ kind: "accepted", acceptance: { id: correctionId } });

    await expect(
      correctAcceptance(services, sam, acceptanceId, { ...correction, signerTitle: "CEO", reason: "Again." }),
    ).rejects.toThrow("This entry has already been corrected.");

    const audit = await mercuriusAudit(sam.id);
    expect(audit.map((entry) => entry.command)).toEqual([
      "vendor.add",
      "referral_terms.publish",
      "referral_terms.record_acceptance",
      "referral_terms.correct_acceptance",
    ]);
    expect(audit.at(-1)!.detail).toMatchObject({ correctsId: acceptanceId, reason: "Ana signed as President, not Owner." });
  });
});

describe("Demo Vendors and terms (D-152)", () => {
  // The same R as the Heron Reach seed's tests, so the shared demo records carry
  // the same dates whichever runs first.
  const R = new Date("2026-11-16T19:00:00Z");

  it("are made once by the seed, and left out of the Staff Console's lists", async () => {
    await addFictionalStaffMember(database, { ...MORGAN_REYES, email: MORGAN_REYES_EMAIL }, R);
    await seedDemoReferralSide({ database, files, resetMoment: R, staffId: MORGAN_REYES.id });
    await seedDemoReferralSide({ database, files, resetMoment: R, staffId: MORGAN_REYES.id });

    const demo = await staffDatabase.transaction((tx) =>
      tx
        .selectFrom("mercurius.vendor")
        .select(["id", "marketplaceId"])
        .where("demo", "=", true)
        .where("marketplaceId", "in", DEMO_VENDORS.map((v) => v.marketplaceId))
        .execute(),
    );
    expect(demo.map((v) => v.marketplaceId).sort()).toEqual(["DEMO-0001", "DEMO-0002"]);

    const listed = await listVendors(services);
    expect(listed.some((v) => v.demo || v.marketplaceId.startsWith("DEMO-"))).toBe(false);
    expect((await listReferralTerms(services)).some((t) => t.demo || t.label === "Demonstration terms")).toBe(false);

    // A demo Vendor is still opened by its id, standing on the demo terms.
    const palmetto = await getVendor(services, demo.find((v) => v.marketplaceId === "DEMO-0001")!.id);
    expect(palmetto).toMatchObject({ businessName: "Palmetto Edge Landscaping Inc.", demo: true });
    expect(palmetto!.standing).toMatchObject({
      kind: "accepted",
      terms: { label: "Demonstration terms", rateBasisPoints: 500 },
    });
    expect(palmetto!.acceptances).toHaveLength(1);

    const sam = await staffMember();
    await expect(
      editVendorDetails(services, sam, palmetto!.id, { ...palmetto!, website: "", businessName: "Renamed" }),
    ).rejects.toBeInstanceOf(CommandRefused);
  });
});
