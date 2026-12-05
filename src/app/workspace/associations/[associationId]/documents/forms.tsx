"use client";

import { useActionState } from "react";

import { Field, FormProblem, SavedStatus, SelectField, SubmitButton } from "@/components/form";
import { REDACTION_CHECKLIST, UPLOAD_SECTIONS, type UploadSection } from "@/lib/association-documents";
import { MAX_FILE_BYTES } from "@/server/files/file-types";
import type { FormState } from "../act";
import { EMPTY, typed, useRoundedAction } from "../rounded-action";
import { withUploadedFile } from "../upload-file";
import { addDocumentAction, beginDocumentUploadAction, confirmNoneAction, publishDocumentAction } from "./actions";

/**
 * Uploading an Association document, Publishing it after the (5)(g)
 * confirmation, and confirming "None as of" for an empty section (D-085, D-088,
 * D-094, D-100).
 */

const MEGABYTES = MAX_FILE_BYTES / (1024 * 1024);

export function UploadDocumentForm({ associationId, section }: { associationId: string; section?: UploadSection }) {
  const [state, action] = useRoundedAction((previous: FormState, form: FormData) => {
    const begin = () => beginDocumentUploadAction(associationId);
    return withUploadedFile(form, { fileField: "postedFile", uploadField: "postedUploadId", what: "The posted copy", begin }, (posted) =>
      withUploadedFile(posted, { fileField: "originalFile", uploadField: "originalUploadId", what: "The original", begin }, (both) =>
        addDocumentAction(associationId, previous, both),
      ),
    );
  });
  return (
    <form action={action} aria-labelledby="upload-heading" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
      <SelectField
        label="Section"
        hint="Each document belongs to exactly one section."
        name="section"
        defaultValue={typed(state, "section", section ?? "")}
        options={[
          { value: "", label: "Choose a section" },
          ...UPLOAD_SECTIONS.map((info) => ({
            value: info.section,
            label: info.citation ? `${info.heading} (${info.citation})` : info.heading,
          })),
        ]}
        required
      />
      <Field
        label="Title"
        hint="As owners will see it, such as “Amendment to the Declaration of Covenants”."
        name="title"
        autoComplete="off"
        className="[&_input]:max-w-xl"
        defaultValue={typed(state, "title", null)}
        required
      />
      <Field
        label="Document date"
        hint="When the document took effect, was adopted or was recorded. Owners see it."
        name="documentDate"
        type="date"
        className="max-w-xs [&_input]:w-56"
        defaultValue={typed(state, "documentDate", null)}
        required
      />
      <Field
        label="Posted copy"
        hint={`A PDF of at most ${MEGABYTES} MB: what owners will download. If the document holds anything on the (5)(g) list, redact it in this copy first; the app never redacts.`}
        name="postedFile"
        type="file"
        accept="application/pdf"
        required
      />
      <Field
        label="Original (optional)"
        hint={`Only if the posted copy was redacted: the unredacted original, any file type, at most ${MEGABYTES} MB. It stays in the Workspace and is never posted.`}
        name="originalFile"
        type="file"
      />
      </div>
      <p className="mb-6 max-w-prose">Uploading doesn&apos;t publish. You&apos;ll publish it on the next screen.</p>
      <SubmitButton>Upload document</SubmitButton>
    </form>
  );
}

export function PublishDocumentForm({ associationId, documentId }: { associationId: string; documentId: string }) {
  const [state, action] = useRoundedAction(publishDocumentAction.bind(null, associationId, documentId));
  const ticked = new Set(typed(state, "redactionConfirmed", null).split("\n"));
  return (
    <form action={action} aria-label="Publish to the Owner Area" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <fieldset className="mb-6" aria-describedby="redaction-hint">
          <legend className="text-lg font-semibold">The (5)(g) checklist</legend>
          <p id="redaction-hint" className="mt-1 max-w-prose text-muted-foreground">
            Owners may not see these records (§ 720.303(5)(g)), so they must not be posted (§ 720.303(4)(b)4). Tick
            each one when you have checked the posted copy and it contains none of it, or it is redacted. Your
            confirmation is recorded with the Publish.
          </p>
          <ul className="mt-3 space-y-2">
            {REDACTION_CHECKLIST.map((item) => (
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

export function ConfirmNoneForm({
  associationId,
  section,
  heading,
}: {
  associationId: string;
  section: UploadSection;
  heading: string;
}) {
  const [state, action] = useActionState(confirmNoneAction.bind(null, associationId, section), EMPTY);
  return (
    <form action={action} aria-label={`Confirm none for ${heading}`} noValidate className="mt-3">
      <FormProblem message={state.problem} />
      <p className="mb-3 max-w-prose text-muted-foreground">
        If the Association has nothing to post here, confirm it: owners see “None as of” today&apos;s date instead of
        “Not yet posted”.
      </p>
      <SubmitButton className="px-4 py-2 text-base">Confirm none as of today</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}
