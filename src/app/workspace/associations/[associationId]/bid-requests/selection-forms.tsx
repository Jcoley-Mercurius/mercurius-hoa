"use client";

import { useState } from "react";

import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { CheckboxField, Field, FormProblem, RadioGroupField, SavedStatus, SubmitButton, TextAreaField } from "@/components/form";
import { formatDollars } from "@/lib/money";
import type { FormState } from "../act";
import { attachSignedContractAction, beginContractUploadAction } from "../contracts/actions";
import { DetailFields, SignedFileField } from "../contracts/forms";
import { typed, useRoundedAction } from "../rounded-action";
import { withUploadedFile } from "@/components/upload-file";
import { recordSelectionAction, undoSelectionAction } from "./actions";

/**
 * The Board's Selection and its signed Contract (D-012, D-045, D-047, D-082,
 * D-149): record the Selection, undo a failed one with a reason, and attach the
 * signed Contract. The app records what the Board chose; it never tallies votes
 * or asks why the lowest Bid was not chosen.
 */

/** A Candidate with a Bid, as the Selection form offers it. */
export interface SelectableCandidate {
  id: string;
  /** "Gulfline Grounds LLC: $58,800 per year" */
  label: string;
}

/** A Board Meeting whose Notice carries this Bid Request (D-082). */
export interface MeetingChoice {
  noticeId: string;
  /** "Board Meeting, Monday, December 14, 2026, 6:30 PM" */
  label: string;
}

export function RecordSelectionForm({
  associationId,
  bidRequestId,
  candidates,
  meetings,
  open,
}: {
  associationId: string;
  bidRequestId: string;
  candidates: readonly SelectableCandidate[];
  meetings: readonly MeetingChoice[];
  /** Bidding is still Open: recording closes it in the same step (D-045). */
  open: boolean;
}) {
  const [state, action] = useRoundedAction(recordSelectionAction.bind(null, associationId, bidRequestId));
  const options = [
    ...meetings.map((meeting) => ({ value: `notice:${meeting.noticeId}`, label: meeting.label })),
    { value: "typed", label: meetings.length > 0 ? "Another date" : "Type the meeting date" },
  ];
  const initialMeeting = typed(state, "meeting", meetings.length > 0 ? null : "typed");
  const [meeting, setMeeting] = useState(initialMeeting);

  return (
    <form action={action} aria-label="Record the Selection" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <RadioGroupField
          legend="Candidate the Board selected"
          hint="Only a Candidate with a Bid can be selected. It need not be the lowest Bid. Choosing one marked Not considered is recorded with a warning."
          name="candidateId"
          options={candidates.map((candidate) => ({ value: candidate.id, label: candidate.label }))}
          defaultValue={typed(state, "candidateId", null)}
          className="[&>div]:flex-col"
          required
        />
        <RadioGroupField
          legend="Meeting"
          hint={
            meetings.length > 0
              ? "The Board Meetings whose Notice carries this Bid Request on its agenda. The Selection follows the Notice if it is corrected."
              : "No published Board Meeting Notice carries this Bid Request on its agenda, so type the meeting date."
          }
          name="meeting"
          options={options}
          defaultValue={initialMeeting}
          className="[&>div]:flex-col"
          onChange={setMeeting}
          required
        />
        {meeting === "typed" && (
          <Field
            label="Meeting date"
            hint="The day the Board made the Selection. A date after today is recorded with a warning."
            name="meetingOn"
            type="date"
            className="max-w-xs [&_input]:w-56"
            defaultValue={typed(state, "meetingOn", null)}
            required
          />
        )}
        <Field
          label="First-year Contract value"
          hint="In dollars, such as 58,800: what the Contract will be worth in its first year, which may differ from the Bid if the Board negotiated. Owners never see it."
          name="firstYearValue"
          inputMode="decimal"
          autoComplete="off"
          className="[&_input]:w-64"
          defaultValue={typed(state, "firstYearValue", null)}
          required
        />
        {open && (
          <fieldset className="mb-5 max-w-prose rounded-md bg-notice p-4 text-notice-foreground">
            <legend className="sr-only">Close bidding</legend>
            <p className="mb-3 font-semibold">Bidding is still open. A Selection needs bidding closed.</p>
            <CheckboxField
              label="Close bidding as of the meeting date"
              hint="Or as of today, if the meeting is still to come. Every Candidate still awaiting becomes no response, and the Bid List is prepared for you to publish."
              name="closeBidding"
              defaultChecked={typed(state, "closeBidding", null) === "on"}
            />
            <Field
              label="Authorising director"
              hint="The director who authorised closing bidding, typed as they sign. It is recorded with the close."
              name="authorisingDirector"
              autoComplete="off"
              defaultValue={typed(state, "authorisingDirector", null)}
            />
          </fieldset>
        )}
      </div>
      <SubmitButton>Record the Selection</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

export function UndoSelectionForm({ associationId, bidRequestId }: { associationId: string; bidRequestId: string }) {
  const [state, action] = useRoundedAction(undoSelectionAction.bind(null, associationId, bidRequestId));
  return (
    <form action={action} aria-label="Undo the Selection" noValidate>
      <FormProblem message={state.problem} />
      <TextAreaField
        key={state.round}
        label="Reason for undoing the Selection"
        hint="For a Selection whose Contract won't be signed. The Bid Request goes back to Bidding closed, and this Selection stays in its history."
        name="reason"
        rows={2}
        defaultValue={typed(state, "reason", null)}
        required
      />
      <SubmitButton>Undo the Selection</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/** Attaches the signed Contract, starting from what the Selection says (D-047). */
export function AttachContractForm({
  associationId,
  bidRequestId,
  chapter,
  party,
  subject,
  firstYearValueCents,
}: {
  associationId: string;
  bidRequestId: string;
  /** The governing chapter, which names the Contract's flags (D-266). */
  chapter: GoverningChapter;
  /** The selected Vendor. */
  party: string;
  /** The Bid Request's title. */
  subject: string;
  /** The Selection's first-year value. */
  firstYearValueCents: number;
}) {
  const [state, action] = useRoundedAction((previous: FormState, form: FormData) =>
    withUploadedFile(
      form,
      {
        fileField: "signedFile",
        uploadField: "signedUploadId",
        what: "The signed contract",
        begin: () => beginContractUploadAction(associationId),
      },
      (sent) => attachSignedContractAction(associationId, bidRequestId, previous, sent),
    ),
  );
  return (
    <form action={action} aria-label="Attach the signed Contract" noValidate>
      <FormProblem message={state.problem} />
      <p className="mb-5 max-w-prose">
        It starts from the Selection: {party}, and a first-year value of {formatDollars(firstYearValueCents)}. Change
        anything the signed Contract says differently.
      </p>
      <div key={state.round}>
        <DetailFields state={state} chapter={chapter} saved={{ party, subject, firstYearValueCents }} valueRequired />
        <SignedFileField />
      </div>
      <p className="mb-6 max-w-prose">
        Attaching it makes this Bid Request Contracted, which can&apos;t be undone. The Contract appears on the owners&apos;
        list of current contracts from its start date to its end date. Its document is published only if you choose to.
      </p>
      <SubmitButton>Attach the signed Contract</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}
