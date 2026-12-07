"use client";

import { useActionState } from "react";

import { CodeField, FormProblem, SubmitButton } from "@/components/form";
import type { Enrolment } from "@/server/people/sign-in";

/** What an enrolment form's action returns: a problem, and the enrolment to keep showing. */
export interface EnrolState {
  problem: string | null;
  enrolment?: Enrolment;
}

/**
 * Setting up an authenticator app (D-126, D-164), for any login that needs one:
 * a Manager in the Workspace, or Mercurius Staff in the Staff Console. Shows the
 * QR code, setup link, key and backup codes, then takes the first code.
 */
export function EnrolStep({
  enrolment,
  next,
  action: complete,
  who = "Managers",
  appName = "Mercurius HOA",
}: {
  enrolment: Enrolment;
  next: string | null;
  action: (previous: EnrolState, form: FormData) => Promise<EnrolState>;
  /** Who must sign in with a code, as the explanation names them. */
  who?: string;
  /** The name the authenticator app lists the login under. */
  appName?: string;
}) {
  const [state, action] = useActionState(complete, { problem: null, enrolment });
  const current = state.enrolment ?? enrolment;
  return (
    <section aria-labelledby="enrol-heading">
      <h2 id="enrol-heading" className="text-2xl font-semibold">
        Set up your authenticator app
      </h2>
      <p className="mt-2 max-w-prose">
        {who} sign in with a password and a code from an authenticator app or password manager. Add {appName} to
        yours with the QR code, the setup link or the key, then enter the code it shows.
      </p>

      <ol className="mt-6 list-decimal space-y-6 pl-6">
        <li>
          <p className="font-semibold">Add {appName} to your app</p>
          <figure className="mt-3">
            <div
              role="img"
              aria-label={`QR code for setting up ${appName} in an authenticator app`}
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
            {next ? <input type="hidden" name="next" value={next} /> : null}
            <CodeField hint={`The 6-digit code for ${appName}. You can paste it.`} />
            <SubmitButton>Finish setting up</SubmitButton>
          </form>
        </li>
      </ol>
    </section>
  );
}
