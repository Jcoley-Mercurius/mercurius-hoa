"use client";

import { useActionState } from "react";

import {
  CheckboxField,
  Field,
  FormProblem,
  SavedStatus,
  SelectField,
  SubmitButton,
  TextAreaField,
} from "@/components/form";
import type { Words } from "@/lib/words";
import { EMPTY, typed, useRoundedAction } from "../rounded-action";
import {
  addOwnerAction,
  addParcelAction,
  addRepresentativeAction,
  applyUploadAction,
  editOwnerAction,
  inviteOwnerAction,
  editParcelAction,
  previewUploadAction,
  recordConsentAction,
  removeOwnerAction,
  removeParcelAction,
  removeRepresentativeAction,
  revokeConsentAction,
  ownerLoginAction,
  previewBulkInviteAction,
  sendBulkInviteAction,
  type BulkInviteState,
  type UploadPreview as Preview,
  type UploadState,
} from "./actions";

/**
 * The Roster forms (D-056, D-059, D-061). Every change takes an optional reason,
 * recorded with it. A removal that would leave someone with no access at all
 * names them and asks the Manager to confirm.
 */

const SECONDARY = "rounded-md border-2 border-foreground/60 bg-white px-3 py-1 font-semibold";

function ReasonField({ value }: { value: string }) {
  return (
    <TextAreaField
      label="Reason (optional)"
      hint="Recorded with the change, such as “Sale recorded 10 November”."
      name="reason"
      rows={2}
      defaultValue={value}
    />
  );
}

/** The confirmation a removal needs when it ends someone's access (D-060). */
function LossOfAccess({ names, words }: { names: string[]; words: Words }) {
  if (names.length === 0) return null;
  return (
    <CheckboxField
      name="confirmLossOfAccess"
      label="I confirm this ends their Owner Area access"
      hint={`${names.join(", ")} would hold no ${words.parcel} on the Roster, so would lose Owner Area access at once.`}
    />
  );
}

// ---------------------------------------------------------------------------
// Upload, preview and apply
// ---------------------------------------------------------------------------

export function UploadRosterForm({ associationId, words }: { associationId: string; words: Words }) {
  const [state, action] = useActionState<UploadState, FormData>(previewUploadAction.bind(null, associationId), {
    problem: null,
  });
  return (
    <>
      <form action={action} aria-label="Upload a Roster CSV" noValidate>
        <FormProblem message={state.problem} />
        <Field
          label="Roster CSV"
          hint="The file is checked and compared with the Roster first. Nothing is saved until you apply it."
          name="file"
          type="file"
          accept=".csv,text/csv"
          className="[&_input]:text-base"
          required
        />
        <SubmitButton>Check the file</SubmitButton>
      </form>
      {state.preview && <UploadPreview key={state.preview.csv} associationId={associationId} preview={state.preview} words={words} />}
    </>
  );
}

function UploadPreview({
  associationId,
  preview,
  words,
}: {
  associationId: string;
  preview: Preview;
  words: Words;
}) {
  const [state, action] = useActionState(applyUploadAction.bind(null, associationId), EMPTY);
  const { diff, problems } = preview;

  if (!diff) {
    return (
      <section aria-labelledby="preview-heading" className="mt-10 border-t border-border pt-8">
        <h2 id="preview-heading" className="text-2xl font-semibold">
          {problems.length} {problems.length === 1 ? "problem" : "problems"} in {preview.fileName}
        </h2>
        <p className="mt-2 max-w-prose">Nothing has been saved. Fix these in your spreadsheet, save it as CSV and upload it again.</p>
        <table className="mt-4 w-full border-collapse text-left">
          <caption className="sr-only">Problems, by spreadsheet row</caption>
          <thead>
            <tr className="border-b-2 border-foreground/60">
              <th scope="col" className="w-24 py-2 pr-4">Row</th>
              <th scope="col" className="py-2">Problem</th>
            </tr>
          </thead>
          <tbody>
            {problems.map((problem, i) => (
              <tr key={i} className="border-b border-border align-top">
                <td className="py-2 pr-4">{problem.row ?? "File"}</td>
                <td className="py-2">{problem.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    );
  }

  const { changes, removes, losing } = preview;
  const parcelsInFile = diff.addedParcels.length + diff.changedParcels.length + diff.unchangedParcels;

  return (
    <section aria-labelledby="preview-heading" className="mt-10 border-t border-border pt-8">
      <h2 id="preview-heading" className="text-2xl font-semibold">
        What {preview.fileName} would change
      </h2>
      <p className="mt-2 max-w-prose">
        {preview.rowCount} rows, {parcelsInFile} {words.parcels}: {diff.addedParcels.length} added, {diff.changedParcels.length}{" "}
        changed, {diff.removedParcels.length} removed and {diff.unchangedParcels} unchanged. Nothing has been saved yet.
      </p>

      {losing.length > 0 && (
        <div className="mt-6 rounded-md border-2 border-problem bg-problem-background p-4">
          <h3 className="font-semibold text-problem">These people would lose Owner Area access</h3>
          <p className="mt-1">They would hold no {words.parcel} on the Roster after this upload.</p>
          <ul className="mt-2 list-disc pl-6">
            {losing.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </div>
      )}

      {diff.addedParcels.length > 0 && (
        <PreviewList title={`${words.parcels} added (${diff.addedParcels.length})`}>
          {diff.addedParcels.map((p) => (
            <li key={p.parcelId}>
              {p.parcelId}, {p.propertyAddress}: {p.owners.join(" and ")}
            </li>
          ))}
        </PreviewList>
      )}
      {diff.changedParcels.length > 0 && (
        <PreviewList title={`${words.parcels} changed (${diff.changedParcels.length})`}>
          {diff.changedParcels.map((c) => (
            <li key={c.parcelId}>
              {c.parcelId}:{" "}
              {[
                c.propertyAddress && `property address from ${c.propertyAddress.from} to ${c.propertyAddress.to}`,
                c.ownersAdded.length > 0 && `adds ${c.ownersAdded.join(" and ")}`,
                c.ownersRemoved.length > 0 && `removes ${c.ownersRemoved.join(" and ")}`,
              ]
                .filter(Boolean)
                .join("; ")}
            </li>
          ))}
        </PreviewList>
      )}
      {diff.removedParcels.length > 0 && (
        <PreviewList title={`${words.parcels} removed (${diff.removedParcels.length})`}>
          {diff.removedParcels.map((p) => (
            <li key={p.parcelId}>
              {p.parcelId}, {p.propertyAddress}: {p.owners.join(" and ")}
            </li>
          ))}
        </PreviewList>
      )}
      {diff.changedOwners.length > 0 && (
        <PreviewList title={`Owners' details changed (${diff.changedOwners.length})`}>
          {diff.changedOwners.map((o) => (
            <li key={o.name}>
              {o.name}: {o.fields.join(", ")}
            </li>
          ))}
        </PreviewList>
      )}
      {diff.keptEmails.length > 0 && (
        <p className="mt-6 max-w-prose">
          The file leaves out the notice e-mail of {diff.keptEmails.length}{" "}
          {diff.keptEmails.length === 1 ? "owner" : "owners"} ({diff.keptEmails.join(", ")}). Their e-mail stays on the
          Roster: an upload never removes one, only a revocation of consent does.
        </p>
      )}

      {changes ? (
        <form action={action} aria-label="Apply this upload" className="mt-8" noValidate>
          <FormProblem message={state.problem} />
          <input type="hidden" name="csv" value={preview.csv} />
          {losing.map((name) => (
            <input key={name} type="hidden" name="losingAccess" value={name} />
          ))}
          {removes && (
            <CheckboxField
              name="confirmRemovals"
              label="I confirm the removals"
              hint={
                losing.length > 0
                  ? `${losing.join(", ")} will lose Owner Area access when this is applied.`
                  : `Every owner taken off a ${words.parcel} still holds another, so nobody loses access.`
              }
            />
          )}
          <ReasonField value="" />
          <SubmitButton>Apply to the Roster</SubmitButton>
        </form>
      ) : (
        <p className="mt-6 font-semibold">The file matches the Roster. There is nothing to apply.</p>
      )}
    </section>
  );
}

function PreviewList({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-6">
      <h3 className="text-xl font-semibold">{title}</h3>
      <ul className="mt-2 list-disc space-y-1 pl-6">{children}</ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Parcels
// ---------------------------------------------------------------------------

type OwnerOption = { id: string; name: string; holdsParcel: boolean };

/** Choose an owner already on the Roster, or name a new one. */
function OwnerChoiceFields({
  owners,
  values,
  words,
}: {
  owners: OwnerOption[];
  values: (name: string) => string;
  words: Words;
}) {
  return (
    <>
      <SelectField
        label="Owner"
        hint={`Someone already on the Roster, such as the owner of another ${words.parcel}, or a new owner.`}
        name="ownerId"
        defaultValue={values("ownerId") || "new"}
        options={[
          { value: "new", label: "A new owner (enter below)" },
          ...owners.map((o) => ({ value: o.id, label: o.holdsParcel ? o.name : `${o.name} (holds no ${words.parcel})` })),
        ]}
      />
      <fieldset className="mb-5 border-l-4 border-border pl-4">
        <legend className="font-semibold">A new owner</legend>
        <Field label="Owner's name" name="ownerName" autoComplete="off" defaultValue={values("ownerName")} />
        <TextAreaField
          label="Mailing address"
          hint="Where the owner is mailed, which can differ from the property address."
          name="mailingAddress"
          rows={3}
          defaultValue={values("mailingAddress")}
        />
      </fieldset>
    </>
  );
}

export function AddParcelForm({ associationId, owners, words }: { associationId: string; owners: OwnerOption[]; words: Words }) {
  const [state, action] = useRoundedAction(addParcelAction.bind(null, associationId));
  const values = (name: string) => typed(state, name, null);
  return (
    <form action={action} aria-label={`Add a ${words.parcel}`} noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field label={`${words.parcel} ID`} hint="As the county writes it." name="parcelIdentification" autoComplete="off" defaultValue={values("parcelIdentification")} required />
        <Field label="Property address" name="propertyAddress" autoComplete="off" className="[&_input]:max-w-xl" defaultValue={values("propertyAddress")} required />
        <OwnerChoiceFields owners={owners} values={values} words={words} />
        <ReasonField value={values("reason")} />
      </div>
      <SubmitButton>Add the {words.parcel}</SubmitButton>
    </form>
  );
}

export function EditParcelForm({
  associationId,
  parcel,
  words,
}: {
  associationId: string;
  parcel: { id: string; parcelId: string; propertyAddress: string };
  words: Words;
}) {
  const [state, action] = useRoundedAction(editParcelAction.bind(null, associationId, parcel.id));
  return (
    <form action={action} aria-label={`Edit this ${words.parcel}`} noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field label={`${words.parcel} ID`} name="parcelIdentification" autoComplete="off" defaultValue={typed(state, "parcelIdentification", parcel.parcelId)} required />
        <Field label="Property address" name="propertyAddress" autoComplete="off" className="[&_input]:max-w-xl" defaultValue={typed(state, "propertyAddress", parcel.propertyAddress)} required />
        <ReasonField value={typed(state, "reason", null)} />
      </div>
      <SubmitButton>Save the {words.parcel}</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

export function RemoveParcelForm({
  associationId,
  parcelId,
  parcelLabel,
  losing,
  words,
}: {
  associationId: string;
  parcelId: string;
  parcelLabel: string;
  losing: string[];
  words: Words;
}) {
  const [state, action] = useRoundedAction(removeParcelAction.bind(null, associationId, parcelId));
  return (
    <form action={action} aria-label={`Take this ${words.parcel} off the Roster`} noValidate>
      <FormProblem message={state.problem} />
      <input type="hidden" name="parcelLabel" value={parcelLabel} />
      <div key={state.round}>
        <p className="mb-4 max-w-prose">
          The {words.parcel} and its owners stay on record, and it can be added back later. Its owners stop holding it
          now.
        </p>
        <LossOfAccess names={losing} words={words} />
        <ReasonField value={typed(state, "reason", null)} />
      </div>
      <SubmitButton>Take off the Roster</SubmitButton>
    </form>
  );
}

export function AddOwnerForm({
  associationId,
  parcelId,
  owners,
  words,
}: {
  associationId: string;
  parcelId: string;
  owners: OwnerOption[];
  words: Words;
}) {
  const [state, action] = useRoundedAction(addOwnerAction.bind(null, associationId, parcelId));
  const values = (name: string) => typed(state, name, null);
  return (
    <form action={action} aria-label={`Add an owner to this ${words.parcel}`} noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <OwnerChoiceFields owners={owners} values={values} words={words} />
        <ReasonField value={values("reason")} />
      </div>
      <SubmitButton>Add the owner</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

export function RemoveOwnerForm({
  associationId,
  parcelId,
  owner,
  losing,
  words,
}: {
  associationId: string;
  parcelId: string;
  owner: { id: string; name: string };
  losing: string[];
  words: Words;
}) {
  const [state, action] = useRoundedAction(removeOwnerAction.bind(null, associationId, parcelId, owner.id));
  return (
    <details className="mt-2">
      <summary className="cursor-pointer underline underline-offset-4">
        Take {owner.name} off this {words.parcel}
      </summary>
      <form action={action} aria-label={`Take ${owner.name} off this ${words.parcel}`} className="mt-4" noValidate>
        <FormProblem message={state.problem} />
        <div key={state.round}>
          <LossOfAccess names={losing} words={words} />
          <ReasonField value={typed(state, "reason", null)} />
        </div>
        <button type="submit" className={SECONDARY}>
          Take {owner.name} off
        </button>
      </form>
    </details>
  );
}

// ---------------------------------------------------------------------------
// Owners
// ---------------------------------------------------------------------------

export function EditOwnerForm({
  associationId,
  owner,
}: {
  associationId: string;
  owner: {
    id: string;
    name: string;
    mailingAddress: string;
    telephone: string | null;
  };
}) {
  const [state, action] = useRoundedAction(editOwnerAction.bind(null, associationId, owner.id));
  return (
    <form action={action} aria-label="Edit this owner" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field label="Name" name="name" autoComplete="off" defaultValue={typed(state, "name", owner.name)} required />
        <TextAreaField
          label="Mailing address"
          name="mailingAddress"
          rows={3}
          defaultValue={typed(state, "mailingAddress", owner.mailingAddress)}
          required
        />
        <Field
          label="Telephone (optional)"
          hint="Never shown to other owners."
          name="telephone"
          type="tel"
          autoComplete="off"
          defaultValue={typed(state, "telephone", owner.telephone)}
        />
        <ReasonField value={typed(state, "reason", null)} />
      </div>
      <SubmitButton>Save the owner</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/**
 * Records consent to e-mail notice from the owner's signed form (D-061), or
 * corrects the consent on file. A login e-mail never counts as consent (D-059).
 */
export function RecordConsentForm({
  associationId,
  ownerId,
  consent,
  submitLabel,
}: {
  associationId: string;
  ownerId: string;
  /** The consent on file, to correct; null to record a new one. */
  consent: { address: string; consentedOn: string; consentSource: string } | null;
  submitLabel: string;
}) {
  const [state, action] = useRoundedAction(recordConsentAction.bind(null, associationId, ownerId));
  return (
    <form action={action} aria-label={submitLabel} noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field
          label="Notice e-mail"
          hint="As written on the owner's signed consent form."
          name="noticeEmail"
          type="email"
          autoComplete="off"
          defaultValue={typed(state, "noticeEmail", consent?.address)}
          required
        />
        <Field
          label="Date of the signed form"
          name="consentedOn"
          type="date"
          className="max-w-xs [&_input]:w-56"
          defaultValue={typed(state, "consentedOn", consent?.consentedOn)}
          required
        />
        <Field
          label="Source of the signed form"
          hint="Where the form came from and is kept, such as “Signed consent form, mailed; in the owner file”."
          name="consentSource"
          autoComplete="off"
          defaultValue={typed(state, "consentSource", consent?.consentSource)}
          required
        />
        <ReasonField value={typed(state, "reason", null)} />
      </div>
      <SubmitButton>{submitLabel}</SubmitButton>
    </form>
  );
}

/**
 * Records a revocation of e-mail consent that reached the Manager: the address
 * is deleted and only the dates are kept (§ 720.303(4)(a)7; D-061).
 */
export function RevokeConsentForm({ associationId, ownerId }: { associationId: string; ownerId: string }) {
  const [state, action] = useRoundedAction(revokeConsentAction.bind(null, associationId, ownerId));
  return (
    <details className="mt-6" open={state.problem !== null || undefined}>
      <summary className="cursor-pointer underline underline-offset-4">Record a revocation of consent</summary>
      <form action={action} aria-label="Record a revocation of consent" className="mt-4" noValidate>
        <p className="mb-4 max-w-prose">
          The notice e-mail is deleted from the Roster. The consent&apos;s date and source are kept, with the
          revocation&apos;s date and how it was received.
        </p>
        <FormProblem message={state.problem} />
        <div key={state.round}>
          <Field
            label="Date of the revocation"
            name="revokedOn"
            type="date"
            className="max-w-xs [&_input]:w-56"
            defaultValue={typed(state, "revokedOn", null)}
            required
          />
          <Field
            label="How it was received"
            hint="Such as “Letter to the Manager” or “E-mail to the management office”."
            name="revocationSource"
            autoComplete="off"
            defaultValue={typed(state, "revocationSource", null)}
            required
          />
          <ReasonField value={typed(state, "reason", null)} />
        </div>
        <button type="submit" className={SECONDARY}>
          Record the revocation and delete the e-mail
        </button>
      </form>
    </details>
  );
}

export function AddRepresentativeForm({ associationId, ownerId }: { associationId: string; ownerId: string }) {
  const [state, action] = useRoundedAction(addRepresentativeAction.bind(null, associationId, ownerId));
  return (
    <form action={action} aria-label="Add a representative" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field label="Representative's name" name="name" autoComplete="off" defaultValue={typed(state, "name", null)} required />
        <Field
          label="Basis"
          hint="Why they act for the owner, such as managing member, trustee or personal representative."
          name="basis"
          autoComplete="off"
          defaultValue={typed(state, "basis", null)}
          required
        />
        <ReasonField value={typed(state, "reason", null)} />
      </div>
      <SubmitButton>Add the representative</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

export function RemoveRepresentativeForm({
  associationId,
  ownerId,
  representative,
  words,
}: {
  associationId: string;
  ownerId: string;
  representative: { id: string; name: string; losesAccessIfRemoved: boolean };
  words: Words;
}) {
  const [state, action] = useRoundedAction(
    removeRepresentativeAction.bind(null, associationId, ownerId, representative.id),
  );
  return (
    <details className="mt-2">
      <summary className="cursor-pointer underline underline-offset-4">Remove {representative.name}</summary>
      <form action={action} aria-label={`Remove ${representative.name}`} className="mt-4" noValidate>
        <FormProblem message={state.problem} />
        <div key={state.round}>
          <LossOfAccess names={representative.losesAccessIfRemoved ? [representative.name] : []} words={words} />
          <ReasonField value={typed(state, "reason", null)} />
        </div>
        <button type="submit" className={SECONDARY}>
          Remove {representative.name}
        </button>
      </form>
    </details>
  );
}

/**
 * Invites one person on the Roster to the Owner Area (D-057). The address is
 * kept on the invitation only: it never changes the Roster and is never consent
 * to notices by e-mail (D-059, D-146).
 */
export function InviteOwnerForm({
  associationId,
  ownerId,
  representativeId,
  name,
  suggestedEmail,
  again,
}: {
  associationId: string;
  ownerId: string;
  representativeId: string | null;
  name: string;
  /** The notice e-mail on file, if any: a starting point the Manager can change. */
  suggestedEmail: string | null;
  /** Whether an earlier invitation was sent: a new one replaces it. */
  again: boolean;
}) {
  const [state, action] = useRoundedAction(inviteOwnerAction.bind(null, associationId, ownerId, representativeId));
  return (
    <form action={action} aria-label={`Invite ${name} to the Owner Area`} className="mt-4" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field
          label={`${name}'s login e-mail`}
          hint="The invitation goes here and becomes their login. It isn't consent to notices by e-mail, and the Roster doesn't change."
          name="email"
          type="email"
          autoComplete="off"
          spellCheck={false}
          defaultValue={typed(state, "email", suggestedEmail)}
          required
        />
      </div>
      <SubmitButton>{again ? "Send a new invitation" : "Invite to the Owner Area"}</SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------------------
// An owner's login: suspend, lift, reset the second factor (D-060, D-126)
// ---------------------------------------------------------------------------

const LOGIN_FORMS = {
  suspend: {
    summary: "Suspend this login",
    explain: (words: Words) =>
      `They lose Owner Area access from their next page, for every ${words.parcel} and entity the login acts for, until a Manager lifts the suspension. The Roster doesn't change.`,
    hint: "Recorded with the suspension, such as “Login shared with a tenant”. Not shown to the owner.",
    submit: "Suspend the login",
  },
  lift: {
    summary: "Lift the suspension",
    explain: (words: Words) =>
      `Their access comes back at once, as long as the Roster still shows them holding a ${words.parcel}.`,
    hint: "Recorded with the change, such as “Spoke to the owner on 3 December”.",
    submit: "Lift the suspension",
  },
  reset: {
    summary: "Reset their two-step sign-in",
    explain: () =>
      "For an owner who has lost their authenticator app. They then sign in with their e-mail and password alone, and can set the app up again. They are e-mailed that it happened. Check it is really them first.",
    hint: "Recorded with the reset, such as “Lost phone; confirmed by call to the number on file”.",
    submit: "Reset two-step sign-in",
  },
} as const;

/** One of a Manager's actions on an owner's login. Each needs a reason, which is recorded. */
export function OwnerLoginForm({
  associationId,
  ownerId,
  personId,
  name,
  what,
  words,
}: {
  associationId: string;
  ownerId: string;
  personId: string;
  name: string;
  what: keyof typeof LOGIN_FORMS;
  words: Words;
}) {
  const copy = LOGIN_FORMS[what];
  const [state, action] = useRoundedAction(ownerLoginAction.bind(null, associationId, ownerId, personId, what));
  return (
    <details className="mt-4" open={state.problem !== null || undefined}>
      <summary className="cursor-pointer underline underline-offset-4">{copy.summary}</summary>
      <form action={action} aria-label={`${copy.summary}: ${name}`} className="mt-4" noValidate>
        <p className="mb-4 max-w-prose">{copy.explain(words)}</p>
        <FormProblem message={state.problem} />
        <div key={state.round}>
          <TextAreaField label="Reason" hint={copy.hint} name="reason" rows={2} defaultValue={typed(state, "reason", null)} required />
        </div>
        <button type="submit" className={SECONDARY}>
          {copy.submit}
        </button>
      </form>
    </details>
  );
}

// ---------------------------------------------------------------------------
// Bulk invite: check the file, then send (D-146)
// ---------------------------------------------------------------------------

export function BulkInviteForm({ associationId }: { associationId: string }) {
  const [state, action] = useActionState<BulkInviteState, FormData>(previewBulkInviteAction.bind(null, associationId), {
    problem: null,
  });
  return (
    <>
      <form action={action} aria-label="Check a bulk-invite CSV" noValidate>
        <FormProblem message={state.problem} />
        <Field
          label="Bulk-invite CSV"
          hint="The file is checked against the Roster first. Nobody is invited until you send."
          name="file"
          type="file"
          accept=".csv,text/csv"
          className="[&_input]:text-base"
          required
        />
        <SubmitButton>Check the file</SubmitButton>
      </form>
      {state.preview && <BulkInvitePreview key={state.preview.csv} associationId={associationId} preview={state.preview} />}
    </>
  );
}

function BulkInvitePreview({
  associationId,
  preview,
}: {
  associationId: string;
  preview: NonNullable<BulkInviteState["preview"]>;
}) {
  const [state, action] = useActionState(sendBulkInviteAction.bind(null, associationId), EMPTY);
  const { problems, invitations, alreadyHaveLogin } = preview;

  if (problems.length > 0) {
    return (
      <section aria-labelledby="preview-heading" className="mt-10 border-t border-border pt-8">
        <h2 id="preview-heading" className="text-2xl font-semibold">
          {problems.length} {problems.length === 1 ? "problem" : "problems"} in {preview.fileName}
        </h2>
        <p className="mt-2 max-w-prose">Nobody has been invited. Fix these in your spreadsheet, save it as CSV and check it again.</p>
        <table className="mt-4 w-full border-collapse text-left">
          <caption className="sr-only">Problems, by spreadsheet row</caption>
          <thead>
            <tr className="border-b-2 border-foreground/60">
              <th scope="col" className="w-24 py-2 pr-4">Row</th>
              <th scope="col" className="py-2">Problem</th>
            </tr>
          </thead>
          <tbody>
            {problems.map((problem, i) => (
              <tr key={i} className="border-b border-border align-top">
                <td className="py-2 pr-4">{problem.row ?? "File"}</td>
                <td className="py-2">{problem.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    );
  }

  return (
    <section aria-labelledby="preview-heading" className="mt-10 border-t border-border pt-8">
      <h2 id="preview-heading" className="text-2xl font-semibold">
        Who {preview.fileName} would invite
      </h2>
      <p className="mt-2 max-w-prose">
        {preview.rowCount} rows: {invitations.length} {invitations.length === 1 ? "person" : "people"} to invite
        {alreadyHaveLogin.length > 0 && `, ${alreadyHaveLogin.length} who already ${alreadyHaveLogin.length === 1 ? "has" : "have"} a login`}.
        Nothing has been sent yet. The addresses are kept on the invitations only: the Roster doesn&apos;t change.
      </p>

      {invitations.length > 0 && (
        <table className="mt-6 w-full border-collapse text-left">
          <caption className="sr-only">The invitations to send</caption>
          <thead>
            <tr className="border-b-2 border-foreground/60">
              <th scope="col" className="py-2 pr-4">Person</th>
              <th scope="col" className="py-2 pr-4">Invitation goes to</th>
              <th scope="col" className="py-2">Rows</th>
            </tr>
          </thead>
          <tbody>
            {invitations.map((invitation) => (
              <tr key={invitation.email} className="border-b border-border align-top">
                <th scope="row" className="py-2 pr-4 font-normal">
                  {invitation.name}
                  {invitation.onBehalfOf && `, for ${invitation.onBehalfOf}`}
                  {invitation.replacesOpenInvitation && (
                    <span className="block text-sm">Replaces the invitation already sent</span>
                  )}
                </th>
                <td className="py-2 pr-4">
                  {invitation.email}
                  {invitation.emailFrom === "notice_email" && <span className="block text-sm">The notice e-mail on the Roster</span>}
                </td>
                <td className="py-2">{invitation.rows.join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {alreadyHaveLogin.length > 0 && (
        <PreviewList title={`Already have a login (${alreadyHaveLogin.length}), so left out`}>
          {alreadyHaveLogin.map((person) => (
            <li key={`${person.name}-${person.rows[0]}`}>
              {person.name}
              {person.onBehalfOf && `, for ${person.onBehalfOf}`} (row {person.rows.join(", ")})
            </li>
          ))}
        </PreviewList>
      )}

      {preview.blocked ? (
        <p className="mt-6 font-semibold">{preview.blocked}</p>
      ) : invitations.length > 0 ? (
        <form action={action} aria-label="Send these invitations" className="mt-8" noValidate>
          <FormProblem message={state.problem} />
          <input type="hidden" name="csv" value={preview.csv} />
          <input type="hidden" name="expected" value={invitations.length} />
          <SubmitButton>
            Send {invitations.length} {invitations.length === 1 ? "invitation" : "invitations"}
          </SubmitButton>
        </form>
      ) : (
        <p className="mt-6 font-semibold">Everyone in the file already has a login. There is nobody to invite.</p>
      )}
    </section>
  );
}
