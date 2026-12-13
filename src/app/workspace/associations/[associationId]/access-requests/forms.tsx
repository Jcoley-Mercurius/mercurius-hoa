"use client";

import { useActionState } from "react";

import { Field, FormProblem, RadioGroupField, SelectField, SubmitButton, TextAreaField } from "@/components/form";
import { REFUSAL_LABELS, REFUSAL_REASON_ORDER } from "@/lib/access-requests";
import type { Words } from "@/lib/words";
import { MAX_FILE_BYTES } from "@/server/files/file-types";
import { EMPTY, typed, useRoundedAction } from "../rounded-action";
import { withUploadedFile } from "@/components/upload-file";
import {
  beginAccessRequestUploadAction,
  grantAccessRequestAction,
  holdAccessRequestAction,
  recordAccessRequestAction,
  refuseAccessRequestAction,
} from "./actions";

/** The Access Request forms of the Workspace (D-057, D-058). */

const SECONDARY = "rounded-md border-2 border-foreground/60 bg-white px-4 py-2 font-semibold";

/** A paper or e-mailed request, with its original (D-057). The file is chosen again after a problem. */
export function RecordAccessRequestForm({ associationId, today, words }: { associationId: string; today: string; words: Words }) {
  const [state, action] = useRoundedAction(async (previous, form) =>
    withUploadedFile(
      form,
      {
        fileField: "original",
        uploadField: "originalUploadId",
        what: "The original request",
        begin: () => beginAccessRequestUploadAction(associationId),
      },
      (prepared) => recordAccessRequestAction(associationId, previous, prepared),
    ),
  );
  return (
    <form action={action} noValidate aria-label="Record a paper or e-mailed Access Request">
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <RadioGroupField
          legend="How it arrived"
          name="channel"
          options={[
            { value: "paper", label: "On paper" },
            { value: "email", label: "By e-mail" },
          ]}
          defaultValue={typed(state, "channel", "paper")}
          required
        />
        <Field label="Date received" name="receivedOn" type="date" max={today} defaultValue={typed(state, "receivedOn", today)} required />
        <Field label="Requester's full name" name="name" defaultValue={typed(state, "name", "")} required />
        <Field
          label={`Property address of their ${words.parcel}`}
          name="propertyAddress"
          defaultValue={typed(state, "propertyAddress", "")}
          required
        />
        <Field
          label="E-mail address for their login"
          hint="The set-up link, or the reason for a refusal, goes here. It is never their notice e-mail or consent."
          name="email"
          type="email"
          spellCheck={false}
          defaultValue={typed(state, "email", "")}
          required
        />
        <Field label="Telephone (optional)" name="telephone" type="tel" defaultValue={typed(state, "telephone", "")} />
        <Field
          label="The original request"
          hint={`A scan or photo of the letter, or the e-mail saved as a PDF: a PDF, JPEG, PNG or WebP of at most ${MAX_FILE_BYTES / (1024 * 1024)} MB. It is kept with the request and never published.`}
          name="original"
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          required
        />
      </div>
      <SubmitButton>Record the request</SubmitButton>
    </form>
  );
}

/** Grants the request to one suggested person (D-058). */
export function GrantForm({
  associationId,
  accessRequestId,
  personKey,
  name,
}: {
  associationId: string;
  accessRequestId: string;
  personKey: string;
  name: string;
}) {
  const [state, action] = useActionState(grantAccessRequestAction.bind(null, associationId, accessRequestId), EMPTY);
  return (
    <form action={action} aria-label={`Grant to ${name}`} className="mt-3">
      <FormProblem message={state.problem} />
      <input type="hidden" name="person" value={personKey} />
      <SubmitButton>Grant to {name}</SubmitButton>
    </form>
  );
}

/** Grants the request to someone the suggestions missed. */
export function GrantToOtherForm({
  associationId,
  accessRequestId,
  others,
  words,
}: {
  associationId: string;
  accessRequestId: string;
  others: { key: string; label: string }[];
  words: Words;
}) {
  const [state, action] = useActionState(grantAccessRequestAction.bind(null, associationId, accessRequestId), EMPTY);
  return (
    <form action={action} aria-label="Grant to someone else on the Roster" className="mt-3">
      <FormProblem message={state.problem} />
      <SelectField
        label="Person on the Roster"
        hint={`Only people holding a ${words.parcel} who have no login yet.`}
        name="person"
        options={[{ value: "", label: "Choose…" }, ...others.map((o) => ({ value: o.key, label: o.label }))]}
        required
      />
      <button type="submit" className={SECONDARY}>
        Grant to this person
      </button>
    </form>
  );
}

export function RefuseForm({ associationId, accessRequestId }: { associationId: string; accessRequestId: string }) {
  const [state, action] = useRoundedAction((previous, form) =>
    refuseAccessRequestAction(associationId, accessRequestId, previous, form),
  );
  return (
    <form action={action} noValidate aria-label="Refuse the request">
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <RadioGroupField
          legend="Why is it refused?"
          hint="The requester is e-mailed this reason, with the Management Firm's contact details."
          name="reason"
          options={REFUSAL_REASON_ORDER.map((value) => ({ value, label: REFUSAL_LABELS[value] }))}
          defaultValue={typed(state, "reason", "")}
          required
        />
        <TextAreaField
          label="More detail (needed for Other)"
          hint="Added to the e-mail, word for word."
          name="detail"
          rows={3}
          defaultValue={typed(state, "detail", "")}
        />
      </div>
      <button type="submit" className={SECONDARY}>
        Refuse and e-mail the reason
      </button>
    </form>
  );
}

export function HoldForm({ associationId, accessRequestId }: { associationId: string; accessRequestId: string }) {
  const [state, action] = useRoundedAction((previous, form) =>
    holdAccessRequestAction(associationId, accessRequestId, previous, form),
  );
  return (
    <form action={action} noValidate aria-label="Put the request on hold">
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <TextAreaField
          label="What are you waiting for?"
          hint="For example, a sale not yet recorded on the Roster. Nobody is e-mailed. When the Roster gains someone who matches, the request is offered again."
          name="note"
          rows={3}
          defaultValue={typed(state, "note", "")}
          required
        />
      </div>
      <button type="submit" className={SECONDARY}>
        Put on hold: awaiting Roster update
      </button>
    </form>
  );
}
