"use client";

import { useActionState } from "react";

import { CheckboxField, CodeField, Field, FormProblem, SubmitButton } from "@/components/form";
import {
  acceptAsExistingOwnerAction,
  acceptAsNewOwnerAction,
  acknowledgeBannerAction,
  changeOwnPasswordAction,
  confirmEmailChangeAction,
  requestEmailChangeAction,
  ownerSecondFactorAction,
  ownerSignInAction,
  ownerSignOutAction,
  revokeOwnConsentAction,
  type OwnerFormState,
} from "./owner-actions";

/** The Owner Area's forms, on the Association's own address (D-065). */

const EMPTY: OwnerFormState = { problem: null };
const MIN_PASSWORD_LENGTH = 12;
const SECONDARY = "rounded-md border-2 border-foreground/60 bg-white px-4 py-2 font-semibold";

function NextField({ next }: { next: string | null }) {
  return next ? <input type="hidden" name="next" value={next} /> : null;
}

export function OwnerSignInForm({ subdomain, next }: { subdomain: string; next: string | null }) {
  const [state, action] = useActionState(ownerSignInAction.bind(null, subdomain), EMPTY);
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
    </form>
  );
}

export function OwnerSecondFactorForm({ subdomain, next }: { subdomain: string; next: string | null }) {
  const [state, action] = useActionState(ownerSecondFactorAction.bind(null, subdomain), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <NextField next={next} />
      <CodeField hint="The 6-digit code from your authenticator app, or one of your backup codes. You can paste it." />
      <SubmitButton>Continue</SubmitButton>
    </form>
  );
}

/** The ownership statement: ticking it is the written request for access (D-057). */
function StatementField({ statement }: { statement: string }) {
  return (
    <CheckboxField
      label={statement}
      hint="This is your written request for Owner Area access. It is kept with the Association's records."
      name="statement"
      value={statement}
      required
    />
  );
}

export function AcceptNewOwnerForm({
  subdomain,
  token,
  email,
  statement,
}: {
  subdomain: string;
  token: string;
  email: string;
  statement: string;
}) {
  const [state, action] = useActionState(acceptAsNewOwnerAction.bind(null, subdomain, token), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <p className="mb-5">
        Your login will be <strong>{email}</strong>.
      </p>
      {/* For password managers: the login this password belongs to. */}
      <input type="hidden" name="username" autoComplete="username" value={email} />
      <StatementField statement={statement} />
      <Field
        label="Choose a password"
        hint={`At least ${MIN_PASSWORD_LENGTH} characters. A password manager can make one for you.`}
        name="password"
        type="password"
        autoComplete="new-password"
        required
      />
      <SubmitButton>Accept and set up my login</SubmitButton>
    </form>
  );
}

export function AcceptExistingOwnerForm({
  subdomain,
  token,
  statement,
}: {
  subdomain: string;
  token: string;
  statement: string;
}) {
  const [state, action] = useActionState(acceptAsExistingOwnerAction.bind(null, subdomain, token), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <StatementField statement={statement} />
      <SubmitButton>Accept</SubmitButton>
    </form>
  );
}

export function OwnerSignOutButton() {
  return (
    <form action={ownerSignOutAction}>
      <button type="submit" className={SECONDARY}>
        Sign out
      </button>
    </form>
  );
}

/** The one-time "don't share your login" banner's acknowledgement (D-062). */
export function AcknowledgeBannerForm({ subdomain }: { subdomain: string }) {
  const [state, action] = useActionState(acknowledgeBannerAction.bind(null, subdomain), EMPTY);
  return (
    <form action={action} className="mt-4">
      <FormProblem message={state.problem} />
      <button type="submit" className={SECONDARY}>
        I understand
      </button>
    </form>
  );
}

export function RevokeOwnConsentForm({ subdomain, ownerId }: { subdomain: string; ownerId: string }) {
  const [state, action] = useActionState(revokeOwnConsentAction.bind(null, subdomain, ownerId), EMPTY);
  return (
    <details className="mt-3" open={state.problem !== null || undefined}>
      <summary className="cursor-pointer underline underline-offset-4">Revoke my consent</summary>
      <form action={action} aria-label="Revoke my consent to notices by e-mail" className="mt-3">
        <FormProblem message={state.problem} />
        <p className="mb-4 max-w-prose">
          The Association will delete the e-mail address it holds for notices and stop sending you notices by e-mail.
          To give consent again, you&apos;d sign a new consent form.
        </p>
        <button type="submit" className={SECONDARY}>
          Revoke my consent to notices by e-mail
        </button>
      </form>
    </details>
  );
}

// ---------------------------------------------------------------------------
// Your login (D-062)
// ---------------------------------------------------------------------------

export function ChangeEmailForm({ subdomain, currentEmail }: { subdomain: string; currentEmail: string }) {
  const [state, action] = useActionState(requestEmailChangeAction.bind(null, subdomain), EMPTY);
  return (
    <form action={action} aria-label="Change your login e-mail" noValidate>
      <FormProblem message={state.problem} />
      <input type="hidden" name="username" autoComplete="username" value={currentEmail} />
      <Field
        label="New login e-mail"
        hint="We'll e-mail a link to this address. The change happens when you open it."
        name="newEmail"
        type="email"
        autoComplete="email"
        spellCheck={false}
        defaultValue={state.values?.newEmail}
        required
      />
      <Field label="Your current password" name="password" type="password" autoComplete="current-password" required />
      <SubmitButton>Send the confirmation link</SubmitButton>
    </form>
  );
}

export function ChangePasswordForm({ subdomain, currentEmail }: { subdomain: string; currentEmail: string }) {
  const [state, action] = useActionState(changeOwnPasswordAction.bind(null, subdomain), EMPTY);
  return (
    <form action={action} aria-label="Change your password" noValidate>
      <FormProblem message={state.problem} />
      <input type="hidden" name="username" autoComplete="username" value={currentEmail} />
      <Field label="Current password" name="currentPassword" type="password" autoComplete="current-password" required />
      <Field
        label="New password"
        hint={`At least ${MIN_PASSWORD_LENGTH} characters. A password manager can make one for you.`}
        name="newPassword"
        type="password"
        autoComplete="new-password"
        required
      />
      <SubmitButton>Change my password</SubmitButton>
    </form>
  );
}

export function ConfirmEmailChangeForm({ subdomain, token }: { subdomain: string; token: string }) {
  const [state, action] = useActionState(confirmEmailChangeAction.bind(null, subdomain, token), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <SubmitButton>Confirm my new login e-mail</SubmitButton>
    </form>
  );
}
