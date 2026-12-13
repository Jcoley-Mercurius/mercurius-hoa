"use client";

import Link from "next/link";
import { useActionState } from "react";

import { EnrolStep as SharedEnrolStep } from "@/components/enrol-step";
import { CodeField, Field, FormProblem, SubmitButton } from "@/components/form";
import type { Words } from "@/lib/words";
import type { Enrolment } from "@/server/people/sign-in";
import {
  acceptExistingLoginAction,
  acceptNewLoginAction,
  beginEnrolmentAction,
  completeEnrolmentAction,
  forgotPasswordAction,
  resetPasswordAction,
  secondFactorAction,
  signInAction,
  type FormState,
} from "./actions";

const EMPTY: FormState = { problem: null };
const MIN_PASSWORD_LENGTH = 12;

function NextField({ next }: { next: string | null }) {
  return next ? <input type="hidden" name="next" value={next} /> : null;
}

// ---------------------------------------------------------------------------
// Sign in
// ---------------------------------------------------------------------------

export function SignInForm({ next }: { next: string | null }) {
  const [state, action] = useActionState(signInAction, EMPTY);
  if (state.enrolment) return <EnrolStep enrolment={state.enrolment} next={next} />;
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <NextField next={next} />
      <Field
        label="E-mail address"
        name="email"
        type="email"
        autoComplete="username"
        spellCheck={false}
        defaultValue={state.values?.email}
        required
      />
      <Field label="Password" name="password" type="password" autoComplete="current-password" required />
      <SubmitButton>Sign in</SubmitButton>
      <p className="mt-6">
        <Link href="/forgot-password">Forgotten your password?</Link>
      </p>
    </form>
  );
}

export function SecondFactorForm({ next }: { next: string | null }) {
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

// ---------------------------------------------------------------------------
// Enrolling an authenticator
// ---------------------------------------------------------------------------

export function EnrolPasswordForm() {
  const [state, action] = useActionState(beginEnrolmentAction, EMPTY);
  if (state.enrolment) return <EnrolStep enrolment={state.enrolment} next={null} />;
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

export function EnrolStep({ enrolment, next }: { enrolment: Enrolment; next: string | null }) {
  return <SharedEnrolStep enrolment={enrolment} next={next} action={completeEnrolmentAction} />;
}

// ---------------------------------------------------------------------------
// Accepting an invitation
// ---------------------------------------------------------------------------

export function AcceptNewLoginForm({
  token,
  email,
  accepted,
  words,
}: {
  token: string;
  email: string;
  accepted: boolean;
  words: Words;
}) {
  const [state, action] = useActionState(acceptNewLoginAction.bind(null, token), EMPTY);
  if (state.enrolment) return <EnrolStep enrolment={state.enrolment} next={null} />;
  if (accepted) {
    return (
      <p className="max-w-prose">
        Your login is ready. <Link href="/two-factor/set-up">Set up your authenticator app</Link> to finish.
      </p>
    );
  }
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <p className="mb-5">
        Your login will be <strong>{email}</strong>.
      </p>
      {/* For password managers: the login this password belongs to. */}
      <input type="hidden" name="username" autoComplete="username" value={email} />
      <Field label="Your name" name="name" autoComplete="name" defaultValue={state.values?.name} required />
      <Field
        label="CAM licence number"
        hint={`Recorded with your Manager role. It is never shown to ${words.parcelOwners.toLowerCase()}.`}
        name="camLicenceNumber"
        autoComplete="off"
        defaultValue={state.values?.camLicenceNumber}
        required
      />
      <Field
        label="Choose a password"
        hint={`At least ${MIN_PASSWORD_LENGTH} characters. A password manager can make one for you.`}
        name="password"
        type="password"
        autoComplete="new-password"
        required
      />
      <SubmitButton>Accept and continue</SubmitButton>
    </form>
  );
}

export function AcceptExistingLoginForm({ token, associationName }: { token: string; associationName: string }) {
  const [state, action] = useActionState(acceptExistingLoginAction.bind(null, token), EMPTY);
  return (
    <form action={action}>
      <FormProblem message={state.problem} />
      <SubmitButton>Become a Manager of {associationName}</SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Password reset
// ---------------------------------------------------------------------------

export function ForgotPasswordForm() {
  const [state, action] = useActionState(forgotPasswordAction, EMPTY);
  if (state.done) {
    return (
      <p role="status" className="max-w-prose">
        If that address has a Mercurius HOA login, we&apos;ve e-mailed it a link to choose a new password. The link
        works for an hour.
      </p>
    );
  }
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label="E-mail address"
        name="email"
        type="email"
        autoComplete="username"
        spellCheck={false}
        defaultValue={state.values?.email}
        required
      />
      <SubmitButton>E-mail me a link</SubmitButton>
    </form>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, action] = useActionState(resetPasswordAction.bind(null, token), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label="New password"
        hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
        name="password"
        type="password"
        autoComplete="new-password"
        required
      />
      <SubmitButton>Set new password</SubmitButton>
    </form>
  );
}
