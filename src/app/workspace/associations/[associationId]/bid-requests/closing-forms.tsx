"use client";

import { Field, FormProblem, SavedStatus, SubmitButton, TextAreaField } from "@/components/form";
import { typed, useRoundedAction } from "../rounded-action";
import { cancelBidRequestAction, closeBiddingAction, reopenBiddingAction } from "./actions";

/**
 * Closing, reopening and cancelling a Bid Request (D-044, D-046). Each is an
 * explicit Manager action, recorded with who took it; reopening and cancelling
 * need a reason.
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
