"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { safeNext } from "@/lib/routing/next-path";
import { CommandRefused } from "@/server/commands/command";
import { withCookies } from "@/server/people/accept";
import { currentRequest } from "@/server/people/runtime";
import { beginEnrolment, completeEnrolment, signOut, verifySecondFactor, type Enrolment } from "@/server/people/sign-in";
import { checkNewAssociation, createAssociationWithManager, type NewAssociation } from "@/server/staff-console/associations";
import { staffServices } from "@/server/staff-console/runtime";
import { signInStaff } from "@/server/staff-console/services";
import { resetStaffSecondFactor } from "@/server/staff-console/staff-members";
import { requireStaff } from "./session";

/** What a Staff Console form shows after its action. */
export interface FormState {
  problem: string | null;
  enrolment?: Enrolment;
  /** What was typed, to put back after a problem. Never a password. */
  values?: Record<string, string>;
  /** Problems with single fields, shown beside them. */
  fieldProblems?: Record<string, string>;
  done?: string;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

function withNext(path: string, next: string | null): string {
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}

// ---------------------------------------------------------------------------
// Signing in (D-126, D-164)
// ---------------------------------------------------------------------------

export async function signInAction(_previous: FormState, form: FormData): Promise<FormState> {
  const services = staffServices();
  const request = await currentRequest();
  const email = text(form, "email");
  const password = text(form, "password");
  const next = safeNext(text(form, "next"));

  const outcome = await signInStaff(services, request, { email, password });
  if (outcome.kind === "second-factor") redirect(withNext("/sign-in/code", next));
  if (outcome.kind !== "enrol") return { problem: outcome.message, values: { email } };

  // No authenticator yet: staff must enrol one before anything else (D-126).
  const enrolling = await beginEnrolment(services, withCookies(request, outcome.cookies), { password });
  if (enrolling.kind !== "enrolling") return { problem: enrolling.message, values: { email } };
  return { problem: null, enrolment: enrolling.enrolment };
}

export async function secondFactorAction(_previous: FormState, form: FormData): Promise<FormState> {
  const next = safeNext(text(form, "next"));
  const outcome = await verifySecondFactor(staffServices(), await currentRequest(), { code: text(form, "code") });
  if (outcome.kind === "signed-in") redirect(next ?? "/");
  if (outcome.kind === "start-again") redirect(withNext("/sign-in", next));
  return { problem: outcome.message };
}

export async function beginEnrolmentAction(_previous: FormState, form: FormData): Promise<FormState> {
  const outcome = await beginEnrolment(staffServices(), await currentRequest(), { password: text(form, "password") });
  if (outcome.kind !== "enrolling") return { problem: outcome.message };
  return { problem: null, enrolment: outcome.enrolment };
}

export async function completeEnrolmentAction(previous: FormState, form: FormData): Promise<FormState> {
  const next = safeNext(text(form, "next"));
  const outcome = await completeEnrolment(staffServices(), await currentRequest(), { code: text(form, "code") });
  if (outcome.kind === "enrolled") redirect(next ?? "/");
  return { problem: outcome.message, enrolment: previous.enrolment };
}

export async function signOutAction(): Promise<void> {
  const request = await currentRequest();
  await signOut(staffServices(), request.headers);
  redirect("/sign-in");
}

// ---------------------------------------------------------------------------
// Setting up an Association (D-063, D-064)
// ---------------------------------------------------------------------------

export async function createAssociationAction(_previous: FormState, form: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const input: NewAssociation = {
    legalName: text(form, "legalName"),
    county: text(form, "county"),
    subdomain: text(form, "subdomain"),
    managerEmail: text(form, "managerEmail"),
  };
  const values = { ...input };
  const fieldProblems = checkNewAssociation(input);
  if (Object.keys(fieldProblems).length > 0) {
    return { problem: "Check the details below.", fieldProblems: fieldProblems as Record<string, string>, values };
  }

  let associationId: string;
  try {
    ({ associationId } = await createAssociationWithManager(staffServices(), staff, input));
  } catch (error) {
    if (error instanceof CommandRefused) return { problem: error.message, values };
    throw error;
  }
  revalidatePath("/");
  redirect(`/associations/${associationId}?created=1`);
}

// ---------------------------------------------------------------------------
// Resetting another staff member's second factor (D-126)
// ---------------------------------------------------------------------------

export async function resetSecondFactorAction(memberId: string): Promise<FormState> {
  const staff = await requireStaff();
  try {
    await resetStaffSecondFactor(staffServices(), staff, memberId);
  } catch (error) {
    if (error instanceof CommandRefused) return { problem: error.message };
    throw error;
  }
  revalidatePath("/staff");
  return { problem: null, done: "Reset. They will set up a new authenticator app at their next sign-in." };
}
