"use client";

import { useActionState } from "react";

import { CheckboxField, FormProblem, PendingStatus, SubmitButton } from "@/components/form";
import type { FormState } from "./act";
import { resetDemoAction } from "./demo-actions";

const EMPTY: FormState = { problem: null };

/** Resetting a demo, after a confirmation (D-157). */
export function ResetDemoForm({ associationId }: { associationId: string }) {
  const [state, action] = useActionState(resetDemoAction.bind(null, associationId), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <CheckboxField
        label="Replace this demo with a fresh copy of the seed"
        hint="Everything done in it since it was seeded is left behind, archived where only Mercurius can see it. Every Manager who can sign in moves to the fresh copy."
        name="confirm"
        value="yes"
      />
      <SubmitButton>Reset the demo</SubmitButton>
      <PendingStatus>Building the fresh demo. This takes a minute or two: keep this page open.</PendingStatus>
    </form>
  );
}
