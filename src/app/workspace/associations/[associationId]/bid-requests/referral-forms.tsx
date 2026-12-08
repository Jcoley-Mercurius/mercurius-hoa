"use client";

import { CheckboxField, Field, FormProblem, SavedStatus, SubmitButton, TextAreaField } from "@/components/form";
import { typed, useRoundedAction } from "../rounded-action";
import { makeReferralRequestAction, withdrawReferralRequestAction } from "./referral-actions";

/**
 * The Manager's Referral Request forms (D-102, D-103): asking Mercurius to refer
 * Marketplace Vendors, choosing which scope documents to share and giving the
 * community's ZIP; and withdrawing the request with a reason.
 */

export function MakeReferralRequestForm({
  associationId,
  bidRequestId,
  county,
  documents,
  lastCommunityZip,
}: {
  associationId: string;
  bidRequestId: string;
  county: string;
  documents: { id: string; title: string }[];
  /** The ZIP given on this Association's latest Referral Request, to start from. */
  lastCommunityZip: string | null;
}) {
  const [state, action] = useRoundedAction(makeReferralRequestAction.bind(null, associationId, bidRequestId));
  const ticked = (id: string) => (state.values ? state.values[`share-${id}`] === "on" : false);
  return (
    <form action={action} aria-label="Ask Mercurius to refer Vendors" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field
          label="The community's ZIP"
          hint={`Mercurius Staff see ${county} County and this ZIP, never a street address.`}
          name="communityZip"
          inputMode="numeric"
          autoComplete="off"
          className="max-w-xs [&_input]:w-40"
          defaultValue={typed(state, "communityZip", lastCommunityZip)}
          required
        />
        {documents.length > 0 && (
          <fieldset className="mb-6">
            <legend className="mb-3 font-semibold">Scope documents to share</legend>
            {documents.map((document) => (
              <CheckboxField
                key={document.id}
                label={`Share ${document.title}`}
                name={`share-${document.id}`}
                defaultChecked={ticked(document.id)}
              />
            ))}
            <p className="max-w-prose text-muted-foreground">Only the documents you tick are shared.</p>
          </fieldset>
        )}
      </div>
      <SubmitButton>Ask Mercurius to refer Vendors</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

export function WithdrawReferralRequestForm({ associationId, bidRequestId }: { associationId: string; bidRequestId: string }) {
  const [state, action] = useRoundedAction(withdrawReferralRequestAction.bind(null, associationId, bidRequestId));
  return (
    <form action={action} aria-label="Withdraw the Referral Request" noValidate>
      <FormProblem message={state.problem} />
      <TextAreaField
        key={state.round}
        label="Reason for withdrawing"
        hint="Sent to Mercurius Staff. Vendors already referred stay as Candidates; no new ones can be referred, and no new Referral Request can be made on this Bid Request."
        name="reason"
        rows={2}
        defaultValue={typed(state, "reason", null)}
        required
      />
      <SubmitButton>Withdraw the Referral Request</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}
