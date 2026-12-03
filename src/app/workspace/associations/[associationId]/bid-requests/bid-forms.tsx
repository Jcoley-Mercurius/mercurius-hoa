"use client";

import { useActionState, useState } from "react";

import { Field, FormProblem, RadioGroupField, SavedStatus, SubmitButton, TextAreaField } from "@/components/form";
import {
  BID_CHANNELS,
  BID_STATEMENTS,
  describeAnnualEquivalent,
  GENERAL_LIABILITY_COVERS,
  PRICE_BASES,
  SCOPE_LINE_MARKS,
  WORKERS_COMP_COVERS,
} from "@/lib/bid-requests";
import { formatCalendarDate } from "@/lib/format";
import { parseDollars } from "@/lib/money";
import { annualEquivalentCents } from "@/server/bid-requests/bid-maths";
import type { BidVersionView, ScopeLineView } from "@/server/bid-requests/queries";
import type { PriceBasis } from "@/server/db/schema.generated";
import { MAX_FILE_BYTES } from "@/server/files/file-types";
import type { FormState } from "../act";
import { EMPTY, typed, useRoundedAction } from "../rounded-action";
import { withUploadedFile } from "../upload-file";
import { attachScopeDocumentAction, beginBidRequestUploadAction, recordBidAction } from "./actions";

/**
 * The one Bid form (D-052) and the scope document form (D-042). Files go from the
 * browser to a one-time address first (D-123). Every input is uncontrolled: after
 * a problem each takes back what was typed, otherwise the saved value; the file
 * is chosen again.
 */

const MEGABYTES = MAX_FILE_BYTES / (1024 * 1024);

/** "58800.00" for a saved amount, as typed into the amount box. */
const dollars = (cents: number | null | undefined) =>
  cents === null || cents === undefined ? null : (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);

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

function BidFields({
  state,
  latest,
  version,
  scopeLines,
  bidDueOn,
  businessName,
}: {
  state: FormState;
  latest: BidVersionView | null;
  version: number;
  scopeLines: ScopeLineView[];
  bidDueOn: string;
  businessName: string;
}) {
  const [amount, setAmount] = useState(typed(state, "amount", dollars(latest?.amountCents)));
  const [basis, setBasis] = useState(typed(state, "priceBasis", latest?.priceBasis ?? "per_year"));
  const annual = annualEquivalentCents(parseDollars(amount), basis as PriceBasis);
  const mark = (line: ScopeLineView) => latest?.marks.find((m) => m.scopeLineId === line.id);

  return (
    <>
      <fieldset className="mb-8">
        <legend className="mb-3 text-xl font-semibold">The Bid as received</legend>
        <Field
          label={version === 1 ? "Original file" : "Original file (optional)"}
          hint={
            version === 1
              ? `The Bid exactly as ${businessName} sent it: a PDF of at most ${MEGABYTES} MB. Scan a paper Bid to PDF.`
              : `Choose the revised Bid as sent, a PDF of at most ${MEGABYTES} MB, or leave it empty to keep version ${version - 1}'s file.`
          }
          name="bidFile"
          type="file"
          accept="application/pdf"
          required={version === 1}
        />
        {version > 1 && (
          <TextAreaField
            label="Why there's a new version"
            hint="Such as “Revised price after the walk-through” or “Corrects the term, which I misread”. Every earlier version is kept."
            name="reason"
            rows={2}
            defaultValue={typed(state, "reason", null)}
            required
          />
        )}
        <Field
          label="Date received"
          hint={`A Bid received after the due date, ${formatCalendarDate(bidDueOn)}, is recorded all the same and marked late.`}
          name="receivedOn"
          type="date"
          className="max-w-xs [&_input]:w-56"
          defaultValue={typed(state, "receivedOn", null)}
          required
        />
        <RadioGroupField
          legend="How it arrived"
          name="channel"
          options={BID_CHANNELS}
          defaultValue={typed(state, "channel", latest?.channel ?? "email")}
          required
        />
      </fieldset>

      <fieldset className="mb-8">
        <legend className="mb-3 text-xl font-semibold">Price and terms</legend>
        <Field
          label="Amount (dollars)"
          hint="Such as 58,800. Leave it empty only for a Bid of unit rates alone."
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          className="[&_input]:w-56"
          defaultValue={amount}
          onChange={(event) => setAmount(event.currentTarget.value)}
        />
        <div onChange={(event) => setBasis((event.target as HTMLInputElement).value)}>
          <RadioGroupField
            legend="Price basis"
            name="priceBasis"
            options={PRICE_BASES}
            defaultValue={basis}
            required
          />
        </div>
        <p className="mb-5">
          <span className="font-semibold">Annual equivalent: </span>
          <span data-testid="annual-equivalent">{describeAnnualEquivalent(annual)}</span>
          <span className="block text-muted-foreground">
            Worked out for comparison: a yearly price as it is, a monthly price times 12.
          </span>
        </p>
        <TextAreaField
          label="Price terms (optional)"
          hint="In the Vendor's words, such as “Billed monthly at $4,900”."
          name="priceTerms"
          rows={2}
          defaultValue={typed(state, "priceTerms", latest?.priceTerms)}
        />
        <div className="flex flex-wrap gap-x-6">
          <Field
            label="Term offered, in months (optional)"
            name="termMonths"
            inputMode="numeric"
            autoComplete="off"
            className="max-w-xs [&_input]:w-40"
            defaultValue={typed(state, "termMonths", latest?.termMonths?.toString())}
          />
          <Field
            label="Start date offered (optional)"
            name="startOn"
            type="date"
            className="max-w-xs [&_input]:w-56"
            defaultValue={typed(state, "startOn", latest?.startOn)}
          />
        </div>
        <RadioGroupField
          legend="May the Board cancel on 30 days' notice?"
          name="thirtyDayCancellation"
          options={BID_STATEMENTS}
          defaultValue={typed(state, "thirtyDayCancellation", latest?.thirtyDayCancellation ?? "not_stated")}
          required
        />
      </fieldset>

      <fieldset className="mb-8">
        <legend className="mb-3 text-xl font-semibold">Insurance</legend>
        <RadioGroupField
          legend="General liability"
          name="generalLiability"
          options={GENERAL_LIABILITY_COVERS}
          defaultValue={typed(state, "generalLiability", latest?.generalLiability ?? "not_provided")}
          required
        />
        <Field
          label="General liability expiry (optional)"
          hint="Only with a certificate on file."
          name="generalLiabilityExpiresOn"
          type="date"
          className="max-w-xs [&_input]:w-56"
          defaultValue={typed(state, "generalLiabilityExpiresOn", latest?.generalLiabilityExpiresOn)}
        />
        <RadioGroupField
          legend="Workers' compensation"
          name="workersComp"
          options={WORKERS_COMP_COVERS}
          defaultValue={typed(state, "workersComp", latest?.workersComp ?? "not_provided")}
          required
        />
        <Field
          label="Workers' compensation expiry (optional)"
          hint="Only with a certificate or an exemption on file."
          name="workersCompExpiresOn"
          type="date"
          className="max-w-xs [&_input]:w-56"
          defaultValue={typed(state, "workersCompExpiresOn", latest?.workersCompExpiresOn)}
        />
      </fieldset>

      <fieldset className="mb-8">
        <legend className="text-xl font-semibold">Scope Lines</legend>
        <p className="mb-4 mt-1 max-w-prose text-muted-foreground">
          Mark each line as the Bid states it. Not stated is never read as excluded. A note can go with Included, such
          as “up to $1,500 a year”; Extra cost needs the amount or rate, such as “$65 per hour”.
        </p>
        <ol className="space-y-4">
          {scopeLines.map((line) => (
            <li key={line.id} className="rounded-md border-2 border-border p-4">
              <RadioGroupField
                legend={`${line.position}. ${line.description}`}
                name={`mark:${line.id}`}
                options={SCOPE_LINE_MARKS}
                defaultValue={typed(state, `mark:${line.id}`, mark(line)?.mark ?? "not_stated")}
                className="mb-3"
              />
              <Field
                label={`Note or extra cost: ${line.description} (optional)`}
                name={`note:${line.id}`}
                autoComplete="off"
                className="mb-0 [&_input]:max-w-xl"
                defaultValue={typed(state, `note:${line.id}`, mark(line)?.note)}
              />
            </li>
          ))}
        </ol>
      </fieldset>

      <fieldset className="mb-8">
        <legend className="mb-3 text-xl font-semibold">In the Bid&apos;s own words</legend>
        <TextAreaField
          label="Beyond the scope (optional)"
          hint="How the Bid differs from the scope, and anything it adds."
          name="beyondScope"
          rows={3}
          defaultValue={typed(state, "beyondScope", latest?.beyondScope)}
        />
        <TextAreaField
          label="Other exclusions (optional)"
          hint="Anything excluded that isn't one of the Scope Lines."
          name="otherExclusions"
          rows={3}
          defaultValue={typed(state, "otherExclusions", latest?.otherExclusions)}
        />
        <TextAreaField
          label="Licences and certifications stated (optional)"
          hint="As the Vendor states them. The app doesn't verify licences."
          name="licencesStated"
          rows={2}
          defaultValue={typed(state, "licencesStated", latest?.licencesStated)}
        />
        <TextAreaField
          label="Your note (optional)"
          hint="Labelled with your name, and always included in the Board Packet."
          name="managerNote"
          rows={3}
          defaultValue={typed(state, "managerNote", latest?.managerNote)}
        />
      </fieldset>
    </>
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
