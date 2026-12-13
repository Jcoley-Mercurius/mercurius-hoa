"use client";

import { Field, FormProblem, SavedStatus, SubmitButton, TextAreaField } from "@/components/form";
import { typed, useRoundedAction } from "../rounded-action";
import { cancelBidRequestAction, closeBiddingAction, publishBidListAction, reopenBiddingAction } from "./actions";

/**
 * Closing, reopening and cancelling a Bid Request, and publishing its Bid List
 * (D-044, D-046). Each is an explicit Manager action, recorded with who took it;
 * reopening and cancelling need a reason, publishing the authorising director.
 */

export function CloseBiddingForm({
  associationId,
  bidRequestId,
  today,
}: {
  associationId: string;
  bidRequestId: string;
  /** Today on the Association's calendar: the close date the form starts from. */
  today: string;
}) {
  const [state, action] = useRoundedAction(closeBiddingAction.bind(null, associationId, bidRequestId));
  return (
    <form action={action} aria-label="Close bidding" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field
          label="Close date"
          hint="The day bidding closed. It can't be after today or before a Bid already recorded was received."
          name="closedOn"
          type="date"
          className="max-w-xs [&_input]:w-56"
          defaultValue={typed(state, "closedOn", today)}
          required
        />
        <Field
          label="Authorising director"
          hint="The director who authorised closing, typed as they sign. It is recorded with the close."
          name="authorisingDirector"
          autoComplete="off"
          defaultValue={typed(state, "authorisingDirector", null)}
          required
        />
      </div>
      <p className="mb-6 max-w-prose">
        Closing marks every Candidate still awaiting as no response, stops new Candidates and Bids, locks the Scope
        Lines and prepares the Bid List for you to publish. You can reopen bidding later, with a reason.
      </p>
      <SubmitButton>Close bidding</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

export function ReopenBiddingForm({ associationId, bidRequestId }: { associationId: string; bidRequestId: string }) {
  const [state, action] = useRoundedAction(reopenBiddingAction.bind(null, associationId, bidRequestId));
  return (
    <form action={action} aria-label="Reopen bidding" noValidate>
      <FormProblem message={state.problem} />
      <TextAreaField
        key={state.round}
        label="Reason for reopening"
        hint="Recorded with the reopening. The close and its Bid List stay on record; closing again prepares a new Bid List version."
        name="reason"
        rows={2}
        defaultValue={typed(state, "reason", null)}
        required
      />
      <SubmitButton>Reopen bidding</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

export function CancelBidRequestForm({
  associationId,
  bidRequestId,
  open,
}: {
  associationId: string;
  bidRequestId: string;
  /** Cancelling an Open Bid Request also closes bidding, as of today. */
  open: boolean;
}) {
  const [state, action] = useRoundedAction(cancelBidRequestAction.bind(null, associationId, bidRequestId));
  return (
    <form action={action} aria-label="Cancel this Bid Request" noValidate>
      <FormProblem message={state.problem} />
      <TextAreaField
        key={state.round}
        label="Reason for cancelling"
        hint={
          open
            ? "Cancelling closes bidding as of today. If Bids were received, a Bid List is still prepared for you to publish. A Cancelled Bid Request can't be reopened."
            : "The Bid List prepared at close stays ready for you to publish. A Cancelled Bid Request can't be reopened."
        }
        name="reason"
        rows={2}
        defaultValue={typed(state, "reason", null)}
        required
      />
      <SubmitButton>Cancel this Bid Request</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

export function PublishBidListForm({
  associationId,
  bidRequestId,
  bidListVersionId,
  version,
  correction,
  bidSummaries,
}: {
  associationId: string;
  bidRequestId: string;
  bidListVersionId: string;
  version: number;
  /** An earlier version is already in the Owner Area. */
  correction: boolean;
  /** A condominium's: the Vendors whose Bids get a Bid Summary (D-261, D-278); null for Chapter 720. */
  bidSummaries: string[] | null;
}) {
  const [state, action] = useRoundedAction(publishBidListAction.bind(null, associationId, bidRequestId, bidListVersionId));
  return (
    <form action={action} aria-label="Publish the Bid List" noValidate className="mt-6">
      <FormProblem message={state.problem} />
      <Field
        key={state.round}
        label="Authorising director"
        hint="The director who authorised publishing, typed as they sign. It is recorded with the Publish and never shown to owners."
        name="authorisingDirector"
        autoComplete="off"
        defaultValue={typed(state, "authorisingDirector", null)}
        required
      />
      <p className="mb-6 max-w-prose">
        {correction
          ? `Owners will see version ${version} in the Owner Area, marked corrected, with the earlier version below it.`
          : `Owners will see version ${version} in the Owner Area: each Vendor, amount and date received.`}{" "}
        It stays there for 12 months after bidding closed.
        {bidSummaries && (
          <>
            {" "}
            {bidSummaries.length === 0
              ? "No Bid on it is over $500, so it is published without Bid Summaries."
              : `A Bid Summary of each Bid over $500 is published with it, for ${bidSummaries.join(", ")}: the amount, term, start date, date received and the Scope Lines included and excluded, never the Bid itself or the Vendor's contact details.`}
          </>
        )}
      </p>
      <SubmitButton>Publish version {version}</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}
