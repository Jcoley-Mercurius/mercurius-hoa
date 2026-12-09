"use client";

import { useActionState } from "react";

import { FormProblem, SubmitButton, TextAreaField } from "@/components/form";
import { recordNoActionNeededAction } from "./reminder-actions";
import { EMPTY, typed } from "./rounded-action";

/**
 * No action needed on a judgement-call Reminder, with the reason, which is
 * logged and clears it for every Manager (D-135). Folded away until opened.
 */
export function NoActionNeededForm({
  associationId,
  reminderKey,
  title,
  from,
}: {
  associationId: string;
  reminderKey: string;
  /** What the Reminder asks, to name the form. */
  title: string;
  from: "list" | "record";
}) {
  const [state, action] = useActionState(recordNoActionNeededAction.bind(null, associationId, reminderKey, from), EMPTY);
  return (
    <details className="mt-2" open={state.problem !== null || undefined}>
      <summary className="cursor-pointer underline underline-offset-4">No action needed</summary>
      <form action={action} aria-label={`No action needed: ${title}`} className="mt-3" noValidate>
        <FormProblem message={state.problem} />
        <TextAreaField
          label="Why no action is needed"
          hint="Logged with your name. It clears this for every Manager, and it comes back if the record changes so that it applies again."
          name="reason"
          rows={2}
          defaultValue={typed(state, "reason", null)}
          required
        />
        <SubmitButton>Record No action needed</SubmitButton>
      </form>
    </details>
  );
}
