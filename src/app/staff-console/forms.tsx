"use client";

import Link from "next/link";
import { useActionState } from "react";

import { EnrolStep } from "@/components/enrol-step";
import { withUploadedFile } from "@/components/upload-file";
import {
  CheckboxField,
  CodeField,
  Field,
  FormProblem,
  PendingStatus,
  SavedStatus,
  SelectField,
  SubmitButton,
  TextAreaField,
} from "@/components/form";
import { GOVERNING_CHAPTERS, governingChapterName, type GoverningChapter } from "@/server/associations/governing-chapter";
import { MIN_PASSWORD_LENGTH } from "@/server/logins/passwords";
import type { Enrolment } from "@/server/people/sign-in";
import {
  acceptStaffInvitationAction,
  beginEnrolmentAction,
  beginInstructionUploadAction,
  changeFirmAction,
  changeChapterAction,
  changeSubdomainAction,
  checkDomainAction,
  completeEnrolmentAction,
  connectDomainAction,
  createAssociationAction,
  forgotPasswordAction,
  inviteStaffAction,
  recordDepartureAction,
  releaseDomainAction,
  removeStaffAction,
  resetDemoAction,
  resetManagerFactorAction,
  resetPasswordAction,
  resendInvitationAction,
  resendStaffInvitationAction,
  resetSecondFactorAction,
  secondFactorAction,
  setUpDemoAction,
  signInAction,
  withdrawStaffInvitationAction,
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
      <p className="mt-6">
        <Link href="/forgot-password">Forgot your password?</Link>
      </p>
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
// A forgotten password (D-246)
// ---------------------------------------------------------------------------

export function StaffForgotPasswordForm() {
  const [state, action] = useActionState(forgotPasswordAction, EMPTY);
  if (state.done) {
    return (
      <p role="status" className="max-w-prose">
        If that address has a staff login, we&apos;ve sent a link to choose a new password. The link works for an
        hour.
      </p>
    );
  }
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label="Mercurius e-mail address"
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

export function StaffResetPasswordForm({ token }: { token: string }) {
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

// ---------------------------------------------------------------------------
// Setting up an Association
// ---------------------------------------------------------------------------

export function CreateAssociationForm({ counties }: { counties: readonly string[] }) {
  const [state, action] = useActionState(createAssociationAction, EMPTY);
  const problems = state.fieldProblems ?? {};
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
        problem={problems.legalName}
      />
      <SelectField
        label="County"
        name="county"
        defaultValue={state.values?.county ?? ""}
        required
        options={[{ value: "", label: "Choose a county" }, ...counties.map((county) => ({ value: county, label: county }))]}
        problem={problems.county}
      />
      <SelectField
        label="Governing chapter"
        hint="Chapter 718 for a condominium association. Every chapter rule follows it, and after launch only Mercurius Staff change it."
        name="governingChapter"
        defaultValue={state.values?.governingChapter ?? ""}
        required
        options={[
          { value: "", label: "Choose a chapter" },
          ...GOVERNING_CHAPTERS.map((chapter) => ({ value: chapter, label: governingChapterName(chapter) })),
        ]}
        problem={problems.governingChapter}
      />
      <Field
        label="Mercurius subdomain"
        hint="The Public Site's address: the subdomain followed by the Mercurius HOA domain. Lower-case letters, digits and hyphens."
        name="subdomain"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        defaultValue={state.values?.subdomain}
        required
        problem={problems.subdomain}
      />
      <Field
        label="First Manager's e-mail address"
        hint="They are e-mailed an invitation that lasts 7 days. A Mercurius address can't manage a real Association."
        name="managerEmail"
        type="email"
        autoComplete="off"
        spellCheck={false}
        defaultValue={state.values?.managerEmail}
        required
        problem={problems.managerEmail}
      />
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

// ---------------------------------------------------------------------------
// Inviting and removing staff (D-247)
// ---------------------------------------------------------------------------

export function InviteStaffForm() {
  const [state, action] = useActionState(inviteStaffAction, EMPTY);
  const problems = state.fieldProblems ?? {};
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label="Name"
        name="name"
        autoComplete="off"
        defaultValue={state.values?.name}
        required
        problem={problems.name}
      />
      <Field
        label="Mercurius e-mail address"
        hint="They're e-mailed a link to set a password, which works once and lasts 7 days."
        name="email"
        type="email"
        autoComplete="off"
        defaultValue={state.values?.email}
        required
        problem={problems.email}
      />
      <SubmitButton>Send the invitation</SubmitButton>
    </form>
  );
}

export function ResendStaffInvitationForm({ invitationId, email }: { invitationId: string; email: string }) {
  const [state, action] = useActionState(resendStaffInvitationAction.bind(null, invitationId), EMPTY);
  return (
    <form action={action}>
      <FormProblem message={state.problem} />
      <SubmitButton className="px-4 py-2 text-base">
        Send a new link<span className="sr-only"> to {email}</span>
      </SubmitButton>
    </form>
  );
}

export function WithdrawStaffInvitationForm({ invitationId, email }: { invitationId: string; email: string }) {
  const [state, action] = useActionState(withdrawStaffInvitationAction.bind(null, invitationId), EMPTY);
  return (
    <form action={action}>
      <FormProblem message={state.problem} />
      <SubmitButton className="px-4 py-2 text-base">
        Withdraw<span className="sr-only"> the invitation to {email}</span>
      </SubmitButton>
    </form>
  );
}

export function RemoveStaffForm({ memberId, name }: { memberId: string; name: string }) {
  const [state, action] = useActionState(removeStaffAction.bind(null, memberId), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <CheckboxField
        label={`Remove ${name} from the Staff Console`}
        hint="Their sign-in stops and they are signed out at once. Their name stays on everything they did. To bring them back, invite them again at the same address."
        name="confirm"
        value="yes"
      />
      <SubmitButton className="px-4 py-2 text-base">Remove {name}</SubmitButton>
    </form>
  );
}

/** Where a staff invitation's link opens: the invitee sets a password. */
export function AcceptStaffInvitationForm({ token }: { token: string }) {
  const [state, action] = useActionState(acceptStaffInvitationAction.bind(null, token), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label="Password"
        hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
        name="password"
        type="password"
        autoComplete="new-password"
        required
      />
      <SubmitButton>Set my password</SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------------------
// An Association's addresses and its leaving
// ---------------------------------------------------------------------------

export function ChangeSubdomainForm({ associationId, hoaDomain }: { associationId: string; hoaDomain: string }) {
  const [state, action] = useActionState(changeSubdomainAction.bind(null, associationId), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label="New subdomain"
        hint={`The part before .${hoaDomain}. The old address keeps redirecting to the new one, and no other Association can take it.`}
        name="subdomain"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        defaultValue={state.values?.subdomain}
        required
        problem={state.fieldProblems?.subdomain}
      />
      <SubmitButton>Change the subdomain</SubmitButton>
    </form>
  );
}

/**
 * Corrects the governing chapter to the other one, with a reason (D-258, D-260).
 * There are two chapters, so the correction is always to the one not set now.
 */
export function ChangeChapterForm({ associationId, current }: { associationId: string; current: GoverningChapter }) {
  const [state, action] = useActionState(changeChapterAction.bind(null, associationId), EMPTY);
  const to: GoverningChapter = current === "718" ? "720" : "718";
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <input type="hidden" name="governingChapter" value={to} />
      <TextAreaField
        label="Reason"
        hint="Why the chapter is wrong, such as what the declaration shows. It is logged as Mercurius activity, which the Managers see."
        name="reason"
        maxLength={500}
        defaultValue={state.values?.reason}
        required
        problem={state.fieldProblems?.reason ?? state.fieldProblems?.governingChapter}
      />
      <SubmitButton>Correct it to {governingChapterName(to)}</SubmitButton>
    </form>
  );
}

export function ConnectDomainForm({ associationId }: { associationId: string }) {
  const [state, action] = useActionState(connectDomainAction.bind(null, associationId), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label="The Association's own domain"
        hint="Such as heronreach.org or www.heronreach.org; the other form is connected too, redirecting to it. You'll be shown the DNS records the Association's DNS provider must hold."
        name="domain"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        defaultValue={state.values?.domain}
        required
        problem={state.fieldProblems?.domain}
      />
      <SubmitButton>Connect the domain</SubmitButton>
    </form>
  );
}

export function CheckDomainForm({ associationId }: { associationId: string }) {
  const [state, action] = useActionState(checkDomainAction.bind(null, associationId), EMPTY);
  return (
    <form action={action}>
      <FormProblem message={state.problem} />
      <SubmitButton>Check the DNS records</SubmitButton>
    </form>
  );
}

export function ReleaseDomainForm({
  associationId,
  domain,
  otherForm,
}: {
  associationId: string;
  domain: string;
  /** The other form hosting redirects to the domain, released with it (D-240). */
  otherForm: string | null;
}) {
  const [state, action] = useActionState(releaseDomainAction.bind(null, associationId), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <CheckboxField
        label={
          otherForm
            ? `Stop serving the Public Site and Owner Area at ${domain} and ${otherForm}`
            : `Stop serving the Public Site and Owner Area at ${domain}`
        }
        hint="The Mercurius address serves them again. The Association should point its DNS somewhere else."
        name="confirm"
        value="yes"
      />
      <SubmitButton>Release the domain</SubmitButton>
    </form>
  );
}

export function RecordDepartureForm({ associationId }: { associationId: string }) {
  const [state, action] = useActionState(recordDepartureAction.bind(null, associationId), EMPTY);
  const problems = state.fieldProblems ?? {};
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label="Authorising director"
        hint="The director whose written instruction this is."
        name="authorisingDirector"
        autoComplete="off"
        defaultValue={state.values?.authorisingDirector}
        required
        problem={problems.authorisingDirector}
      />
      <Field
        label="Written instruction"
        hint="What it was and how it reached Mercurius, such as: Letter of 1 December 2026, e-mailed to support."
        name="writtenInstruction"
        autoComplete="off"
        defaultValue={state.values?.writtenInstruction}
        required
        problem={problems.writtenInstruction}
      />
      <CheckboxField
        label="Take the Public Site and Owner Area offline, release its own domain and make its records read-only"
        hint="Nothing is deleted. Its Managers can still read and export the records. This can't be undone."
        name="confirm"
        value="yes"
      />
      <SubmitButton>Record that the Association has left</SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Demos (D-150, D-157)
// ---------------------------------------------------------------------------

/** The seed takes a while: say so while it runs. */
const SEEDING = "Building the demo from the Heron Reach seed. This takes a minute or two: keep this page open.";

export function SetUpDemoForm() {
  const [state, action] = useActionState(setUpDemoAction, EMPTY);
  const problems = state.fieldProblems ?? {};
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label="Mercurius subdomain"
        hint="The demo's own address, such as the prospect's name followed by -demo. Lower-case letters, digits and hyphens."
        name="subdomain"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        defaultValue={state.values?.subdomain}
        required
        problem={problems.subdomain}
      />
      <Field
        label="Presenter's e-mail address"
        hint="They are e-mailed a Manager invitation that lasts 7 days. A Mercurius address may manage a demo."
        name="managerEmail"
        type="email"
        autoComplete="off"
        spellCheck={false}
        defaultValue={state.values?.managerEmail}
        required
        problem={problems.managerEmail}
      />
      <SubmitButton>Set up the demo and invite the presenter</SubmitButton>
      <PendingStatus>{SEEDING}</PendingStatus>
    </form>
  );
}

export function ResetDemoForm({ associationId, address }: { associationId: string; address: string }) {
  const [state, action] = useActionState(resetDemoAction.bind(null, associationId), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <CheckboxField
        label="Replace this demo with a fresh copy of the seed"
        hint={`Everything done in it since it was seeded is left behind in the archived copy. The fresh copy serves ${address}, and its Managers sign in to it as before.`}
        name="confirm"
        value="yes"
      />
      <SubmitButton>Reset the demo</SubmitButton>
      <PendingStatus>{SEEDING}</PendingStatus>
    </form>
  );
}

// ---------------------------------------------------------------------------
// An Association's Managers
// ---------------------------------------------------------------------------

/** Resets a Manager's lost second factor once the Management Firm has confirmed it by phone (D-126). */
export function ResetManagerFactorForm({
  associationId,
  personId,
  name,
}: {
  associationId: string;
  personId: string;
  name: string;
}) {
  const [state, action] = useActionState(resetManagerFactorAction.bind(null, associationId, personId), EMPTY);
  if (state.done) return <SavedStatus message={state.done} />;
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label={`Phone check for ${name}`}
        hint="Whom you phoned at the Management Firm, on which number, and what they confirmed. It is logged with the reset."
        name="phoneCheck"
        autoComplete="off"
        defaultValue={state.values?.phoneCheck}
        required
        problem={state.fieldProblems?.phoneCheck}
      />
      <SubmitButton className="px-4 py-2 text-base">Reset {name}&apos;s second factor</SubmitButton>
    </form>
  );
}

/** Sends a new link for a Manager invitation; the old link stops working (D-238). */
export function ResendInvitationForm({ associationId, invitationId }: { associationId: string; invitationId: string }) {
  const [state, action] = useActionState(resendInvitationAction.bind(null, associationId, invitationId), EMPTY);
  return (
    <form action={action}>
      <FormProblem message={state.problem} />
      <SubmitButton className="px-4 py-2 text-base">Send a new link</SubmitButton>
    </form>
  );
}

/**
 * Records a change of Management Firm on a director's written instruction
 * (D-067): the instruction is uploaded, the current Managers are removed and the
 * incoming Manager is invited.
 */
export function ChangeFirmForm({ associationId }: { associationId: string }) {
  const [state, action] = useActionState(
    (previous: FormState, form: FormData) =>
      withUploadedFile(
        form,
        {
          fileField: "instruction",
          uploadField: "instructionUploadId",
          what: "The written instruction",
          begin: () => beginInstructionUploadAction(associationId),
        },
        (sent) => changeFirmAction(associationId, previous, sent),
      ),
    EMPTY,
  );
  const problems = state.fieldProblems ?? {};
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label="Authorising director"
        hint="The director whose written instruction this is."
        name="authorisingDirector"
        autoComplete="off"
        defaultValue={state.values?.authorisingDirector}
        required
        problem={problems.authorisingDirector}
      />
      <Field
        label="Written instruction"
        hint="The director's letter or e-mail, as a file of at most 50 MB. It is kept with the Association's records, and its Managers can open it."
        name="instruction"
        type="file"
        required
        problem={problems.instructionUploadId}
      />
      <Field
        label="Incoming Management Firm"
        hint="It replaces the firm's name and business contact on the Association record and homepage."
        name="firmName"
        autoComplete="off"
        defaultValue={state.values?.firmName}
        required
        problem={problems.firmName}
      />
      <Field
        label="Firm's business address (optional)"
        name="firmAddress"
        autoComplete="off"
        defaultValue={state.values?.firmAddress}
      />
      <Field
        label="Firm's business telephone (optional)"
        name="firmPhone"
        type="tel"
        autoComplete="off"
        defaultValue={state.values?.firmPhone}
      />
      <Field
        label="Firm's business e-mail address (optional)"
        name="firmEmail"
        type="email"
        autoComplete="off"
        spellCheck={false}
        defaultValue={state.values?.firmEmail}
        problem={problems.firmEmail}
      />
      <Field
        label="Incoming Manager's e-mail address"
        hint="They are e-mailed an invitation that lasts 7 days."
        name="managerEmail"
        type="email"
        autoComplete="off"
        spellCheck={false}
        defaultValue={state.values?.managerEmail}
        required
        problem={problems.managerEmail}
      />
      <CheckboxField
        label="Remove every current Manager and withdraw their unaccepted invitations"
        hint="They lose access at once. Their names stay on what they did."
        name="confirm"
        value="yes"
      />
      <SubmitButton>Record the change of Management Firm</SubmitButton>
    </form>
  );
}
