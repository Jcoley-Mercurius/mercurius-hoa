"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { CommandRefused } from "@/server/commands/command";
import { staffServices } from "@/server/staff-console/runtime";
import {
  addVendor,
  beginMercuriusUpload,
  checkAcceptance,
  checkCorrection,
  checkNewTerms,
  checkNewVendor,
  checkVendorDetails,
  correctAcceptance,
  editVendorDetails,
  mercuriusToday,
  publishReferralTerms,
  recordAcceptance,
  type AcceptanceCorrection,
  type AcceptanceInput,
  type NewTerms,
  type NewVendor,
  type VendorDetailsInput,
} from "@/server/staff-console/vendors";
import type { FormState } from "./actions";
import { requireStaff } from "./session";

/**
 * The Staff Console's Vendor records and Referral Terms (D-104, D-112): each
 * action checks the form, then runs one change through its staff_console function.
 */

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

function problems(fieldProblems: Record<string, string | undefined>, values: Record<string, string>): FormState | null {
  const found = Object.fromEntries(Object.entries(fieldProblems).filter(([, problem]) => problem)) as Record<string, string>;
  return Object.keys(found).length > 0 ? { problem: "Check the details below.", fieldProblems: found, values } : null;
}

function refused(error: unknown, values: Record<string, string>): FormState {
  if (error instanceof CommandRefused) return { problem: error.message, values };
  throw error;
}

function detailsFrom(form: FormData): VendorDetailsInput {
  return {
    businessName: text(form, "businessName"),
    contactName: text(form, "contactName"),
    email: text(form, "email"),
    phone: text(form, "phone"),
    website: text(form, "website"),
    services: text(form, "services"),
  };
}

/** A one-time address for a Referral Terms document or acceptance file. */
export async function beginMercuriusUploadAction(): Promise<{ uploadId: string; url: string }> {
  await requireStaff();
  return beginMercuriusUpload(staffServices());
}

export async function addVendorAction(_previous: FormState, form: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const input: NewVendor = { marketplaceId: text(form, "marketplaceId"), ...detailsFrom(form) };
  const values = { ...input };
  const found = problems(checkNewVendor(input), values);
  if (found) return found;

  let vendorId: string;
  try {
    ({ vendorId } = await addVendor(staffServices(), staff, input));
  } catch (error) {
    return refused(error, values);
  }
  revalidatePath("/vendors");
  redirect(`/vendors/${vendorId}?done=added`);
}

export async function editVendorAction(vendorId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const input = detailsFrom(form);
  const values = { ...input };
  const found = problems(checkVendorDetails(input), values);
  if (found) return found;

  try {
    await editVendorDetails(staffServices(), staff, vendorId, input);
  } catch (error) {
    return refused(error, values);
  }
  revalidatePath("/vendors");
  redirect(`/vendors/${vendorId}?done=edited`);
}

export async function publishTermsAction(_previous: FormState, form: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const services = staffServices();
  const input: NewTerms = {
    label: text(form, "label"),
    effectiveOn: text(form, "effectiveOn"),
    rate: text(form, "rate"),
    documentUploadId: text(form, "documentUploadId") || null,
    documentFileName: text(form, "documentUploadIdName") || null,
  };
  const values = { label: input.label, effectiveOn: input.effectiveOn, rate: input.rate };
  const found = problems(checkNewTerms(input, mercuriusToday(services)), values);
  if (found) return found;
  if (form.get("confirm") !== "yes") {
    return { problem: "Tick the box to confirm. A published version can't be changed.", values };
  }

  try {
    await publishReferralTerms(services, staff, input);
  } catch (error) {
    return refused(error, values);
  }
  revalidatePath("/referral-terms");
  revalidatePath("/vendors");
  redirect("/referral-terms?done=published");
}

function acceptanceFrom(form: FormData): AcceptanceInput {
  return {
    termsId: text(form, "termsId"),
    acceptedOn: text(form, "acceptedOn"),
    signerName: text(form, "signerName"),
    signerTitle: text(form, "signerTitle"),
    method: text(form, "method"),
    fileUploadId: text(form, "fileUploadId") || null,
    fileName: text(form, "fileUploadIdName") || null,
  };
}

function acceptanceValues(input: AcceptanceInput): Record<string, string> {
  const { termsId, acceptedOn, signerName, signerTitle, method } = input;
  return { termsId, acceptedOn, signerName, signerTitle, method };
}

export async function recordAcceptanceAction(vendorId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const services = staffServices();
  const input = acceptanceFrom(form);
  const values = acceptanceValues(input);
  const found = problems(checkAcceptance(input, mercuriusToday(services), { fileRequired: true }), values);
  if (found) return found;

  try {
    await recordAcceptance(services, staff, vendorId, input);
  } catch (error) {
    return refused(error, values);
  }
  revalidatePath("/vendors");
  redirect(`/vendors/${vendorId}?done=accepted`);
}

export async function correctAcceptanceAction(
  vendorId: string,
  acceptanceId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const staff = await requireStaff();
  const services = staffServices();
  const input: AcceptanceCorrection = { ...acceptanceFrom(form), reason: text(form, "reason") };
  const values = { ...acceptanceValues(input), reason: input.reason };
  const found = problems(checkCorrection(input, mercuriusToday(services)), values);
  if (found) return found;

  try {
    await correctAcceptance(services, staff, acceptanceId, input);
  } catch (error) {
    return refused(error, values);
  }
  revalidatePath("/vendors");
  redirect(`/vendors/${vendorId}?done=corrected`);
}
