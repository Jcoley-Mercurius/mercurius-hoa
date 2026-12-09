"use client";

import { useActionState } from "react";

import { BidFields } from "@/components/bid-fields";
import { Field, FormProblem, SavedStatus, SubmitButton } from "@/components/form";
import type { BidVersionView, ScopeLineView } from "@/server/bid-requests/queries";
import { MAX_FILE_BYTES } from "@/server/files/file-types";
import type { FormState } from "../act";
import { EMPTY, typed, useRoundedAction } from "../rounded-action";
import { withUploadedFile } from "@/components/upload-file";
import { attachScopeDocumentAction, beginBidRequestUploadAction, recordBidAction } from "./actions";

/**
 * The one Bid form (D-052) and the scope document form (D-042). Files go from the
 * browser to a one-time address first (D-123). Every input is uncontrolled: after
 * a problem each takes back what was typed, otherwise the saved value; the file
 * is chosen again.
 */

const MEGABYTES = MAX_FILE_BYTES / (1024 * 1024);

export function RecordBidForm({
  associationId,
  bidRequestId,
  candidate,
  scopeLines,
  bidDueOn,
  latest,
}: {
  associationId: string;
  bidRequestId: string;
  candidate: { id: string; businessName: string };
  scopeLines: ScopeLineView[];
  bidDueOn: string;
  /** The version before this one, whose answers the form starts from. */
  latest: BidVersionView | null;
}) {
  const [state, action] = useRoundedAction(async (previous: FormState, form: FormData) =>
    withUploadedFile(
      form,
      {
        fileField: "bidFile",
        uploadField: "bidUploadId",
        what: "The Bid's file",
        begin: () => beginBidRequestUploadAction(associationId),
      },
      (prepared) => recordBidAction(associationId, bidRequestId, candidate.id, previous, prepared),
    ),
  );
  const version = (latest?.version ?? 0) + 1;
  return (
    <form action={action} noValidate aria-labelledby="record-bid-heading">
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <BidFields
          state={state}
          latest={latest}
          version={version}
          scopeLines={scopeLines}
          bidDueOn={bidDueOn}
          businessName={candidate.businessName}
        />
      </div>
      <SubmitButton>{version === 1 ? "Record Bid" : `Record version ${version}`}</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

export function AttachScopeDocumentForm({ associationId, bidRequestId }: { associationId: string; bidRequestId: string }) {
  const [state, action] = useActionState(
    (previous: FormState, form: FormData) =>
      withUploadedFile(
        form,
        {
          fileField: "documentFile",
          uploadField: "documentUploadId",
          what: "The document",
          begin: () => beginBidRequestUploadAction(associationId),
        },
        (prepared) => attachScopeDocumentAction(associationId, bidRequestId, previous, prepared),
      ),
    EMPTY,
  );
  return (
    <form action={action} aria-labelledby="attach-scope-document" noValidate>
      <FormProblem message={state.problem} />
      <Field
        label="Document title"
        hint="Such as “Landscape maintenance scope of work”."
        name="documentTitle"
        autoComplete="off"
        className="[&_input]:max-w-xl"
        defaultValue={typed(state, "documentTitle", null)}
        required
      />
      <Field
        label="Document"
        hint={`A PDF of at most ${MEGABYTES} MB. It stays in the Workspace.`}
        name="documentFile"
        type="file"
        accept="application/pdf"
        required
      />
      <SubmitButton>Attach document</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}
