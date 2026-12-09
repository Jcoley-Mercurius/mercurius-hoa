"use client";

import { useActionState } from "react";

import { Field, FormProblem, SubmitButton, TextAreaField } from "@/components/form";
import type { FormState } from "./actions";
import { invoiceFeeAction, markFeePaidAction, writeOffFeeAction } from "./referral-fee-actions";

const EMPTY: FormState = { problem: null };

/** Invoicing an owed fee: the invoice's date and reference (D-113). */
export function InvoiceFeeForm({ feeId, today }: { feeId: string; today: string }) {
  const [state, action] = useActionState(invoiceFeeAction.bind(null, feeId), EMPTY);
  return (
    <form action={action} aria-label="Record the invoice" noValidate>
      <FormProblem message={state.problem} />
      <Field
        label="Invoice date"
        name="invoicedOn"
        type="date"
        max={today}
        defaultValue={state.values?.invoicedOn ?? today}
        required
      />
      <Field
        label="Invoice reference"
        hint="As it appears on the invoice Mercurius finance sent."
        name="reference"
        defaultValue={state.values?.reference}
        required
      />
      <SubmitButton>Record the invoice</SubmitButton>
    </form>
  );
}

/** Marking an invoiced fee paid: the day the payment arrived (D-113). */
export function MarkFeePaidForm({ feeId, today }: { feeId: string; today: string }) {
  const [state, action] = useActionState(markFeePaidAction.bind(null, feeId), EMPTY);
  return (
    <form action={action} aria-label="Record the payment" noValidate>
      <FormProblem message={state.problem} />
      <Field label="Payment date" name="paidOn" type="date" max={today} defaultValue={state.values?.paidOn ?? today} required />
      <SubmitButton>Record the payment</SubmitButton>
    </form>
  );
}

/** Writing off an owed or invoiced fee, with the reason (D-113). */
export function WriteOffFeeForm({ feeId }: { feeId: string }) {
  const [state, action] = useActionState(writeOffFeeAction.bind(null, feeId), EMPTY);
  return (
    <form action={action} aria-label="Write off the fee" noValidate>
      <FormProblem message={state.problem} />
      <TextAreaField
        label="Reason"
        hint="Why Mercurius won't collect it. A Write-off can't be undone."
        name="reason"
        rows={2}
        defaultValue={state.values?.reason}
        required
      />
      <SubmitButton>Write off</SubmitButton>
    </form>
  );
}
