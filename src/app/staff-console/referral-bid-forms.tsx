"use client";

import { useActionState } from "react";

import { BidFields, type BidAnswers } from "@/components/bid-fields";
import { FormProblem, SavedStatus, SubmitButton } from "@/components/form";
import { withUploadedFile } from "@/components/upload-file";
import { beginReferralBidUploadAction, recordReferralBidAction, type FormState } from "./actions";

/**
 * Recording a referred Candidate's Bid, or its next version, on the one D-052
 * form (D-052, D-108). The file goes from the browser to a one-time address first
 * (D-123). The fields mount again after every action, so a choice survives a
 * problem and the form starts from the new latest version after a save.
 */
export function RecordReferralBidForm({
  associationId,
  referralRequestId,
  candidate,
  scopeLines,
  bidDueOn,
  latest,
}: {
  associationId: string;
  referralRequestId: string;
  candidate: { id: string; businessName: string };
  scopeLines: readonly { id: string; position: number; description: string }[];
  bidDueOn: string;
  /** The version before this one, whose answers the form starts from. */
  latest: (BidAnswers & { version: number }) | null;
}) {
  const [state, action] = useActionState(
    async (previous: FormState & { round: number }, form: FormData) => ({
      ...(await withUploadedFile(
        form,
        {
          fileField: "bidFile",
          uploadField: "bidUploadId",
          what: "The Bid's file",
          begin: () => beginReferralBidUploadAction(associationId),
        },
        (prepared) => recordReferralBidAction(referralRequestId, candidate.id, previous, prepared),
      )),
      round: previous.round + 1,
    }),
    { problem: null, round: 0 },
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
      <SavedStatus message={state.done} />
    </form>
  );
}
