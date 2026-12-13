"use client";

import Link from "next/link";
import { useActionState, useState } from "react";

import { Field, FormProblem, RadioGroupField, SavedStatus, SelectField, SubmitButton, TextAreaField } from "@/components/form";
import {
  CANDIDATE_OUTCOME_NAMES,
  CANDIDATE_SOURCE_NAMES,
  COMPETITIVE_BIDS_ANSWERS,
  describeAmount,
  describeAnnualEquivalent,
} from "@/lib/bid-requests";
import { formatCalendarDate } from "@/lib/format";
import type { CandidateView, ScopeLineView } from "@/server/bid-requests/queries";
import type { CompetitiveBidsAnswer } from "@/server/db/schema.generated";
import type { FormState } from "../act";
import { EMPTY, typed, useRoundedAction } from "../rounded-action";
import { ReferralFacts } from "./referral-facts";
import {
  addCandidateAction,
  addScopeLineAction,
  arrangeScopeLineAction,
  editBidRequestAction,
  editScopeLineAction,
  markNotConsideredAction,
  openBidRequestAction,
  setCandidateOutcomeAction,
} from "./actions";

/**
 * The Bid Request forms (D-021, D-042, D-043, D-051, D-110). Every input is
 * uncontrolled: after a problem each takes back what was typed, otherwise the
 * saved value.
 */

const SECONDARY = "rounded-md border-2 border-foreground/60 bg-white px-3 py-1 font-semibold";

export interface SavedDetails {
  title: string;
  scope: string;
  bidDueOn: string;
  desiredStartOn: string | null;
  incumbentContractEndsOn: string | null;
  competitiveBidsRequired: CompetitiveBidsAnswer;
}

/**
 * A Bid Request's details and the Manager's answer to "competitive Bids
 * required?", with the competitive-bid figure beside it (D-042, D-263). Keyed on the action's round.
 */
export function DetailsFields({ state, saved, figure }: { state: FormState; saved?: SavedDetails; figure: string }) {
  return (
    <>
      <Field
        label="Title"
        hint="Name the work, such as “Common-area landscape maintenance, 2027”."
        name="title"
        autoComplete="off"
        className="[&_input]:max-w-xl"
        defaultValue={typed(state, "title", saved?.title)}
        required
      />
      <TextAreaField
        label="Scope"
        hint="What the work covers, in your own words. Vendors are asked to price this."
        name="scope"
        rows={4}
        defaultValue={typed(state, "scope", saved?.scope)}
        required
      />
      <div className="flex flex-wrap gap-x-6">
        <Field
          label="Bids due"
          hint="Advisory: a Bid that arrives later is still recorded, marked late."
          name="bidDueOn"
          type="date"
          className="max-w-xs [&_input]:w-56"
          defaultValue={typed(state, "bidDueOn", saved?.bidDueOn)}
          required
        />
        <Field
          label="Desired start (optional)"
          name="desiredStartOn"
          type="date"
          className="max-w-xs [&_input]:w-56"
          defaultValue={typed(state, "desiredStartOn", saved?.desiredStartOn)}
        />
        <Field
          label="Incumbent's contract ends (optional)"
          hint="When the Vendor doing the work now stops, if there is one."
          name="incumbentContractEndsOn"
          type="date"
          className="max-w-xs [&_input]:w-56"
          defaultValue={typed(state, "incumbentContractEndsOn", saved?.incumbentContractEndsOn)}
        />
      </div>
      <RadioGroupField
        legend="Competitive Bids required?"
        hint={figure}
        name="competitiveBidsRequired"
        options={COMPETITIVE_BIDS_ANSWERS}
        defaultValue={typed(state, "competitiveBidsRequired", saved?.competitiveBidsRequired)}
        required
      />
    </>
  );
}

export function OpenBidRequestForm({ associationId, figure }: { associationId: string; figure: string }) {
  const [state, action] = useRoundedAction(openBidRequestAction.bind(null, associationId));
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <DetailsFields state={state} figure={figure} />
        <TextAreaField
          label="Scope Lines"
          hint="One item of the scope per line, such as “Mowing, edging, blowing”. Each Bid is marked against every line. You can reword and reorder them while the Bid Request is Open."
          name="scopeLines"
          rows={8}
          defaultValue={typed(state, "scopeLines", null)}
          required
        />
      </div>
      <SubmitButton>Open Bid Request</SubmitButton>
    </form>
  );
}

export function EditDetailsForm({
  associationId,
  bidRequestId,
  saved,
  figure,
}: {
  associationId: string;
  bidRequestId: string;
  saved: SavedDetails;
  figure: string;
}) {
  const [state, action] = useRoundedAction(editBidRequestAction.bind(null, associationId, bidRequestId));
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <DetailsFields state={state} saved={saved} figure={figure} />
      </div>
      <SubmitButton>Save details</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Scope Lines (D-051)
// ---------------------------------------------------------------------------

export function ScopeLinesEditor({
  associationId,
  bidRequestId,
  lines,
}: {
  associationId: string;
  bidRequestId: string;
  lines: ScopeLineView[];
}) {
  return (
    <>
      <ol aria-label="Scope Lines" className="mb-8 space-y-3">
        {lines.map((line, index) => (
          <ScopeLineRow
            key={line.id}
            associationId={associationId}
            bidRequestId={bidRequestId}
            line={line}
            first={index === 0}
            last={index === lines.length - 1}
            only={lines.length === 1}
          />
        ))}
      </ol>
      <h3 id="add-scope-line" className="mb-3 text-xl font-semibold">
        Add a Scope Line
      </h3>
      <AddScopeLineForm associationId={associationId} bidRequestId={bidRequestId} />
    </>
  );
}

function ScopeLineRow({
  associationId,
  bidRequestId,
  line,
  first,
  last,
  only,
}: {
  associationId: string;
  bidRequestId: string;
  line: ScopeLineView;
  first: boolean;
  last: boolean;
  only: boolean;
}) {
  const [state, action] = useActionState(arrangeScopeLineAction.bind(null, associationId, bidRequestId, line.id), EMPTY);
  return (
    <li className="rounded-md border-2 border-border p-4">
      <FormProblem message={state.problem} />
      <p className="text-lg font-semibold">
        {line.position}. {line.description}
      </p>
      {/* Each button's name says which line it acts on, starting with its visible text. */}
      <form action={action} className="mt-3 flex flex-wrap gap-3">
        {!first && (
          <button type="submit" name="operation" value="up" className={SECONDARY} aria-label={`Move up: ${line.description}`}>
            Move up
          </button>
        )}
        {!last && (
          <button type="submit" name="operation" value="down" className={SECONDARY} aria-label={`Move down: ${line.description}`}>
            Move down
          </button>
        )}
        {!only && (
          <button type="submit" name="operation" value="remove" className={SECONDARY} aria-label={`Remove: ${line.description}`}>
            Remove
          </button>
        )}
      </form>
      <details className="mt-3">
        <summary className="cursor-pointer underline underline-offset-4">
          Reword<span className="sr-only"> Scope Line {line.position}</span>
        </summary>
        <div className="mt-3">
          <EditScopeLineForm associationId={associationId} bidRequestId={bidRequestId} line={line} />
        </div>
      </details>
    </li>
  );
}

function EditScopeLineForm({
  associationId,
  bidRequestId,
  line,
}: {
  associationId: string;
  bidRequestId: string;
  line: ScopeLineView;
}) {
  const [state, action] = useActionState(editScopeLineAction.bind(null, associationId, bidRequestId, line.id), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field
        label={`Scope Line ${line.position}`}
        name="description"
        autoComplete="off"
        className="[&_input]:max-w-xl"
        defaultValue={typed(state, "description", line.description)}
        required
      />
      <SubmitButton>Save Scope Line</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

function AddScopeLineForm({ associationId, bidRequestId }: { associationId: string; bidRequestId: string }) {
  const [state, action] = useRoundedAction(addScopeLineAction.bind(null, associationId, bidRequestId));
  return (
    <form action={action} aria-labelledby="add-scope-line" noValidate>
      <FormProblem message={state.problem} />
      <Field
        key={state.round}
        label="Scope Line"
        hint="Added at the end. Bids recorded before it show it as not stated until you mark them."
        name="description"
        autoComplete="off"
        className="[&_input]:max-w-xl"
        defaultValue={typed(state, "description", null)}
        required
      />
      <SubmitButton>Add Scope Line</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Candidates (D-021, D-043, D-110)
// ---------------------------------------------------------------------------

const MANUAL_OUTCOMES = (["awaiting", "declined", "no_response"] as const).map((value) => ({
  value,
  label: CANDIDATE_OUTCOME_NAMES[value],
}));

export function CandidateList({
  associationId,
  bidRequestId,
  candidates,
  open,
}: {
  associationId: string;
  bidRequestId: string;
  candidates: CandidateView[];
  /** Outcomes and Not considered marks change only while Open (D-044). */
  open: boolean;
}) {
  if (candidates.length === 0) return <p className="mb-8">No Candidates.</p>;
  return (
    <ul aria-label="Candidates" className="mb-8 space-y-4">
      {candidates.map((candidate) => (
        <CandidateRow
          key={candidate.id}
          associationId={associationId}
          bidRequestId={bidRequestId}
          candidate={candidate}
          open={open}
        />
      ))}
    </ul>
  );
}

function CandidateRow({
  associationId,
  bidRequestId,
  candidate,
  open,
}: {
  associationId: string;
  bidRequestId: string;
  candidate: CandidateView;
  open: boolean;
}) {
  const contact = [candidate.contactName, candidate.email, candidate.phone].filter(Boolean);
  return (
    <li className="rounded-md border-2 border-border p-4">
      <p className="text-lg font-semibold">{candidate.businessName}</p>
      <p>{CANDIDATE_SOURCE_NAMES[candidate.source]}</p>
      {candidate.referral && <ReferralFacts referral={candidate.referral} />}
      {contact.length > 0 && <p className="text-muted-foreground">{contact.join(" · ")}</p>}
      <p className="mt-2">
        Outcome: <strong>{CANDIDATE_OUTCOME_NAMES[candidate.outcome]}</strong>
        {candidate.declinedReason && <>: {candidate.declinedReason}</>}
      </p>
      {candidate.bid && <BidSummary bid={candidate.bid} />}
      <p className="mt-2">
        <Link
          href={`/associations/${associationId}/bid-requests/${bidRequestId}/candidates/${candidate.id}`}
          prefetch={false}
        >
          {candidate.bid
            ? `Bid from ${candidate.businessName}: versions and revisions`
            : open
              ? `Record a Bid from ${candidate.businessName}`
              : `${candidate.businessName}: no Bid recorded`}
        </Link>
      </p>
      {candidate.notConsidered && (
        <p className="mt-2 max-w-prose rounded-md bg-notice p-3 text-notice-foreground">
          <strong>Not considered:</strong> {candidate.notConsidered.reason}
          <span className="block">Left out of the Bid Comparison and the Bid List.</span>
        </p>
      )}
      {open && candidate.outcome !== "bid_received" && (
        <OutcomeForm associationId={associationId} bidRequestId={bidRequestId} candidate={candidate} />
      )}
      {open && !candidate.notConsidered && (
        <details className="mt-3">
          <summary className="cursor-pointer underline underline-offset-4">
            Mark Not considered<span className="sr-only"> for {candidate.businessName}</span>
          </summary>
          <div className="mt-3">
            <NotConsideredForm associationId={associationId} bidRequestId={bidRequestId} candidate={candidate} />
          </div>
        </details>
      )}
    </li>
  );
}

/** The latest version of a Candidate's Bid, in brief, with its flags (D-043, D-108). */
function BidSummary({ bid }: { bid: NonNullable<CandidateView["bid"]> }) {
  const { latest, versionCount } = bid;
  return (
    <div className="mt-2">
      <p>
        Bid: <strong>{describeAmount(latest.amountCents, latest.priceBasis)}</strong> (annual equivalent{" "}
        {describeAnnualEquivalent(latest.annualEquivalentCents)}), received {formatCalendarDate(latest.receivedOn)}
        {versionCount > 1 && `, version ${latest.version} of ${versionCount}`}
      </p>
      {latest.late && (
        <p className="mt-1 font-semibold">Late: received after the bid due date, and recorded all the same.</p>
      )}
      {latest.possibleDuplicateOf !== null && (
        <p className="mt-1 font-semibold">
          Possible duplicate: received the same day as version {latest.possibleDuplicateOf}.
        </p>
      )}
    </div>
  );
}

function OutcomeForm({
  associationId,
  bidRequestId,
  candidate,
}: {
  associationId: string;
  bidRequestId: string;
  candidate: CandidateView;
}) {
  const [state, action] = useRoundedAction(setCandidateOutcomeAction.bind(null, associationId, bidRequestId, candidate.id));
  return (
    <form action={action} noValidate className="mt-3">
      <FormProblem message={state.problem} />
      {/* Keyed so a saved outcome, or a problem, starts the fields again from what they should show. */}
      <OutcomeFields
        key={`${state.round}-${candidate.outcome}-${candidate.declinedReason ?? ""}`}
        businessName={candidate.businessName}
        outcome={typed(state, "outcome", candidate.outcome)}
        reason={typed(state, "reason", candidate.declinedReason)}
      />
      <SavedStatus message={state.saved} />
    </form>
  );
}

/** The outcome, and the reason the Vendor gave while Declined is chosen (D-242). */
function OutcomeFields({ businessName, outcome, reason }: { businessName: string; outcome: string; reason: string }) {
  const [chosen, setChosen] = useState(outcome);
  return (
    <>
      <div className="flex flex-wrap items-end gap-x-4">
        <SelectField
          label={`Outcome for ${businessName}`}
          hint="Bid received is set when its Bid is recorded."
          name="outcome"
          className="mb-0 [&_select]:w-56"
          defaultValue={outcome}
          onChange={(event) => setChosen(event.target.value)}
          options={MANUAL_OUTCOMES}
        />
        {chosen === "declined" && (
          <Field
            label="Reason the Vendor gave (optional)"
            hint="Such as “Fully booked for next year”. The Board sees it after “Declined”."
            name="reason"
            autoComplete="off"
            className="mb-0 mt-3"
            defaultValue={reason}
          />
        )}
        <SubmitButton className={`${SECONDARY} mt-3 py-2 text-base text-foreground`}>
          Save outcome<span className="sr-only"> for {businessName}</span>
        </SubmitButton>
      </div>
    </>
  );
}

function NotConsideredForm({
  associationId,
  bidRequestId,
  candidate,
}: {
  associationId: string;
  bidRequestId: string;
  candidate: CandidateView;
}) {
  const [state, action] = useActionState(markNotConsideredAction.bind(null, associationId, bidRequestId, candidate.id), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <TextAreaField
        label="Reason"
        hint="Why this Vendor won't be considered, such as “No workers' compensation cover”. It stays recorded here, and the Candidate is left out of the Bid Comparison and the Bid List."
        name="reason"
        rows={2}
        defaultValue={typed(state, "reason", null)}
        required
      />
      <SubmitButton>
        Mark Not considered<span className="sr-only"> for {candidate.businessName}</span>
      </SubmitButton>
    </form>
  );
}

export function AddCandidateForm({ associationId, bidRequestId }: { associationId: string; bidRequestId: string }) {
  const [state, action] = useRoundedAction(addCandidateAction.bind(null, associationId, bidRequestId));
  return (
    <form action={action} aria-labelledby="add-candidate" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <RadioGroupField
          legend="Where it came from"
          hint="Shown with the Candidate, including to the Board, so it's clear where every Vendor came from."
          name="source"
          options={[
            { value: "manager", label: "My own contacts" },
            { value: "incumbent", label: "The Incumbent, doing the work now" },
          ]}
          defaultValue={typed(state, "source", "manager")}
          required
        />
        <Field
          label="Business name"
          name="businessName"
          autoComplete="off"
          className="[&_input]:max-w-xl"
          defaultValue={typed(state, "businessName", null)}
          required
        />
        <Field
          label="Contact name (optional)"
          name="contactName"
          autoComplete="off"
          defaultValue={typed(state, "contactName", null)}
        />
        <Field
          label="E-mail address (optional)"
          name="email"
          type="email"
          autoComplete="off"
          defaultValue={typed(state, "email", null)}
        />
        <Field
          label="Telephone (optional)"
          name="phone"
          type="tel"
          autoComplete="off"
          className="[&_input]:w-64"
          defaultValue={typed(state, "phone", null)}
        />
      </div>
      <SubmitButton>Add Candidate</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}
