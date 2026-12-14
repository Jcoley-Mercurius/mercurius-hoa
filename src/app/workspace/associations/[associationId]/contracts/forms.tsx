"use client";

import { CheckboxField, Field, FormProblem, RadioGroupField, SavedStatus, SubmitButton, TextAreaField } from "@/components/form";
import { redactionChecklistFor, redactionChecklistLaw } from "@/lib/association-documents";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { contractFlagsFor } from "@/lib/contracts";
import { formatDollars } from "@/lib/money";
import { MAX_FILE_BYTES } from "@/server/files/file-types";
import type { FormState } from "../act";
import { DetailsFields } from "../bid-requests/forms";
import { typed, useRoundedAction } from "../rounded-action";
import { withUploadedFile } from "@/components/upload-file";
import {
  beginContractUploadAction,
  correctContractAction,
  enterContractAction,
  publishContractAction,
  rebidContractAction,
  renewContractAction,
} from "./actions";

/**
 * The Contract forms (D-047, D-048, D-049, D-086, D-088, D-096, D-099, D-143):
 * enter one, with Save and add another; correct its details and j and k flags;
 * record a renewal; Publish its document after the (5)(g) confirmation; and
 * re-bid it as a new linked Bid Request. Every input is uncontrolled: after a
 * problem each takes back what was typed, otherwise the saved value.
 */

const MEGABYTES = MAX_FILE_BYTES / (1024 * 1024);

const YES_NO = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
] as const;

/** A Contract's details as saved, for the correction form. */
export interface SavedContract {
  party: string;
  subject: string;
  signedOn: string;
  startsOn: string;
  endsOn: string | null;
  firstYearValueCents: number | null;
  thirtyDayCancellation: boolean;
  directorOfficerInterest: boolean;
  conflictOfInterest: boolean;
}

function withFile(
  associationId: string,
  form: FormData,
  { fileField, uploadField, what }: { fileField: string; uploadField: string; what: string },
  action: (form: FormData) => Promise<FormState>,
) {
  return withUploadedFile(form, { fileField, uploadField, what, begin: () => beginContractUploadAction(associationId) }, action);
}

function ThirtyDayField({ state, saved, chapter }: { state: FormState; saved?: boolean; chapter: GoverningChapter }) {
  return (
    <RadioGroupField
      legend="Can the Board cancel on 30 days' notice?"
      hint={
        chapter === "718"
          ? "Owners see this. Under Chapter 718 it doesn't spare a renewal from competitive Bids (§ 718.3026)."
          : "Owners see this. A renewal without it may need competitive Bids (§ 720.3055(2)(a)2)."
      }
      name="thirtyDayCancellation"
      options={YES_NO}
      defaultValue={typed(state, "thirtyDayCancellation", saved === undefined ? null : saved ? "yes" : "no")}
      required
    />
  );
}

function FirstYearValueField({ state, saved, required }: { state: FormState; saved?: number | null; required?: boolean }) {
  return (
    <Field
      label={required ? "First-year value" : "First-year value (optional)"}
      hint="In dollars, such as 58,800. Kept in the Workspace; owners never see it."
      required={required}
      name="firstYearValue"
      inputMode="decimal"
      autoComplete="off"
      className="[&_input]:w-64"
      defaultValue={typed(state, "firstYearValue", saved ? formatDollars(saved) : null)}
    />
  );
}

/**
 * Everything a Contract records but its signed file. A Contract from a
 * Selection starts from what the Selection says, and needs its first-year value
 * (D-099).
 */
export function DetailFields({
  state,
  chapter,
  saved,
  valueRequired,
}: {
  state: FormState;
  /** The governing chapter, which names the flags (D-266). */
  chapter: GoverningChapter;
  saved?: Partial<SavedContract>;
  valueRequired?: boolean;
}) {
  const flagTicked = (name: string, value: boolean | undefined) =>
    state.values ? state.values[name] === "on" : value === true;
  return (
    <>
      <Field
        label="Party"
        hint="Who the Association has the contract with: a Vendor, the Management Firm, a landlord."
        name="party"
        autoComplete="off"
        className="[&_input]:max-w-xl"
        defaultValue={typed(state, "party", saved?.party)}
        required
      />
      <Field
        label="Subject"
        hint="What it is for, such as “Management agreement” or “Pool and spa service”. Owners see it."
        name="subject"
        autoComplete="off"
        className="[&_input]:max-w-xl"
        defaultValue={typed(state, "subject", saved?.subject)}
        required
      />
      <div className="flex flex-wrap gap-x-6">
        <Field
          label="Signed on"
          name="signedOn"
          type="date"
          className="max-w-xs [&_input]:w-56"
          defaultValue={typed(state, "signedOn", saved?.signedOn)}
          required
        />
        <Field
          label="Starts on"
          hint="Owners see it on the list from this day."
          name="startsOn"
          type="date"
          className="max-w-xs [&_input]:w-56"
          defaultValue={typed(state, "startsOn", saved?.startsOn)}
          required
        />
        <Field
          label="Ends on (optional)"
          hint="Leave empty for no fixed end date: it stays on the list until an end is recorded."
          name="endsOn"
          type="date"
          className="max-w-xs [&_input]:w-56"
          defaultValue={typed(state, "endsOn", saved?.endsOn)}
        />
      </div>
      <FirstYearValueField state={state} saved={saved?.firstYearValueCents} required={valueRequired} />
      <ThirtyDayField state={state} saved={saved?.thirtyDayCancellation} chapter={chapter} />
      <fieldset className="mb-5">
        <legend className="font-semibold">Flags</legend>
        <p className="mt-1 max-w-prose text-muted-foreground">
          A flagged Contract is listed in that section of the Association documents too, and its document must be
          published.
        </p>
        <div className="mt-3">
          {contractFlagsFor(chapter).map(({ flag, label, hint }) => (
            <CheckboxField
              key={flag}
              label={label}
              hint={hint}
              name={flag}
              defaultChecked={flagTicked(flag, saved?.[flag])}
            />
          ))}
        </div>
      </fieldset>
    </>
  );
}

export function SignedFileField({ label = "Signed contract", hint }: { label?: string; hint?: string }) {
  return (
    <Field
      label={label}
      hint={
        hint ??
        `A PDF of at most ${MEGABYTES} MB. It stays in the Workspace as the Official Record; owners see a copy only if you publish it.`
      }
      name="signedFile"
      type="file"
      accept="application/pdf"
      required
    />
  );
}

/** Enters a Contract (D-099), with Save and add another (D-143). */
export function EnterContractForm({ associationId, chapter }: { associationId: string; chapter: GoverningChapter }) {
  const [state, action] = useRoundedAction((previous: FormState, form: FormData) =>
    withFile(associationId, form, { fileField: "signedFile", uploadField: "signedUploadId", what: "The signed contract" }, (sent) =>
      enterContractAction(associationId, previous, sent),
    ),
  );
  return (
    <form action={action} aria-labelledby="enter-contract" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <DetailFields state={state} chapter={chapter} />
        <SignedFileField />
      </div>
      <div className="flex flex-wrap gap-4">
        <SubmitButton>Save</SubmitButton>
        <button
          type="submit"
          name="then"
          value="another"
          className="rounded-md border-2 border-primary bg-white px-5 py-3 text-lg font-semibold text-primary"
        >
          Save and add another
        </button>
      </div>
      <SavedStatus message={state.saved} />
    </form>
  );
}

export function CorrectContractForm({
  associationId,
  contractId,
  chapter,
  saved,
}: {
  associationId: string;
  contractId: string;
  chapter: GoverningChapter;
  saved: SavedContract;
}) {
  const [state, action] = useRoundedAction(correctContractAction.bind(null, associationId, contractId));
  return (
    <form action={action} aria-labelledby="correct-contract" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <DetailFields state={state} chapter={chapter} saved={saved} />
      </div>
      <SubmitButton>Save corrections</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/** A renewal without re-bidding (D-049, D-284): never refused, only warned. */
export function RenewContractForm({
  associationId,
  contractId,
  thirtyDayCancellation,
  chapter,
}: {
  associationId: string;
  contractId: string;
  thirtyDayCancellation: boolean;
  chapter: GoverningChapter;
}) {
  const [state, action] = useRoundedAction((previous: FormState, form: FormData) =>
    withFile(associationId, form, { fileField: "signedFile", uploadField: "signedUploadId", what: "The signed renewal" }, (sent) =>
      renewContractAction(associationId, contractId, previous, sent),
    ),
  );
  return (
    <form action={action} aria-labelledby="renew-contract" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <div className="flex flex-wrap gap-x-6">
          <Field
            label="New end date"
            name="endsOn"
            type="date"
            className="max-w-xs [&_input]:w-56"
            defaultValue={typed(state, "endsOn", null)}
            required
          />
          <Field
            label="Renewal signed on"
            name="signedOn"
            type="date"
            className="max-w-xs [&_input]:w-56"
            defaultValue={typed(state, "signedOn", null)}
            required
          />
        </div>
        <FirstYearValueField state={state} />
        <ThirtyDayField state={state} saved={thirtyDayCancellation} chapter={chapter} />
        <Field
          label="Authorising director"
          hint="The director who authorised the renewal, typed as they sign. Recorded here; owners never see it."
          name="authorisingDirector"
          autoComplete="off"
          defaultValue={typed(state, "authorisingDirector", null)}
          required
        />
        <SignedFileField label="Signed renewal" hint={`A PDF of at most ${MEGABYTES} MB: the renewal as signed. It stays in the Workspace.`} />
      </div>
      <SubmitButton>Record renewal</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/** Publishes the Contract's document after the (5)(g) confirmation (D-047, D-088): the signed file, or a redacted copy. */
export function PublishContractForm({
  associationId,
  contractId,
  chapter,
}: {
  associationId: string;
  contractId: string;
  chapter: GoverningChapter;
}) {
  const [state, action] = useRoundedAction((previous: FormState, form: FormData) =>
    withFile(associationId, form, { fileField: "redactedFile", uploadField: "redactedUploadId", what: "The redacted copy" }, (sent) =>
      publishContractAction(associationId, contractId, previous, sent),
    ),
  );
  const ticked = new Set(typed(state, "redactionConfirmed", null).split("\n"));
  const law = redactionChecklistLaw(chapter);
  const list = law.name.replace(/^The /, "").replace(/ checklist$/, " list");
  return (
    <form action={action} aria-labelledby="publish-contract" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field
          label="Redacted copy (optional)"
          hint={`Only if the signed contract holds anything on the ${list}: a redacted PDF of at most ${MEGABYTES} MB, posted in its place. Otherwise the signed contract is posted as it is. The app never redacts.`}
          name="redactedFile"
          type="file"
          accept="application/pdf"
        />
        <fieldset className="mb-6" aria-describedby="contract-redaction-hint">
          <legend className="text-lg font-semibold">{law.name}</legend>
          <p id="contract-redaction-hint" className="mt-1 max-w-prose text-muted-foreground">
            Owners may not see these records ({law.restricted}), so they must not be posted ({law.notPosted}). Tick each
            one when you have checked the copy being posted and it contains none of it, or it is redacted. Your
            confirmation is recorded with the Publish.
          </p>
          <ul className="mt-3 space-y-2">
            {redactionChecklistFor(chapter).map((item) => (
              <li key={item}>
                <label className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    name="redactionConfirmed"
                    value={item}
                    defaultChecked={ticked.has(item)}
                    className="mt-1 size-6 shrink-0 accent-primary"
                  />
                  <span>{item}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        <Field
          label="Authorising director"
          hint="The director who authorised publishing, typed as they sign. It is recorded with the Publish and never shown to owners."
          name="authorisingDirector"
          autoComplete="off"
          defaultValue={typed(state, "authorisingDirector", null)}
          required
        />
      </div>
      <SubmitButton>Publish to the Owner Area</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/** Re-bids the Contract (D-049, D-051): a Bid Request form starting from what the Contract has. */
export function RebidForm({
  associationId,
  contractId,
  figure,
  draft,
}: {
  associationId: string;
  contractId: string;
  figure: string;
  draft: { title: string; scope: string; scopeLines: string[]; incumbentContractEndsOn: string | null };
}) {
  const [state, action] = useRoundedAction(rebidContractAction.bind(null, associationId, contractId));
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <DetailsFields
          state={state}
          figure={figure}
          saved={{
            title: draft.title,
            scope: draft.scope,
            bidDueOn: "",
            desiredStartOn: null,
            incumbentContractEndsOn: draft.incumbentContractEndsOn,
            competitiveBidsRequired: undefined as never,
          }}
        />
        <TextAreaField
          label="Scope Lines"
          hint="One item of the scope per line, such as “Mowing, edging, blowing”. Each Bid is marked against every line."
          name="scopeLines"
          rows={8}
          defaultValue={typed(state, "scopeLines", draft.scopeLines.join("\n"))}
          required
        />
        <h3 className="mb-3 mt-8 text-xl font-semibold">The Incumbent&apos;s contact (optional)</h3>
        <Field label="Contact name" name="contactName" autoComplete="off" defaultValue={typed(state, "contactName", null)} />
        <Field label="E-mail address" name="email" type="email" autoComplete="off" defaultValue={typed(state, "email", null)} />
        <Field
          label="Telephone"
          name="phone"
          type="tel"
          autoComplete="off"
          className="[&_input]:w-64"
          defaultValue={typed(state, "phone", null)}
        />
      </div>
      <SubmitButton>Open the re-bid</SubmitButton>
    </form>
  );
}
