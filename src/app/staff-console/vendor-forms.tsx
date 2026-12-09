"use client";

import { useActionState } from "react";

import { CheckboxField, Field, FormProblem, SelectField, SubmitButton, TextAreaField } from "@/components/form";
import { withUploadedFile } from "@/components/upload-file";
import { ACCEPTANCE_METHODS } from "@/server/referrals/terms";
import type { FormState } from "./actions";
import {
  addVendorAction,
  beginMercuriusUploadAction,
  correctAcceptanceAction,
  editVendorAction,
  publishTermsAction,
  recordAcceptanceAction,
} from "./vendor-actions";

const EMPTY: FormState = { problem: null };

const METHOD_OPTIONS = [
  { value: "", label: "Choose how" },
  ...Object.entries(ACCEPTANCE_METHODS).map(([value, label]) => ({ value, label })),
];

export interface VendorDetailsValues {
  businessName: string;
  contactName: string;
  email: string;
  phone: string;
  website: string | null;
  services: string;
}

/** The details copied by hand from the Vendor's Marketplace listing (D-021, D-104). */
function VendorDetailsFields({
  state,
  current,
}: {
  state: FormState;
  current?: VendorDetailsValues;
}) {
  const value = (name: keyof VendorDetailsValues) => state.values?.[name] ?? current?.[name] ?? undefined;
  const problems = state.fieldProblems ?? {};
  return (
    <>
      <Field
        label="Business name"
        name="businessName"
        autoComplete="off"
        defaultValue={value("businessName")}
        required
        problem={problems.businessName}
      />
      <Field
        label="Contact's name"
        hint="Whom the introduction e-mail is addressed to."
        name="contactName"
        autoComplete="off"
        defaultValue={value("contactName")}
        required
        problem={problems.contactName}
      />
      <Field
        label="E-mail address"
        name="email"
        type="email"
        autoComplete="off"
        spellCheck={false}
        defaultValue={value("email")}
        required
        problem={problems.email}
      />
      <Field
        label="Telephone"
        name="phone"
        type="tel"
        autoComplete="off"
        defaultValue={value("phone")}
        required
        problem={problems.phone}
      />
      <Field label="Website (optional)" name="website" autoComplete="off" spellCheck={false} defaultValue={value("website")} />
      <TextAreaField
        label="Services"
        hint="What the Vendor does, in plain words, as on its Marketplace listing."
        name="services"
        rows={2}
        defaultValue={value("services")}
        required
        problem={problems.services}
      />
    </>
  );
}

/** Adds a Vendor record for a Marketplace Vendor (D-104). */
export function AddVendorForm() {
  const [state, action] = useActionState(addVendorAction, EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label="Marketplace ID"
        hint="The Vendor's ID on Mercurius Marketplace. It can't be changed afterwards."
        name="marketplaceId"
        autoComplete="off"
        spellCheck={false}
        defaultValue={state.values?.marketplaceId}
        required
        problem={state.fieldProblems?.marketplaceId}
      />
      <VendorDetailsFields state={state} />
      <SubmitButton>Add the Vendor</SubmitButton>
    </form>
  );
}

/** Records the Vendor's changed details as a new version; earlier ones are kept. */
export function EditVendorForm({ vendorId, current }: { vendorId: string; current: VendorDetailsValues }) {
  const [state, action] = useActionState(editVendorAction.bind(null, vendorId), EMPTY);
  return (
    <form action={action} aria-label="Change the Vendor's details" noValidate>
      <FormProblem message={state.problem} />
      <VendorDetailsFields state={state} current={current} />
      <SubmitButton>Save the details</SubmitButton>
    </form>
  );
}

/** Publishes a Referral Terms version (D-112): never changed afterwards. */
export function PublishTermsForm({ today }: { today: string }) {
  const [state, action] = useActionState(
    (previous: FormState, form: FormData) =>
      withUploadedFile(
        form,
        {
          fileField: "document",
          uploadField: "documentUploadId",
          what: "The terms document",
          begin: beginMercuriusUploadAction,
        },
        (sent) => publishTermsAction(previous, sent),
      ),
    EMPTY,
  );
  const problems = state.fieldProblems ?? {};
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label="Label"
        hint="How staff tell this version apart, such as 2027 Referral Terms."
        name="label"
        autoComplete="off"
        defaultValue={state.values?.label}
        required
        problem={problems.label}
      />
      <Field
        label="Effective date"
        hint="Today or later. From this date, a Vendor must have accepted this version before its next Referral."
        name="effectiveOn"
        type="date"
        min={today}
        defaultValue={state.values?.effectiveOn ?? today}
        required
        problem={problems.effectiveOn}
      />
      <Field
        label="Referral Fee rate (%)"
        hint="The share of the Contract's first-year value the Vendor pays, such as 5 or 7.5."
        name="rate"
        inputMode="decimal"
        autoComplete="off"
        defaultValue={state.values?.rate}
        required
        problem={problems.rate}
      />
      <Field
        label="Terms document"
        hint="The terms as Vendors accept them, as a PDF of at most 50 MB."
        name="document"
        type="file"
        accept="application/pdf"
        required
        problem={problems.documentUploadId}
      />
      <CheckboxField
        label="Publish this version"
        hint="A published version can't be changed. A mistake is put right by publishing a new version."
        name="confirm"
        value="yes"
      />
      <SubmitButton>Publish the Referral Terms</SubmitButton>
    </form>
  );
}

export interface TermsChoice {
  id: string;
  label: string;
}

function AcceptanceFields({
  state,
  terms,
  today,
  current,
  fileHint,
  fileRequired,
}: {
  state: FormState;
  terms: readonly TermsChoice[];
  today: string;
  current?: { termsId: string; acceptedOn: string; signerName: string; signerTitle: string; method: string };
  fileHint: string;
  fileRequired: boolean;
}) {
  const value = (name: keyof NonNullable<typeof current>) => state.values?.[name] ?? current?.[name] ?? undefined;
  const problems = state.fieldProblems ?? {};
  return (
    <>
      <SelectField
        label="Referral Terms version"
        name="termsId"
        defaultValue={value("termsId") ?? terms[0]?.id}
        options={terms.map((version) => ({ value: version.id, label: version.label }))}
        required
        problem={problems.termsId}
      />
      <Field
        label="Date accepted"
        hint="The day the Vendor signed or replied."
        name="acceptedOn"
        type="date"
        max={today}
        defaultValue={value("acceptedOn")}
        required
        problem={problems.acceptedOn}
      />
      <Field
        label="Signer's name"
        hint="The person who accepted for the Vendor."
        name="signerName"
        autoComplete="off"
        defaultValue={value("signerName")}
        required
        problem={problems.signerName}
      />
      <Field
        label="Signer's title"
        name="signerTitle"
        autoComplete="off"
        defaultValue={value("signerTitle")}
        required
        problem={problems.signerTitle}
      />
      <SelectField
        label="How the Vendor accepted"
        name="method"
        defaultValue={value("method") ?? ""}
        options={METHOD_OPTIONS}
        required
        problem={problems.method}
      />
      <Field
        label={fileRequired ? "Signed copy" : "Signed copy (optional)"}
        hint={fileHint}
        name="file"
        type="file"
        accept="application/pdf,image/jpeg,image/png"
        required={fileRequired}
        problem={problems.fileUploadId}
      />
    </>
  );
}

const uploadOptions = {
  fileField: "file",
  uploadField: "fileUploadId",
  what: "The signed copy",
  begin: beginMercuriusUploadAction,
};

/** Records a Vendor's acceptance of a Referral Terms version (D-112). */
export function RecordAcceptanceForm({
  vendorId,
  terms,
  today,
}: {
  vendorId: string;
  terms: readonly TermsChoice[];
  today: string;
}) {
  const [state, action] = useActionState(
    (previous: FormState, form: FormData) =>
      withUploadedFile(form, uploadOptions, (sent) => recordAcceptanceAction(vendorId, previous, sent)),
    EMPTY,
  );
  return (
    <form action={action} aria-label="Record an acceptance" noValidate>
      <FormProblem message={state.problem} />
      <AcceptanceFields
        state={state}
        terms={terms}
        today={today}
        fileRequired
        fileHint="The signed terms, or the Vendor's e-mail saved as a PDF, or a scan or picture of it, of at most 50 MB."
      />
      <SubmitButton>Record the acceptance</SubmitButton>
    </form>
  );
}

/** Corrects an acceptance with a new entry and a reason; the mistaken entry stays (D-112). */
export function CorrectAcceptanceForm({
  vendorId,
  acceptance,
  terms,
  today,
}: {
  vendorId: string;
  acceptance: { id: string; termsId: string; acceptedOn: string; signerName: string; signerTitle: string; method: string };
  terms: readonly TermsChoice[];
  today: string;
}) {
  const [state, action] = useActionState(
    (previous: FormState, form: FormData) =>
      withUploadedFile(form, uploadOptions, (sent) => correctAcceptanceAction(vendorId, acceptance.id, previous, sent)),
    EMPTY,
  );
  return (
    <form action={action} aria-label="Correct this acceptance" noValidate>
      <FormProblem message={state.problem} />
      <AcceptanceFields
        state={state}
        terms={terms}
        today={today}
        current={acceptance}
        fileRequired={false}
        fileHint="Leave empty to keep the file already recorded."
      />
      <TextAreaField
        label="Reason for the correction"
        hint="What was wrong with the entry. It is kept with the correction."
        name="reason"
        rows={2}
        defaultValue={state.values?.reason}
        required
        problem={state.fieldProblems?.reason}
      />
      <SubmitButton>Record the correction</SubmitButton>
    </form>
  );
}
