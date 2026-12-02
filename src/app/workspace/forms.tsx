"use client";

import Link from "next/link";
import { useActionState } from "react";

import { CodeField, Field, FormProblem, SubmitButton } from "@/components/form";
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
  const [state, action] = useActionState(completeEnrolmentAction, { problem: null, enrolment });
  const current = state.enrolment ?? enrolment;
  return (
    <section aria-labelledby="enrol-heading">
      <h2 id="enrol-heading" className="text-2xl font-semibold">
        Set up your authenticator app
      </h2>
      <p className="mt-2 max-w-prose">
        Managers sign in with a password and a code from an authenticator app or password manager. Add Mercurius HOA
        to yours with the QR code, the setup link or the key, then enter the code it shows.
      </p>

      <ol className="mt-6 list-decimal space-y-6 pl-6">
        <li>
          <p className="font-semibold">Add Mercurius HOA to your app</p>
          <figure className="mt-3">
            <div
              role="img"
              aria-label="QR code for setting up Mercurius HOA in an authenticator app"
              className="w-48 border border-border bg-white"
              dangerouslySetInnerHTML={{ __html: current.qrSvg }}
            />
          </figure>
          <p className="mt-3">
            On this device? <a href={current.totpUri}>Open the setup link in your authenticator app</a>.
          </p>
          <p className="mt-3">Or type this key into the app:</p>
          <p className="mt-1">
            <code data-testid="setup-key" className="break-all rounded bg-white px-2 py-1 font-mono text-lg">
              {current.setupKey}
            </code>
          </p>
        </li>
        <li>
          <p className="font-semibold">Keep your backup codes</p>
          <p className="mt-1 max-w-prose">
            Each works once if you lose your authenticator. Store them in your password manager or somewhere safe. They
            won&apos;t be shown again.
          </p>
          <ul aria-label="Backup codes" className="mt-3 grid max-w-md grid-cols-2 gap-2 font-mono text-lg">
            {current.backupCodes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
        </li>
        <li>
          <p className="font-semibold">Enter the code your app shows</p>
          <form action={action} noValidate className="mt-3">
            <FormProblem message={state.problem} />
            <NextField next={next} />
            <CodeField hint="The 6-digit code for Mercurius HOA. You can paste it." />
            <SubmitButton>Finish setting up</SubmitButton>
          </form>
        </li>
      </ol>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Accepting an invitation
// ---------------------------------------------------------------------------

export function AcceptNewLoginForm({ token, email, accepted }: { token: string; email: string; accepted: boolean }) {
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
        hint="Recorded with your Manager role. It is never shown to parcel owners."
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
