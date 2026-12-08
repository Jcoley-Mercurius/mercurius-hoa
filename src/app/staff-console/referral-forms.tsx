"use client";

import { useActionState } from "react";

import { FormProblem, SubmitButton, TextAreaField } from "@/components/form";
import { answerNoFitAction, type FormState } from "./actions";

const EMPTY: FormState = { problem: null };

/** Answering a Referral Request with No Marketplace Vendor fits, with an optional plain reason (D-109). */
export function AnswerNoFitForm({ referralRequestId }: { referralRequestId: string }) {
  const [state, action] = useActionState(answerNoFitAction.bind(null, referralRequestId), EMPTY);
  return (
    <form action={action} aria-label="Answer No Marketplace Vendor fits" noValidate>
      <FormProblem message={state.problem} />
      <TextAreaField
        label="Reason (optional)"
        hint="In plain words. The Manager sees it on the Bid Request. A Referral made later replaces this answer."
        name="reason"
        rows={2}
        defaultValue={state.values?.reason}
      />
      <SubmitButton>No Marketplace Vendor fits</SubmitButton>
    </form>
  );
}
