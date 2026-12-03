"use client";

import { FormProblem, SavedStatus, SubmitButton, TextAreaField } from "@/components/form";
import { typed, useRoundedAction } from "../rounded-action";
import { writeComparisonNoteAction } from "./actions";

/**
 * The Manager's note on one Bid, or the overall note on a Bid Request (D-053).
 * Saving it empty clears it. The textarea starts from the note as it stands.
 */
export function ComparisonNoteForm({
  associationId,
  bidRequestId,
  candidate,
  saved,
}: {
  associationId: string;
  bidRequestId: string;
  /** The Candidate whose Bid it is on; null for the overall note. */
  candidate: { id: string; businessName: string } | null;
  saved: string | null;
}) {
  const [state, action] = useRoundedAction(
    writeComparisonNoteAction.bind(null, associationId, bidRequestId, candidate?.id ?? null),
  );
  const label = candidate ? `Your note on ${candidate.businessName}'s Bid` : "Your overall note";
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <TextAreaField
        key={`${state.round}-${saved ?? ""}`}
        label={label}
        hint="Labelled with your name and always included in the Board Packet. Leave it empty and save to clear it."
        name="note"
        rows={3}
        defaultValue={typed(state, "note", saved)}
      />
      <SubmitButton>
        Save note<span className="sr-only">{candidate ? ` on ${candidate.businessName}'s Bid` : " overall"}</span>
      </SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}
