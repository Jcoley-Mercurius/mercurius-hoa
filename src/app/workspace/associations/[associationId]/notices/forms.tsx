"use client";

import { useActionState } from "react";

import { CheckboxField, Field, FormProblem, SavedStatus, SelectField, SubmitButton, TextAreaField } from "@/components/form";
import type { FormState } from "../act";
import {
  addAgendaItemAction,
  arrangeAgendaItemAction,
  createNoticeAction,
  discardNoticeChangesAction,
  editAgendaItemAction,
  publishNoticeAction,
  saveMeetingAction,
  setRelatedNoticeAction,
  withdrawNoticeAction,
} from "./actions";

/**
 * The Board Meeting Notice forms (D-075, D-081). Every input is uncontrolled:
 * after a problem each takes back what was typed, otherwise the saved value.
 */

const EMPTY: FormState = { problem: null };

function typed(state: FormState, name: string, saved: string | null | undefined): string {
  return state.values?.[name] ?? saved ?? "";
}

function DateAndTime({ state, meetingDate, startTime }: { state: FormState; meetingDate?: string; startTime?: string }) {
  return (
    <div className="flex flex-wrap gap-x-6">
      <Field
        label="Date"
        name="meetingDate"
        type="date"
        className="[&_input]:w-56"
        defaultValue={typed(state, "meetingDate", meetingDate)}
        required
      />
      <Field
        label="Start time"
        hint="In the Association's time zone."
        name="startTime"
        type="time"
        className="[&_input]:w-44"
        defaultValue={typed(state, "startTime", startTime)}
        required
      />
    </div>
  );
}

const PLACE_HINT = "The room and address, such as Heron Reach Clubhouse, 4410 Egret Run.";

export function NewNoticeForm({ associationId }: { associationId: string }) {
  const [state, action] = useActionState(createNoticeAction.bind(null, associationId), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <DateAndTime state={state} />
      <TextAreaField label="Place" hint={PLACE_HINT} name="place" rows={2} defaultValue={typed(state, "place", null)} required />
      <SubmitButton>Start a draft</SubmitButton>
    </form>
  );
}

export function MeetingForm({
  associationId,
  noticeId,
  meeting,
}: {
  associationId: string;
  noticeId: string;
  meeting: {
    meetingDate: string;
    startTime: string;
    place: string;
    remoteJoining: string | null;
    otherInformation: string | null;
    authorisingDirector: string | null;
  };
}) {
  const [state, action] = useActionState(saveMeetingAction.bind(null, associationId, noticeId), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <DateAndTime state={state} meetingDate={meeting.meetingDate} startTime={meeting.startTime} />
      <TextAreaField
        label="Place"
        hint={PLACE_HINT}
        name="place"
        rows={2}
        defaultValue={typed(state, "place", meeting.place)}
        required
      />
      <TextAreaField
        label="Remote-joining details (optional)"
        hint="How to join by video or telephone, if owners can."
        name="remoteJoining"
        rows={2}
        defaultValue={typed(state, "remoteJoining", meeting.remoteJoining)}
      />
      <TextAreaField
        label="Other information (optional)"
        name="otherInformation"
        rows={3}
        defaultValue={typed(state, "otherInformation", meeting.otherInformation)}
      />
      <Field
        label="Authorising director"
        hint="The director who authorised this Notice, typed as they sign. It is recorded with the publication and never shown on the website."
        name="authorisingDirector"
        autoComplete="off"
        defaultValue={typed(state, "authorisingDirector", meeting.authorisingDirector)}
      />
      <SubmitButton>Save meeting details</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

export interface AgendaItemView {
  id: string;
  position: number;
  title: string;
  description: string | null;
}

/** The draft's agenda, each item with its own controls, and a form to add one. */
export function AgendaEditor({
  associationId,
  noticeId,
  items,
}: {
  associationId: string;
  noticeId: string;
  items: AgendaItemView[];
}) {
  return (
    <>
      {items.length === 0 ? (
        <p className="mb-6">No items yet. A Notice needs at least one before it can be published.</p>
      ) : (
        <ol aria-label="Agenda Items" className="mb-8 space-y-4">
          {items.map((item, index) => (
            <AgendaItemRow
              key={item.id}
              associationId={associationId}
              noticeId={noticeId}
              item={item}
              first={index === 0}
              last={index === items.length - 1}
            />
          ))}
        </ol>
      )}
      <h3 id={`add-item-${noticeId}`} className="mb-3 text-xl font-semibold">
        Add an item
      </h3>
      <AddItemForm associationId={associationId} noticeId={noticeId} labelledBy={`add-item-${noticeId}`} />
    </>
  );
}

const ITEM_TITLE_HINT = "Say specifically what the Board will consider, such as “Pool resurfacing contract” rather than “New business”.";

function AddItemForm({
  associationId,
  noticeId,
  labelledBy,
}: {
  associationId: string;
  noticeId: string;
  labelledBy: string;
}) {
  const [state, action] = useActionState(addAgendaItemAction.bind(null, associationId, noticeId), EMPTY);
  return (
    // React resets the form after each item is added, so its fields are empty again.
    <form action={action} aria-labelledby={labelledBy} noValidate>
      <FormProblem message={state.problem} />
      <Field label="Title" hint={ITEM_TITLE_HINT} name="title" autoComplete="off" defaultValue={typed(state, "title", null)} required />
      <TextAreaField
        label="Description (optional)"
        name="description"
        rows={2}
        defaultValue={typed(state, "description", null)}
      />
      <SubmitButton>Add item</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

function AgendaItemRow({
  associationId,
  noticeId,
  item,
  first,
  last,
}: {
  associationId: string;
  noticeId: string;
  item: AgendaItemView;
  first: boolean;
  last: boolean;
}) {
  const [state, action] = useActionState(arrangeAgendaItemAction.bind(null, associationId, noticeId, item.id), EMPTY);
  // Each button's name says which item it acts on, starting with its visible text.
  const button = "rounded-md border-2 border-foreground/60 bg-white px-3 py-1 font-semibold";
  return (
    <li className="rounded-md border-2 border-border p-4">
      <FormProblem message={state.problem} />
      <p className="text-lg font-semibold">
        {item.position}. {item.title}
      </p>
      {item.description && <p className="mt-1 max-w-prose whitespace-pre-line">{item.description}</p>}
      <form action={action} className="mt-3 flex flex-wrap gap-3">
        {!first && (
          <button type="submit" name="operation" value="up" className={button} aria-label={`Move up: ${item.title}`}>
            Move up
          </button>
        )}
        {!last && (
          <button type="submit" name="operation" value="down" className={button} aria-label={`Move down: ${item.title}`}>
            Move down
          </button>
        )}
        <button type="submit" name="operation" value="remove" className={button} aria-label={`Remove: ${item.title}`}>
          Remove
        </button>
      </form>
      <details className="mt-3">
        <summary className="cursor-pointer underline underline-offset-4">
          Edit<span className="sr-only"> item {item.position}</span>
        </summary>
        <div className="mt-3">
          <EditItemForm associationId={associationId} noticeId={noticeId} item={item} />
        </div>
      </details>
    </li>
  );
}

function EditItemForm({ associationId, noticeId, item }: { associationId: string; noticeId: string; item: AgendaItemView }) {
  const [state, action] = useActionState(editAgendaItemAction.bind(null, associationId, noticeId, item.id), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <Field label="Title" hint={ITEM_TITLE_HINT} name="title" autoComplete="off" defaultValue={typed(state, "title", item.title)} required />
      <TextAreaField
        label="Description (optional)"
        name="description"
        rows={2}
        defaultValue={typed(state, "description", item.description)}
      />
      <SubmitButton>Save item</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/** Links a related Notice, such as the organisational Board Meeting after an annual Members' Meeting (D-075). */
export function RelatedNoticeForm({
  associationId,
  noticeId,
  relatedNoticeId,
  options,
}: {
  associationId: string;
  noticeId: string;
  relatedNoticeId: string | null;
  /** The Association's other Notices. */
  options: { value: string; label: string }[];
}) {
  const [state, action] = useActionState(setRelatedNoticeAction.bind(null, associationId, noticeId), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <SelectField
        label="Related Notice (optional)"
        hint="For example, the organisational Board Meeting after an annual Members' Meeting. The Notices Page links each to the other."
        name="relatedNoticeId"
        defaultValue={typed(state, "relatedNoticeId", relatedNoticeId)}
        options={[{ value: "", label: "None" }, ...options]}
      />
      <SubmitButton>Save related Notice</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/**
 * Publish (D-010, D-075, D-077), or publish a correction (D-081). A late Notice
 * shows its warning and needs it acknowledged; nothing else stands in the way.
 */
export function PublishForm({
  associationId,
  noticeId,
  lateDeadline,
  authorisingDirector,
  correction,
}: {
  associationId: string;
  noticeId: string;
  /** The missed deadline, formatted, if publishing now would be late. */
  lateDeadline: string | null;
  authorisingDirector: string | null;
  /**
   * For a published Notice: the version this would be and what it changes, such
   * as "place and agenda", or that the working copy matches the published version.
   */
  correction: { version: number; changes: string } | "nothing to publish" | null;
}) {
  const [state, action] = useActionState(publishNoticeAction.bind(null, associationId, noticeId), EMPTY);
  if (correction === "nothing to publish") {
    return (
      <>
        <p className="max-w-prose">Change the meeting, agenda or related Notice above to publish a correction.</p>
        <SavedStatus message={state.saved} />
      </>
    );
  }
  const director = authorisingDirector ? (
    <>
      <strong>{authorisingDirector}</strong> as the authorising director
    </>
  ) : (
    "the authorising director, whose name you type under Meeting"
  );
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      {lateDeadline && (
        <div className="mb-5 max-w-prose rounded-md bg-notice p-4 text-notice-foreground">
          <p>
            <strong>{correction ? "This correction is late." : "This Notice is late."}</strong> The calculated deadline
            was {lateDeadline}. You can still publish it. The warning stays on this Notice in the Workspace and never
            appears on the Notices Page.
          </p>
          <CheckboxField
            className="mt-4 mb-0"
            label={
              correction
                ? "I understand this correction is late, and I want to publish it"
                : "I understand this Notice is late, and I want to publish it"
            }
            name="acknowledgeLate"
          />
        </div>
      )}
      {correction ? (
        <p className="mb-5 max-w-prose">
          Publishing the correction makes it version {correction.version}, changing the {correction.changes}. The
          Notices Page shows it straight away as corrected, with every earlier version and its publish time. You are
          recorded as its publisher, with the time and {director}.
        </p>
      ) : (
        <p className="mb-5 max-w-prose">
          Publishing puts this Notice on the Notices Page straight away and records you as its publisher, the time, and{" "}
          {director}. After that it is no longer a draft: any change is published as a correction.
        </p>
      )}
      <SubmitButton>{correction ? "Publish correction" : "Publish Notice"}</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/** Puts the working copy back to the published version. */
export function DiscardChangesForm({ associationId, noticeId }: { associationId: string; noticeId: string }) {
  const [state, action] = useActionState(discardNoticeChangesAction.bind(null, associationId, noticeId), EMPTY);
  return (
    <form action={action} noValidate className="mt-4">
      <FormProblem message={state.problem} />
      <SubmitButton className="border-2 border-foreground/60 bg-white text-foreground">Discard changes</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/** Withdraws a published Notice, with the reason the Notices Page shows (D-011, D-081). */
export function WithdrawForm({ associationId, noticeId }: { associationId: string; noticeId: string }) {
  const [state, action] = useActionState(withdrawNoticeAction.bind(null, associationId, noticeId), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <TextAreaField
        label="Reason"
        hint="Shown on the Notices Page with the date, such as “The Board will meet on December 14 instead.”"
        name="reason"
        rows={2}
        defaultValue={typed(state, "reason", null)}
        required
      />
      <SubmitButton>Withdraw Notice</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}
