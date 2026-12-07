"use client";

import { useActionState } from "react";

import { EnrolStep } from "@/components/enrol-step";
import { CodeField, Field, FormProblem, SavedStatus, SelectField, SubmitButton } from "@/components/form";
import type { Enrolment } from "@/server/people/sign-in";
import {
  beginEnrolmentAction,
  completeEnrolmentAction,
  createAssociationAction,
  resetSecondFactorAction,
  secondFactorAction,
  signInAction,
  type FormState,
} from "./actions";

const EMPTY: FormState = { problem: null };
const WHO = "Mercurius Staff";
const APP_NAME = "Mercurius HOA Staff";

function NextField({ next }: { next: string | null }) {
  return next ? <input type="hidden" name="next" value={next} /> : null;
}

function StaffEnrolStep({ enrolment, next }: { enrolment: Enrolment; next: string | null }) {
  return <EnrolStep enrolment={enrolment} next={next} action={completeEnrolmentAction} who={WHO} appName={APP_NAME} />;
}

// ---------------------------------------------------------------------------
// Signing in
// ---------------------------------------------------------------------------

export function StaffSignInForm({ next }: { next: string | null }) {
  const [state, action] = useActionState(signInAction, EMPTY);
  if (state.enrolment) return <StaffEnrolStep enrolment={state.enrolment} next={next} />;
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <NextField next={next} />
      <Field
        label="Mercurius e-mail address"
        name="email"
        type="email"
        autoComplete="username"
        spellCheck={false}
        defaultValue={state.values?.email}
        required
      />
      <Field label="Password" name="password" type="password" autoComplete="current-password" required />
      <SubmitButton>Sign in</SubmitButton>
    </form>
  );
}

export function StaffSecondFactorForm({ next }: { next: string | null }) {
  const [state, action] = useActionState(secondFactorAction, EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <NextField next={next} />
      <CodeField hint="The 6-digit code from your authenticator app, or one of your backup codes. You can paste it." />
      <SubmitButton>Continue</SubmitButton>
    </form>
  );
}

export function StaffEnrolPasswordForm() {
  const [state, action] = useActionState(beginEnrolmentAction, EMPTY);
  if (state.enrolment) return <StaffEnrolStep enrolment={state.enrolment} next={null} />;
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label="Password"
        hint="Enter your password again to set up your authenticator app."
        name="password"
        type="password"
        autoComplete="current-password"
        required
      />
      <SubmitButton>Continue</SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Setting up an Association
// ---------------------------------------------------------------------------

function FieldProblem({ id, message }: { id: string; message: string | undefined }) {
  if (!message) return null;
  return (
    <p id={id} className="-mt-3 mb-5 font-semibold text-problem">
      {message}
    </p>
  );
}

export function CreateAssociationForm({ counties }: { counties: readonly string[] }) {
  const [state, action] = useActionState(createAssociationAction, EMPTY);
  const problems = state.fieldProblems ?? {};
  const invalid = (name: string) =>
    problems[name] ? { "aria-invalid": true as const, "aria-errormessage": `${name}-problem` } : {};
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label="Legal name"
        hint="As on the articles of incorporation. The Manager adds the rest of the record."
        name="legalName"
        autoComplete="off"
        defaultValue={state.values?.legalName}
        required
        {...invalid("legalName")}
      />
      <FieldProblem id="legalName-problem" message={problems.legalName} />
      <SelectField
        label="County"
        name="county"
        defaultValue={state.values?.county ?? ""}
        required
        options={[{ value: "", label: "Choose a county" }, ...counties.map((county) => ({ value: county, label: county }))]}
        {...invalid("county")}
      />
      <FieldProblem id="county-problem" message={problems.county} />
      <Field
        label="Mercurius subdomain"
        hint="The Public Site's address: the subdomain followed by the Mercurius HOA domain. Lower-case letters, digits and hyphens."
        name="subdomain"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        defaultValue={state.values?.subdomain}
        required
        {...invalid("subdomain")}
      />
      <FieldProblem id="subdomain-problem" message={problems.subdomain} />
      <Field
        label="First Manager's e-mail address"
        hint="They are e-mailed an invitation that lasts 7 days. A Mercurius address can't manage a real Association."
        name="managerEmail"
        type="email"
        autoComplete="off"
        spellCheck={false}
        defaultValue={state.values?.managerEmail}
        required
        {...invalid("managerEmail")}
      />
      <FieldProblem id="managerEmail-problem" message={problems.managerEmail} />
      <SubmitButton>Set up the Association and invite the Manager</SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Resetting another staff member's second factor
// ---------------------------------------------------------------------------

export function ResetSecondFactorForm({ memberId, name }: { memberId: string; name: string }) {
  const [state, action] = useActionState(resetSecondFactorAction.bind(null, memberId), EMPTY);
  if (state.done) return <SavedStatus message={state.done} />;
  return (
    <form action={action}>
      <FormProblem message={state.problem} />
      <SubmitButton className="px-4 py-2 text-base">Reset {name}&apos;s second factor</SubmitButton>
    </form>
  );
}
