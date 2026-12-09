"use client";

import { useActionState } from "react";

import { CheckboxField, Field, FormProblem, SelectField, SubmitButton, TextAreaField } from "@/components/form";
import { answerNoFitAction, makeReferralAction, type FormState } from "./actions";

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

/** A Vendor staff can choose, with where it stands on the Referral Terms in effect. */
export interface ReferableVendorOption {
  id: string;
  label: string;
}

/**
 * Making a Referral (D-105): the Vendor, what staff confirm on Marketplace, and
 * the licence and insurance expiry dates entered from it.
 */
export function MakeReferralForm({
  referralRequestId,
  vendors,
  desiredStart,
}: {
  referralRequestId: string;
  vendors: readonly ReferableVendorOption[];
  /** The Bid Request's desired start, as words, or null if it has none. */
  desiredStart: string | null;
}) {
  const [state, action] = useActionState(makeReferralAction.bind(null, referralRequestId), EMPTY);
  const values = state.values ?? {};
  const before = desiredStart
    ? `One that falls before the desired start, ${desiredStart}, is allowed with a warning.`
    : "This Bid Request has no desired start.";
  return (
    <form action={action} aria-label="Refer a Vendor" noValidate>
      <FormProblem message={state.problem} />
      <SelectField
        label="Vendor"
        hint="From the Vendor records. The Referral copies its current details into a new Candidate."
        name="vendorId"
        options={[
          { value: "", label: "Choose a Vendor" },
          ...vendors.map((vendor) => ({
            value: vendor.id,
            label: vendor.label,
          })),
        ]}
        defaultValue={values.vendorId ?? ""}
        problem={state.fieldProblems?.vendorId}
      />
      <CheckboxField
        label="Mercurius Marketplace shows this Vendor as active"
        name="marketplaceActive"
        value="yes"
        defaultChecked={values.marketplaceActive === "yes"}
      />
      <CheckboxField
        label="All nine Marketplace checklist items are current"
        name="checklistCurrent"
        value="yes"
        defaultChecked={values.checklistCurrent === "yes"}
      />
      <Field
        label="Licence expires"
        hint={`From Marketplace. A date that has passed refuses the Referral. ${before}`}
        name="licenceExpiresOn"
        type="date"
        defaultValue={values.licenceExpiresOn}
        problem={state.fieldProblems?.licenceExpiresOn}
        className="[&_input]:max-w-56"
      />
      <Field
        label="Insurance expires"
        hint="From Marketplace, the same way."
        name="insuranceExpiresOn"
        type="date"
        defaultValue={values.insuranceExpiresOn}
        problem={state.fieldProblems?.insuranceExpiresOn}
        className="[&_input]:max-w-56"
      />
      <p className="mb-6 max-w-prose">
        The Manager sees only that the Vendor was approved and active on Mercurius Marketplace today. The Vendor is
        e-mailed an introduction to the Manager, who is copied and receives any reply.
      </p>
      <SubmitButton>Refer this Vendor</SubmitButton>
    </form>
  );
}
