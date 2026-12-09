import { randomUUID } from "node:crypto";

import { sql } from "kysely";

import { localDate } from "@/server/clock/calendar";
import { CommandRefused } from "@/server/commands/command";
import { isCalendarDate } from "@/server/commands/fields";
import type { Tx } from "@/server/db/database";
import { FileRefused, MAX_FILE_BYTES, MERCURIUS_FILES, type StoredFile, type Upload } from "@/server/files/file-store";
import type { FileType } from "@/server/files/file-types";
import { normaliseEmail } from "@/server/people/addresses";
import {
  isAcceptanceMethod,
  MERCURIUS_TIME_ZONE,
  parseRate,
  termsStanding,
  type AcceptanceMethod,
  type TermsStanding,
  type TermsVersion,
} from "@/server/referrals/terms";
import { isPostgresError } from "./database";
import type { SignedInStaff, StaffServices } from "./services";

/**
 * Mercurius-side Vendor records and Referral Terms in the Staff Console (D-104,
 * D-112, D-152). They live in the mercurius schema, which the Workspace role
 * can't read. Staff read it directly and change it only through staff_console
 * functions, each of which writes its entry in mercurius.audit_log.
 *
 * - One Vendor record per Marketplace Vendor. Its details are copied from
 *   Marketplace by hand (D-021) and kept as versions.
 * - Referral Terms versions and acceptances are never edited. A mistaken
 *   acceptance is corrected by a new entry with a reason, which replaces it.
 * - Demo Vendors and demo Referral Terms (D-152) are left out of the lists here.
 *   Only the demo seed makes or changes them.
 */

export const ADD_VENDOR = "vendor.add";
export const EDIT_VENDOR = "vendor.edit_details";
export const PUBLISH_TERMS = "referral_terms.publish";
export const RECORD_ACCEPTANCE = "referral_terms.record_acceptance";
export const CORRECT_ACCEPTANCE = "referral_terms.correct_acceptance";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DEMO_MARKETPLACE_ID = /^DEMO-[0-9]{4}$/i;

/** A Referral Terms document is a PDF; an acceptance, the signed PDF or a scan or picture of it. */
export const TERMS_DOCUMENT_TYPES: readonly FileType[] = ["pdf"];
export const ACCEPTANCE_FILE_TYPES: readonly FileType[] = ["pdf", "jpeg", "png"];

/** Today on Mercurius's calendar, YYYY-MM-DD. */
export function mercuriusToday(services: Pick<StaffServices, "clock">): string {
  return localDate(services.clock.now(), MERCURIUS_TIME_ZONE);
}

// ---------------------------------------------------------------------------
// What staff see
// ---------------------------------------------------------------------------

/** The details copied from the Vendor's Marketplace listing. */
export interface VendorDetails {
  businessName: string;
  contactName: string;
  email: string;
  phone: string;
  website: string | null;
  services: string;
}

export interface ReferralTermsVersion extends TermsVersion {
  demo: boolean;
  document: MercuriusFile;
  staffName: string;
}

export interface MercuriusFile {
  id: string;
  fileName: string | null;
  contentType: string;
}

export interface Acceptance {
  id: string;
  termsId: string;
  termsLabel: string;
  acceptedOn: string;
  signerName: string;
  signerTitle: string;
  method: AcceptanceMethod;
  file: MercuriusFile;
  recordedAt: Date;
  staffName: string;
  /** The entry this one corrects, with the reason. */
  correctsId: string | null;
  correctionReason: string | null;
  /** The entry that replaces this one, if it was corrected. */
  correctedById: string | null;
}

export interface VendorSummary extends VendorDetails {
  id: string;
  marketplaceId: string;
  demo: boolean;
  /** Against the version in effect today, among real or demo terms as the Vendor is. */
  standing: TermsStanding<ReferralTermsVersion, Acceptance>;
}

export interface VendorRecord extends VendorSummary {
  createdAt: Date;
  createdByName: string;
  /** Every version of its details, newest first. */
  detailHistory: (VendorDetails & { recordedAt: Date; staffName: string })[];
  /** Every acceptance entry, newest first, corrections and corrected ones included. */
  acceptances: Acceptance[];
  /** The Referral Terms it could accept: real ones, or the demo ones for a demo Vendor. */
  terms: ReferralTermsVersion[];
}

async function readTerms(tx: Tx, { demo }: { demo: boolean }): Promise<ReferralTermsVersion[]> {
  const rows = await tx
    .selectFrom("mercurius.referralTerms as t")
    .innerJoin("mercurius.storedFile as f", "f.id", "t.documentFileId")
    .select([
      "t.id",
      "t.demo",
      "t.label",
      "t.effectiveOn",
      "t.rateBasisPoints",
      "t.publishedAt",
      "t.staffName",
      "f.id as fileId",
      "f.fileName",
      "f.contentType",
    ])
    .where("t.demo", "=", demo)
    .orderBy("t.effectiveOn", "desc")
    .orderBy("t.publishedAt", "desc")
    .execute();
  return rows.map((row) => ({
    id: row.id,
    demo: row.demo,
    label: row.label,
    effectiveOn: row.effectiveOn,
    rateBasisPoints: row.rateBasisPoints,
    publishedAt: new Date(row.publishedAt),
    staffName: row.staffName,
    document: { id: row.fileId, fileName: row.fileName, contentType: row.contentType },
  }));
}

async function readAcceptances(tx: Tx, vendorIds: readonly string[]): Promise<Map<string, Acceptance[]>> {
  const byVendor = new Map<string, Acceptance[]>(vendorIds.map((id) => [id, []]));
  if (vendorIds.length === 0) return byVendor;
  const rows = await tx
    .selectFrom("mercurius.referralTermsAcceptance as a")
    .innerJoin("mercurius.referralTerms as t", "t.id", "a.termsId")
    .innerJoin("mercurius.storedFile as f", "f.id", "a.fileId")
    .leftJoin("mercurius.referralTermsAcceptance as c", "c.correctsId", "a.id")
    .select([
      "a.id",
      "a.vendorId",
      "a.termsId",
      "t.label as termsLabel",
      "a.acceptedOn",
      "a.signerName",
      "a.signerTitle",
      "a.method",
      "a.recordedAt",
      "a.staffName",
      "a.correctsId",
      "a.correctionReason",
      "c.id as correctedById",
      "f.id as fileId",
      "f.fileName",
      "f.contentType",
    ])
    .where("a.vendorId", "in", vendorIds)
    .orderBy("a.recordedAt", "desc")
    .orderBy("a.id")
    .execute();
  for (const row of rows) {
    byVendor.get(row.vendorId)!.push({
      id: row.id,
      termsId: row.termsId,
      termsLabel: row.termsLabel,
      acceptedOn: row.acceptedOn,
      signerName: row.signerName,
      signerTitle: row.signerTitle,
      method: row.method as AcceptanceMethod,
      file: { id: row.fileId, fileName: row.fileName, contentType: row.contentType },
      recordedAt: new Date(row.recordedAt),
      staffName: row.staffName,
      correctsId: row.correctsId,
      correctionReason: row.correctionReason,
      correctedById: row.correctedById,
    });
  }
  return byVendor;
}

const CURRENT_VENDOR_COLUMNS = [
  "id",
  "marketplaceId",
  "demo",
  "createdAt",
  "businessName",
  "contactName",
  "email",
  "phone",
  "website",
  "services",
] as const;

function details(row: {
  businessName: string | null;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  services: string | null;
}): VendorDetails {
  return {
    businessName: row.businessName!,
    contactName: row.contactName!,
    email: row.email!,
    phone: row.phone!,
    website: row.website,
    services: row.services!,
  };
}

/** Every real Vendor record, by business name, with where each stands on the current terms. Never a demo one (D-152). */
export async function listVendors(services: Pick<StaffServices, "database" | "clock">): Promise<VendorSummary[]> {
  return vendorsOf(services, { demo: false });
}

/**
 * The Vendors that can be referred on an Association: real ones on a real
 * Association, and the demo ones only on a demo Association (D-152, D-191).
 */
export async function referableVendors(
  services: Pick<StaffServices, "database" | "clock">,
  { demo }: { demo: boolean },
): Promise<VendorSummary[]> {
  return vendorsOf(services, { demo });
}

async function vendorsOf(services: Pick<StaffServices, "database" | "clock">, { demo }: { demo: boolean }): Promise<VendorSummary[]> {
  const today = mercuriusToday(services);
  const { rows, terms, acceptances } = await services.database.transaction(async (tx) => {
    const rows = await tx
      .selectFrom("mercurius.currentVendor")
      .select(CURRENT_VENDOR_COLUMNS)
      .where("demo", "=", demo)
      .execute();
    return {
      rows,
      terms: await readTerms(tx, { demo }),
      acceptances: await readAcceptances(
        tx,
        rows.map((row) => row.id!),
      ),
    };
  });
  return rows
    .map(
      (row): VendorSummary => ({
        id: row.id!,
        marketplaceId: row.marketplaceId!,
        demo: row.demo!,
        ...details(row),
        standing: termsStanding(terms, acceptances.get(row.id!)!, today),
      }),
    )
    .sort((a, b) => a.businessName.localeCompare(b.businessName, "en", { sensitivity: "base" }) || a.id.localeCompare(b.id));
}

/**
 * One Vendor as a Referral reads it, in the Referral's own transaction: its
 * current details with their version, and where it stands on the terms in effect
 * on `today`. Null if there's no such Vendor.
 */
export async function vendorForReferral(
  tx: Tx,
  vendorId: string,
  today: string,
): Promise<(VendorSummary & { detailsId: number }) | null> {
  if (!UUID.test(vendorId)) return null;
  const vendor = await tx
    .selectFrom("mercurius.vendor")
    .select(["id", "marketplaceId", "demo"])
    .where("id", "=", vendorId)
    .executeTakeFirst();
  if (!vendor) return null;
  const latest = await tx
    .selectFrom("mercurius.vendorDetails")
    .select(["id", "businessName", "contactName", "email", "phone", "website", "services"])
    .where("vendorId", "=", vendorId)
    .orderBy("id", "desc")
    .limit(1)
    .executeTakeFirstOrThrow();
  const terms = await readTerms(tx, { demo: vendor.demo });
  const acceptances = (await readAcceptances(tx, [vendorId])).get(vendorId)!;
  return {
    id: vendor.id,
    marketplaceId: vendor.marketplaceId,
    demo: vendor.demo,
    ...details(latest),
    detailsId: Number(latest.id),
    standing: termsStanding(terms, acceptances, today),
  };
}

/** One Vendor record, demo or real, with its history; null if there's none. */
export async function getVendor(
  services: Pick<StaffServices, "database" | "clock">,
  vendorId: string,
): Promise<VendorRecord | null> {
  if (!UUID.test(vendorId)) return null;
  const today = mercuriusToday(services);
  return services.database.transaction(async (tx) => {
    const vendor = await tx
      .selectFrom("mercurius.vendor")
      .select(["id", "marketplaceId", "demo", "createdAt", "createdByName"])
      .where("id", "=", vendorId)
      .executeTakeFirst();
    if (!vendor) return null;
    const history = await tx
      .selectFrom("mercurius.vendorDetails")
      .select(["businessName", "contactName", "email", "phone", "website", "services", "recordedAt", "staffName"])
      .where("vendorId", "=", vendorId)
      .orderBy("id", "desc")
      .execute();
    const terms = await readTerms(tx, { demo: vendor.demo });
    const acceptances = (await readAcceptances(tx, [vendorId])).get(vendorId)!;
    return {
      id: vendor.id,
      marketplaceId: vendor.marketplaceId,
      demo: vendor.demo,
      createdAt: new Date(vendor.createdAt),
      createdByName: vendor.createdByName,
      ...details(history[0]!),
      standing: termsStanding(terms, acceptances, today),
      detailHistory: history.map((row) => ({ ...details(row), recordedAt: new Date(row.recordedAt), staffName: row.staffName })),
      acceptances,
      terms,
    };
  });
}

/** Every real Referral Terms version, latest effective first. Never the demo ones (D-152). */
export async function listReferralTerms(
  services: Pick<StaffServices, "database">,
): Promise<ReferralTermsVersion[]> {
  return services.database.transaction((tx) => readTerms(tx, { demo: false }));
}

/** A Referral Terms document or acceptance file, with its bytes; null if there's none. */
export async function openMercuriusFile(
  services: Pick<StaffServices, "database" | "files">,
  fileId: string,
): Promise<{ file: StoredFile; bytes: Uint8Array } | null> {
  if (!UUID.test(fileId)) return null;
  const row = await services.database.transaction((tx) =>
    tx.selectFrom("mercurius.storedFile").selectAll().where("id", "=", fileId).executeTakeFirst(),
  );
  if (!row) return null;
  const bytes = await services.files.readKept(row.storageKey);
  return {
    file: {
      id: row.id,
      associationId: MERCURIUS_FILES,
      contentType: row.contentType,
      sizeBytes: Number(row.sizeBytes),
      sha256: row.sha256,
      storedAt: new Date(row.storedAt),
      fileName: row.fileName,
    },
    bytes,
  };
}

/** A one-time address for the browser to upload a Referral Terms document or acceptance file to. */
export function beginMercuriusUpload(services: Pick<StaffServices, "files">): Promise<Upload> {
  return services.files.beginUpload(MERCURIUS_FILES);
}

// ---------------------------------------------------------------------------
// Checking what staff typed
// ---------------------------------------------------------------------------

export type VendorDetailsInput = { [K in keyof VendorDetails]: string };

export interface NewVendor extends VendorDetailsInput {
  marketplaceId: string;
}

/** Problems with a Vendor's details, by field. */
export function checkVendorDetails(input: VendorDetailsInput): Partial<Record<keyof VendorDetails, string>> {
  const problems: Partial<Record<keyof VendorDetails, string>> = {};
  if (!input.businessName.trim()) problems.businessName = "Enter the business name.";
  if (!input.contactName.trim()) problems.contactName = "Enter the contact's name.";
  if (!input.email.trim()) problems.email = "Enter the e-mail address.";
  else if (!normaliseEmail(input.email)) problems.email = `"${input.email.trim()}" is not an e-mail address.`;
  if (!input.phone.trim()) problems.phone = "Enter the telephone number.";
  if (!input.services.trim()) problems.services = "Say what services the Vendor offers.";
  return problems;
}

/** Problems with a new Vendor record, by field. */
export function checkNewVendor(input: NewVendor): Partial<Record<keyof NewVendor, string>> {
  const problems: Partial<Record<keyof NewVendor, string>> = checkVendorDetails(input);
  const marketplaceId = input.marketplaceId.trim();
  if (!marketplaceId) problems.marketplaceId = "Enter the Vendor's Marketplace ID.";
  else if (marketplaceId.length > 64) problems.marketplaceId = "A Marketplace ID is at most 64 characters.";
  else if (DEMO_MARKETPLACE_ID.test(marketplaceId)) problems.marketplaceId = "DEMO- IDs are kept for demo Vendors.";
  return problems;
}

function detailsJson(input: VendorDetailsInput) {
  return {
    businessName: input.businessName.trim(),
    contactName: input.contactName.trim(),
    email: normaliseEmail(input.email),
    phone: input.phone.trim(),
    website: input.website.trim() || null,
    services: input.services.trim(),
  };
}

export interface NewTerms {
  label: string;
  effectiveOn: string;
  rate: string;
  documentUploadId: string | null;
  documentFileName: string | null;
}

/** Problems with a new Referral Terms version, by field. */
export function checkNewTerms(input: NewTerms, today: string): Partial<Record<keyof NewTerms, string>> {
  const problems: Partial<Record<keyof NewTerms, string>> = {};
  if (!input.label.trim()) problems.label = "Give the version a label, such as \"2027 Referral Terms\".";
  else if (input.label.trim().length > 120) problems.label = "A label is at most 120 characters.";
  if (!isCalendarDate(input.effectiveOn)) problems.effectiveOn = "Enter the date the terms take effect.";
  else if (input.effectiveOn < today) problems.effectiveOn = "The terms can't take effect before today.";
  if (parseRate(input.rate) === null) {
    problems.rate = "Enter the rate as a percentage above 0 and at most 100, to two decimal places, such as 5 or 7.5.";
  }
  if (!input.documentUploadId) problems.documentUploadId = "Choose the terms document, a PDF.";
  return problems;
}

export interface AcceptanceInput {
  termsId: string;
  acceptedOn: string;
  signerName: string;
  signerTitle: string;
  method: string;
  fileUploadId: string | null;
  fileName: string | null;
}

export interface AcceptanceCorrection extends AcceptanceInput {
  reason: string;
}

/** Problems with an acceptance, by field. A correction may keep the file it corrects. */
export function checkAcceptance(
  input: AcceptanceInput,
  today: string,
  { fileRequired }: { fileRequired: boolean },
): Partial<Record<keyof AcceptanceInput, string>> {
  const problems: Partial<Record<keyof AcceptanceInput, string>> = {};
  if (!UUID.test(input.termsId)) problems.termsId = "Choose the Referral Terms version the Vendor accepted.";
  if (!isCalendarDate(input.acceptedOn)) problems.acceptedOn = "Enter the date the Vendor accepted.";
  else if (input.acceptedOn > today) problems.acceptedOn = "The date the Vendor accepted can't be in the future.";
  if (!input.signerName.trim()) problems.signerName = "Enter the name of the person who signed for the Vendor.";
  if (!input.signerTitle.trim()) problems.signerTitle = "Enter their title, such as Owner or President.";
  if (!isAcceptanceMethod(input.method)) problems.method = "Choose how the Vendor accepted.";
  if (fileRequired && !input.fileUploadId) problems.fileUploadId = "Choose the signed copy or e-mail, as a PDF or picture.";
  return problems;
}

/** Problems with a correction, by field: an acceptance's, and a reason. */
export function checkCorrection(
  input: AcceptanceCorrection,
  today: string,
): Partial<Record<keyof AcceptanceCorrection, string>> {
  const problems: Partial<Record<keyof AcceptanceCorrection, string>> = checkAcceptance(input, today, {
    fileRequired: false,
  });
  if (!input.reason.trim()) problems.reason = "Say what was wrong with the entry.";
  return problems;
}

function firstProblem(command: string, problems: Record<string, string | undefined>): void {
  const problem = Object.values(problems).find(Boolean);
  if (problem) throw new CommandRefused(command, problem);
}

function acceptanceJson(input: AcceptanceInput) {
  return {
    termsId: input.termsId,
    acceptedOn: input.acceptedOn,
    signerName: input.signerName.trim(),
    signerTitle: input.signerTitle.trim(),
    method: input.method,
  };
}

/** Checks an upload and moves it into records under mercurius/, for a function to record. */
async function keepFile(
  services: Pick<StaffServices, "files" | "clock">,
  command: string,
  what: string,
  { uploadId, fileName, types }: { uploadId: string; fileName: string | null; types: readonly FileType[] },
) {
  try {
    const kept = await services.files.keepUnrecorded({
      associationId: MERCURIUS_FILES,
      uploadId,
      types,
      maxBytes: MAX_FILE_BYTES,
      now: services.clock.now(),
      fileName,
    });
    return {
      id: kept.id,
      storageKey: kept.storageKey,
      contentType: kept.contentType,
      sizeBytes: kept.sizeBytes,
      sha256: kept.sha256,
      fileName: kept.fileName ?? null,
    };
  } catch (error) {
    if (error instanceof FileRefused) throw new CommandRefused(command, `${what}: ${error.message}`);
    throw error;
  }
}

const sentence = (error: unknown) => (error as Error).message.replace(/\.?$/, ".");

// ---------------------------------------------------------------------------
// Changes, each through a staff_console function that logs it
// ---------------------------------------------------------------------------

/** Adds a Vendor record for a Marketplace Vendor (D-104). Returns its id. */
export async function addVendor(
  services: Pick<StaffServices, "database" | "clock">,
  staff: SignedInStaff,
  input: NewVendor,
): Promise<{ vendorId: string }> {
  firstProblem(ADD_VENDOR, checkNewVendor(input));
  const vendorId = randomUUID();
  const marketplaceId = input.marketplaceId.trim();
  try {
    await services.database.transaction((tx) =>
      sql`
        select staff_console.add_vendor(
          ${staff.id}::uuid, ${services.clock.now()}, ${vendorId}::uuid, ${marketplaceId},
          ${JSON.stringify(detailsJson(input))}::jsonb
        )
      `.execute(tx),
    );
  } catch (error) {
    if (isPostgresError(error, "23505")) {
      throw new CommandRefused(ADD_VENDOR, `There is already a Vendor record for Marketplace ID ${marketplaceId}.`);
    }
    throw error;
  }
  return { vendorId };
}

/** Records a Vendor's changed details as a new version; the earlier ones are kept. */
export async function editVendorDetails(
  services: Pick<StaffServices, "database" | "clock">,
  staff: SignedInStaff,
  vendorId: string,
  input: VendorDetailsInput,
): Promise<void> {
  if (!UUID.test(vendorId)) throw new CommandRefused(EDIT_VENDOR, "There is no such Vendor.");
  firstProblem(EDIT_VENDOR, checkVendorDetails(input));
  try {
    await services.database.transaction((tx) =>
      sql`
        select staff_console.edit_vendor_details(
          ${staff.id}::uuid, ${services.clock.now()}, ${vendorId}::uuid, ${JSON.stringify(detailsJson(input))}::jsonb
        )
      `.execute(tx),
    );
  } catch (error) {
    if (isPostgresError(error, "P0002")) throw new CommandRefused(EDIT_VENDOR, "There is no such Vendor.");
    if (isPostgresError(error, "23514")) throw new CommandRefused(EDIT_VENDOR, sentence(error));
    throw error;
  }
}

/** Publishes a Referral Terms version (D-112). It is never changed afterwards. */
export async function publishReferralTerms(
  services: Pick<StaffServices, "database" | "clock" | "files">,
  staff: SignedInStaff,
  input: NewTerms,
): Promise<{ termsId: string }> {
  firstProblem(PUBLISH_TERMS, checkNewTerms(input, mercuriusToday(services)));
  const document = await keepFile(services, PUBLISH_TERMS, "The terms document", {
    uploadId: input.documentUploadId!,
    fileName: input.documentFileName,
    types: TERMS_DOCUMENT_TYPES,
  });
  const termsId = randomUUID();
  const label = input.label.trim();
  try {
    await services.database.transaction((tx) =>
      sql`
        select staff_console.publish_referral_terms(
          ${staff.id}::uuid, ${services.clock.now()}, ${termsId}::uuid, ${label}, ${input.effectiveOn}::date,
          ${parseRate(input.rate)!}::integer, ${JSON.stringify(document)}::jsonb
        )
      `.execute(tx),
    );
  } catch (error) {
    if (isPostgresError(error, "23505")) {
      throw new CommandRefused(PUBLISH_TERMS, `There is already a Referral Terms version labelled "${label}".`);
    }
    if (isPostgresError(error, "23514")) throw new CommandRefused(PUBLISH_TERMS, sentence(error));
    throw error;
  }
  return { termsId };
}

function acceptanceRefusal(command: string, error: unknown): never {
  if (isPostgresError(error, "23503")) {
    throw new CommandRefused(command, "Choose one of the Referral Terms versions listed.");
  }
  if (isPostgresError(error, "23514")) throw new CommandRefused(command, sentence(error));
  throw error as Error;
}

/** Records a Vendor's acceptance of a Referral Terms version (D-112). */
export async function recordAcceptance(
  services: Pick<StaffServices, "database" | "clock" | "files">,
  staff: SignedInStaff,
  vendorId: string,
  input: AcceptanceInput,
): Promise<{ acceptanceId: string }> {
  if (!UUID.test(vendorId)) throw new CommandRefused(RECORD_ACCEPTANCE, "There is no such Vendor.");
  firstProblem(RECORD_ACCEPTANCE, checkAcceptance(input, mercuriusToday(services), { fileRequired: true }));
  const file = await keepFile(services, RECORD_ACCEPTANCE, "The signed copy", {
    uploadId: input.fileUploadId!,
    fileName: input.fileName,
    types: ACCEPTANCE_FILE_TYPES,
  });
  const acceptanceId = randomUUID();
  try {
    await services.database.transaction((tx) =>
      sql`
        select staff_console.record_terms_acceptance(
          ${staff.id}::uuid, ${services.clock.now()}, ${acceptanceId}::uuid, ${vendorId}::uuid,
          ${JSON.stringify(acceptanceJson(input))}::jsonb, ${JSON.stringify(file)}::jsonb
        )
      `.execute(tx),
    );
  } catch (error) {
    if (isPostgresError(error, "P0002")) throw new CommandRefused(RECORD_ACCEPTANCE, "There is no such Vendor.");
    acceptanceRefusal(RECORD_ACCEPTANCE, error);
  }
  return { acceptanceId };
}

/**
 * Corrects an acceptance with a new entry and a reason (D-112). The mistaken
 * entry stays, replaced. Without a new file, the correction keeps the old one.
 */
export async function correctAcceptance(
  services: Pick<StaffServices, "database" | "clock" | "files">,
  staff: SignedInStaff,
  acceptanceId: string,
  input: AcceptanceCorrection,
): Promise<{ acceptanceId: string }> {
  if (!UUID.test(acceptanceId)) throw new CommandRefused(CORRECT_ACCEPTANCE, "There is no such acceptance.");
  firstProblem(CORRECT_ACCEPTANCE, checkCorrection(input, mercuriusToday(services)));
  const file = input.fileUploadId
    ? await keepFile(services, CORRECT_ACCEPTANCE, "The signed copy", {
        uploadId: input.fileUploadId,
        fileName: input.fileName,
        types: ACCEPTANCE_FILE_TYPES,
      })
    : null;
  const correctionId = randomUUID();
  try {
    await services.database.transaction((tx) =>
      sql`
        select staff_console.correct_terms_acceptance(
          ${staff.id}::uuid, ${services.clock.now()}, ${correctionId}::uuid, ${acceptanceId}::uuid,
          ${JSON.stringify(acceptanceJson(input))}::jsonb, ${file ? JSON.stringify(file) : null}::jsonb,
          ${input.reason.trim()}
        )
      `.execute(tx),
    );
  } catch (error) {
    if (isPostgresError(error, "P0002")) throw new CommandRefused(CORRECT_ACCEPTANCE, "There is no such acceptance.");
    if (isPostgresError(error, "23505")) {
      throw new CommandRefused(
        CORRECT_ACCEPTANCE,
        "This entry has already been corrected. Reload the page and correct the entry that replaced it.",
      );
    }
    acceptanceRefusal(CORRECT_ACCEPTANCE, error);
  }
  return { acceptanceId: correctionId };
}
