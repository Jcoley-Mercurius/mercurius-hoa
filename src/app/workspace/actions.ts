"use server";

import { redirect } from "next/navigation";

import { acceptAsExistingLogin, acceptAsNewLogin, withCookies } from "@/server/people/accept";
import { currentRequest, peopleServices } from "@/server/people/runtime";
import {
  beginEnrolment,
  completeEnrolment,
  requestPasswordReset,
  resetPassword,
  signedInPerson,
  signIn,
  signOut,
  verifySecondFactor,
  type Enrolment,
} from "@/server/people/sign-in";
import { safeNext } from "@/lib/routing/next-path";

/** What a Workspace form shows after its action: a problem, or the enrolment step. */
export interface FormState {
  problem: string | null;
  enrolment?: Enrolment;
  /** What was typed, to put back after a problem. Never a password. */
  values?: Record<string, string>;
  done?: boolean;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

function withNext(path: string, next: string | null): string {
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}

export async function signInAction(_previous: FormState, form: FormData): Promise<FormState> {
  const services = peopleServices();
  const request = await currentRequest();
  const email = text(form, "email");
  const password = text(form, "password");
  const next = safeNext(text(form, "next"));

  const outcome = await signIn(services, request, { email, password });
  if (outcome.kind === "second-factor") redirect(withNext("/sign-in/code", next));
  if (outcome.kind !== "enrol") return { problem: outcome.message, values: { email } };

  // No authenticator yet: a Manager must enrol one before anything else (D-126).
  const enrolling = await beginEnrolment(services, withCookies(request, outcome.cookies), { password });
  if (enrolling.kind !== "enrolling") return { problem: enrolling.message, values: { email } };
  return { problem: null, enrolment: enrolling.enrolment };
}

export async function secondFactorAction(_previous: FormState, form: FormData): Promise<FormState> {
  const next = safeNext(text(form, "next"));
  const outcome = await verifySecondFactor(peopleServices(), await currentRequest(), { code: text(form, "code") });
  if (outcome.kind === "signed-in") redirect(next ?? "/");
  if (outcome.kind === "start-again") redirect(withNext("/sign-in", next));
  return { problem: outcome.message };
}

export async function beginEnrolmentAction(_previous: FormState, form: FormData): Promise<FormState> {
  const outcome = await beginEnrolment(peopleServices(), await currentRequest(), { password: text(form, "password") });
  if (outcome.kind !== "enrolling") return { problem: outcome.message };
  return { problem: null, enrolment: outcome.enrolment };
}

export async function completeEnrolmentAction(previous: FormState, form: FormData): Promise<FormState> {
  const next = safeNext(text(form, "next"));
  const outcome = await completeEnrolment(peopleServices(), await currentRequest(), { code: text(form, "code") });
  if (outcome.kind === "enrolled") redirect(next ?? "/");
  return { problem: outcome.message, enrolment: previous.enrolment };
}

export async function acceptNewLoginAction(token: string, _previous: FormState, form: FormData): Promise<FormState> {
  const values = { name: text(form, "name"), camLicenceNumber: text(form, "camLicenceNumber") };
  const outcome = await acceptAsNewLogin(peopleServices(), await currentRequest(), {
    token,
    ...values,
    password: text(form, "password"),
  });
  if (outcome.kind !== "enrolling") return { problem: outcome.message, values };
  return { problem: null, enrolment: outcome.enrolment };
}

export async function acceptExistingLoginAction(token: string): Promise<FormState> {
  const services = peopleServices();
  const request = await currentRequest();
  const person = await signedInPerson(services, request.headers);
  if (!person?.twoFactorEnabled) redirect(withNext("/sign-in", `/invitation/${token}`));
  const outcome = await acceptAsExistingLogin(services, request, person, { token });
  if (outcome.kind === "accepted") redirect(`/associations/${outcome.associationId}`);
  return { problem: outcome.message };
}

export async function forgotPasswordAction(_previous: FormState, form: FormData): Promise<FormState> {
  const email = text(form, "email");
  const outcome = await requestPasswordReset(peopleServices(), await currentRequest(), { email });
  if (outcome.kind === "requested") return { problem: null, done: true };
  return { problem: outcome.message, values: { email } };
}

export async function resetPasswordAction(token: string, _previous: FormState, form: FormData): Promise<FormState> {
  const outcome = await resetPassword(peopleServices(), await currentRequest(), {
    token,
    newPassword: text(form, "password"),
  });
  if (outcome.kind === "reset") redirect("/sign-in?reset=1");
  return { problem: outcome.message };
}

export async function signOutAction(): Promise<void> {
  const request = await currentRequest();
  await signOut(peopleServices(), request.headers);
  redirect("/sign-in");
}
