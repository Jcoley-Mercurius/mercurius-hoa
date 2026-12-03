"use client";

import { useActionState, useState } from "react";

import { AgendaStatements } from "@/components/agenda-statements";
import { CheckboxField, Field, FormProblem, SavedStatus, SelectField, SubmitButton, TextAreaField } from "@/components/form";
import { formatCalendarDate } from "@/lib/format";
import type { AgendaItemKind, ClosedSessionSubject } from "@/server/db/schema.generated";
import { MAX_FILE_BYTES } from "@/server/files/file-types";
import { petitionPlaceBy } from "@/server/notices/deadline";
import type { FormState } from "../act";
import {
  addAgendaItemAction,
  arrangeAgendaItemAction,
  attachAgendaDocumentAction,
  beginAgendaDocumentUploadAction,
  createNoticeAction,
  discardNoticeChangesAction,
  editAgendaItemAction,
  publishNoticeAction,
  removeAgendaDocumentAction,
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

/**
 * useActionState, plus a round that changes after every action. React resets a
 * form after its action, and a reset puts each select back to the option that
 * was its default when it mounted, not to what was typed. Fields keyed on the
 * round mount again with what was typed (after a problem) or saved (after a
 * save), so a choice that shows or hides other fields survives a problem.
 */
function useRoundedAction(action: (previous: FormState, form: FormData) => Promise<FormState>) {
  // The round travels in the action's own state, so the fields remount in the
  // same render that brings what was typed, never with the state before it.
  return useActionState(
    async (previous: FormState & { round: number }, form: FormData) => ({
      ...(await action(previous, form)),
      round: previous.round + 1,
    }),
    { ...EMPTY, round: 0 },
  );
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

/**
 * Regular or emergency, and an emergency's reason (D-078). The reason shows only
 * for an emergency, and is never on the Notices Page.
 */
function MeetingKindFields({ state, meetingKind, emergencyReason }: { state: FormState; meetingKind?: string; emergencyReason?: string | null }) {
  const [kind, setKind] = useState(typed(state, "meetingKind", meetingKind ?? "regular"));
  return (
    <>
      <SelectField
        label="Kind of meeting"
        hint="An emergency meeting has no notice deadline. The Notices Page labels it “Emergency meeting”."
        name="meetingKind"
        className="[&_select]:w-56"
        defaultValue={kind}
        onChange={(event) => setKind(event.target.value)}
        options={[
          { value: "regular", label: "Regular" },
          { value: "emergency", label: "Emergency" },
        ]}
      />
      {kind === "emergency" && (
        <TextAreaField
          label="Reason for the emergency"
          hint="Why the Board can't wait for the usual notice. It is kept here in the Workspace and never shown on the website."
          name="emergencyReason"
          rows={2}
          defaultValue={typed(state, "emergencyReason", emergencyReason)}
          required
        />
      )}
    </>
  );
}

export function NewNoticeForm({ associationId }: { associationId: string }) {
  const [state, action] = useRoundedAction(createNoticeAction.bind(null, associationId));
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <MeetingKindFields key={state.round} state={state} />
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
    meetingKind: string;
    emergencyReason: string | null;
  };
}) {
  const [state, action] = useRoundedAction(saveMeetingAction.bind(null, associationId, noticeId));
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <MeetingKindFields key={state.round} state={state} meetingKind={meeting.meetingKind} emergencyReason={meeting.emergencyReason} />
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
  kind: AgendaItemKind;
  closedSessionSubject: ClosedSessionSubject | null;
  assessment: "regular" | "special" | null;
  assessmentNature: string | null;
  parcelUseRuleChange: boolean;
  petitionReceivedOn: string | null;
  conflictDisclosure: string | null;
  documents: { id: string; title: string; fileId: string }[];
}

/** The draft's agenda, each item with its own controls, and a form to add one. */
export function AgendaEditor({
  associationId,
  noticeId,
  meetingDate,
  items,
}: {
  associationId: string;
  noticeId: string;
  /** The working copy's meeting date, to check a petition item's "place by" date against. */
  meetingDate: string;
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
              meetingDate={meetingDate}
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

const ITEM_TITLE_HINT =
  "Specifically identify the business the Board will consider, such as “Pool resurfacing contract with Bayside Pools” rather than “New business”.";

const DOCUMENT_HINT = `A PDF of at most ${MAX_FILE_BYTES / (1024 * 1024)} MB. Documents stay in the Workspace for now.`;

/**
 * Uploads the chosen document to a one-time address, then hands its upload id to
 * the action in place of the file. Returns a problem if the upload fails.
 */
async function withUploadedDocument(
  associationId: string,
  form: FormData,
  action: (form: FormData) => Promise<FormState>,
): Promise<FormState> {
  const file = form.get("documentFile");
  form.delete("documentFile");
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_FILE_BYTES) {
      return { problem: `The document must be at most ${MAX_FILE_BYTES / (1024 * 1024)} MB.`, values: valuesOf(form) };
    }
    const upload = await beginAgendaDocumentUploadAction(associationId);
    const response = await fetch(upload.url, {
      method: "PUT",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
    }).catch(() => null);
    if (!response?.ok) {
      return { problem: "The document didn't upload. Check your connection and try again.", values: valuesOf(form) };
    }
    form.set("documentUploadId", upload.uploadId);
  }
  return action(form);
}

function valuesOf(form: FormData): Record<string, string> {
  return Object.fromEntries([...form.entries()].map(([key, value]) => [key, String(value)]));
}

/** A document's title and file, for a conflict item's first contract or any later attachment. */
function DocumentFields({ state, required }: { state: FormState; required: boolean }) {
  return (
    <>
      <Field
        label="Document title"
        hint="Such as “Proposed contract with Gulf Coast Clean LLC”."
        name="documentTitle"
        autoComplete="off"
        defaultValue={typed(state, "documentTitle", null)}
        required={required}
      />
      <Field
        label="Document"
        hint={DOCUMENT_HINT}
        name="documentFile"
        type="file"
        accept="application/pdf"
        required={required}
      />
    </>
  );
}

/**
 * An item's title, description, kind and flags (D-076). Fields for another kind,
 * or a flag that isn't ticked, aren't shown, so they aren't sent. Its form keys
 * it on the action's round (see useRoundedAction).
 */
function ItemFields({
  state,
  item,
  onKind,
}: {
  state: FormState;
  item?: AgendaItemView;
  onKind?: (kind: string) => void;
}) {
  const saved = state.values;
  const [kind, setKind] = useState(typed(state, "kind", item?.kind ?? "business"));
  const [assessment, setAssessment] = useState(typed(state, "assessment", item?.assessment ?? ""));
  const [petition, setPetition] = useState(saved ? saved.ownerPetition === "on" : item?.petitionReceivedOn != null);
  const checked = (name: string, current: boolean | undefined) => (saved ? saved[name] === "on" : (current ?? false));
  return (
    <>
      <Field label="Title" hint={ITEM_TITLE_HINT} name="title" autoComplete="off" defaultValue={typed(state, "title", item?.title)} required />
      <SelectField
        label="Kind of item"
        name="kind"
        className="[&_select]:w-80"
        defaultValue={kind}
        onChange={(event) => {
          setKind(event.target.value);
          onKind?.(event.target.value);
        }}
        options={[
          { value: "business", label: "Business" },
          { value: "manager_conflict", label: "Manager conflict of interest" },
          { value: "closed_session", label: "Closed session" },
        ]}
      />
      <TextAreaField
        label={kind === "manager_conflict" ? "Description of the proposed activity" : "Description (optional)"}
        hint={
          kind === "manager_conflict"
            ? "Required: the Notice must describe the proposed activity (§ 468.4335(3))."
            : kind === "closed_session"
              ? "Name the subject without privileged detail. It is shown on the Notices Page."
              : undefined
        }
        name="description"
        rows={2}
        defaultValue={typed(state, "description", item?.description)}
        required={kind === "manager_conflict"}
      />
      {kind === "closed_session" && (
        <SelectField
          label="Closed session for"
          hint="The Board may meet without members other than directors for these (§ 720.303(2)(b)). The session is still noticed, with its subject named, and its documents are never posted."
          name="closedSessionSubject"
          className="[&_select]:w-xl"
          defaultValue={typed(state, "closedSessionSubject", item?.closedSessionSubject ?? "attorney_litigation")}
          options={[
            { value: "attorney_litigation", label: "Meeting the Association's attorney on proposed or pending litigation" },
            { value: "personnel", label: "Personnel matters" },
          ]}
        />
      )}
      {kind === "manager_conflict" && (
        <TextAreaField
          label="Conflict of interest disclosure"
          hint="Disclose the possible conflict, such as who holds the interest and what it is. It is printed on the Notice (§ 468.4335(3))."
          name="conflictDisclosure"
          rows={2}
          defaultValue={typed(state, "conflictDisclosure", item?.conflictDisclosure)}
          required
        />
      )}
      <fieldset className="mb-5 max-w-2xl rounded-md border-2 border-border p-4">
        <legend className="px-1 font-semibold">Flags</legend>
        <p className="mb-4 text-muted-foreground">
          A special assessment, a parcel-use rule change or an owner petition makes the notice period 14 days. The app
          works the deadline out from the flags.
        </p>
        <SelectField
          label="Assessment"
          name="assessment"
          className="[&_select]:w-80"
          defaultValue={assessment}
          onChange={(event) => setAssessment(event.target.value)}
          options={[
            { value: "", label: "None" },
            { value: "regular", label: "Regular assessment" },
            { value: "special", label: "Special assessment (14 days)" },
          ]}
        />
        {assessment !== "" && (
          <TextAreaField
            label="Nature of the assessment"
            hint="Printed on the Notice with a statement that assessments will be considered (§ 720.303(2)(c)2), such as “$1,250 per parcel to repair the north lake seawall”."
            name="assessmentNature"
            rows={2}
            defaultValue={typed(state, "assessmentNature", item?.assessmentNature)}
            required
          />
        )}
        <CheckboxField
          label="Parcel-use rule change (14 days)"
          hint="An amendment to rules regarding parcel use (§ 720.303(2)(c)2)."
          name="parcelUseRuleChange"
          defaultChecked={checked("parcelUseRuleChange", item?.parcelUseRuleChange)}
        />
        <CheckboxField
          label="Owner petition (14 days)"
          hint="Placed on the agenda because 20 percent of the voting interests petitioned the Board (§ 720.303(2)(d)). The Notice states each member's right to speak for 3 minutes."
          name="ownerPetition"
          defaultChecked={petition}
          onChange={(event) => setPetition(event.target.checked)}
        />
        {petition && (
          <Field
            label="Date the petition was received"
            hint="The item must be placed on an agenda within 60 days of it."
            name="petitionReceivedOn"
            type="date"
            className="mb-0 [&_input]:w-56"
            defaultValue={typed(state, "petitionReceivedOn", item?.petitionReceivedOn)}
            required
          />
        )}
      </fieldset>
    </>
  );
}

function AddItemForm({
  associationId,
  noticeId,
  labelledBy,
}: {
  associationId: string;
  noticeId: string;
  labelledBy: string;
}) {
  const [kind, setKind] = useState("business");
  const [state, action] = useRoundedAction(async (previous, form) => {
    const result = await withUploadedDocument(associationId, form, (prepared) =>
      addAgendaItemAction(associationId, noticeId, previous, prepared),
    );
    // Once an item is added, the next one starts afresh as business.
    if (!result.problem) setKind("business");
    return result;
  });
  return (
    <form action={action} aria-labelledby={labelledBy} noValidate>
      <FormProblem message={state.problem} />
      <ItemFields key={state.round} state={state} onKind={setKind} />
      {kind === "manager_conflict" && (
        <fieldset className="mb-5 max-w-2xl rounded-md border-2 border-border p-4">
          <legend className="px-1 font-semibold">Contracts and transactional documents</legend>
          <p className="mb-4 text-muted-foreground">
            The Notice must include a copy of every contract and transactional document for the proposed activity
            (§ 468.4335(3)). Attach the first one now and any others after adding the item.
          </p>
          <DocumentFields state={state} required />
        </fieldset>
      )}
      <SubmitButton>Add item</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

function AgendaItemRow({
  associationId,
  noticeId,
  meetingDate,
  item,
  first,
  last,
}: {
  associationId: string;
  noticeId: string;
  meetingDate: string;
  item: AgendaItemView;
  first: boolean;
  last: boolean;
}) {
  const [state, action] = useActionState(arrangeAgendaItemAction.bind(null, associationId, noticeId, item.id), EMPTY);
  // Each button's name says which item it acts on, starting with its visible text.
  const button = "rounded-md border-2 border-foreground/60 bg-white px-3 py-1 font-semibold";
  const placeBy = item.petitionReceivedOn && petitionPlaceBy(item.petitionReceivedOn);
  return (
    <li className="rounded-md border-2 border-border p-4">
      <FormProblem message={state.problem} />
      <p className="text-lg font-semibold">
        {item.position}. {item.title}
      </p>
      {item.description && <p className="mt-1 max-w-prose whitespace-pre-line">{item.description}</p>}
      <AgendaStatements item={{ ...item, ownerPetition: item.petitionReceivedOn !== null }} />
      {placeBy && (
        <p className={meetingDate > placeBy ? "mt-2 max-w-prose rounded-md bg-notice p-3 text-notice-foreground" : "mt-2 max-w-prose"}>
          Petition received {formatCalendarDate(item.petitionReceivedOn!)}. Place it on an agenda by{" "}
          <strong>{formatCalendarDate(placeBy)}</strong>, 60 days after receipt (§ 720.303(2)(d)).
          {meetingDate > placeBy && " This meeting is after that date."}
        </p>
      )}
      {item.kind === "manager_conflict" && (
        <p className="mt-2 max-w-prose">
          Approval requires an affirmative vote of two-thirds of all directors present (§ 468.4335(3)). The minutes
          record the vote; the app doesn&apos;t count it.
        </p>
      )}
      <ItemDocuments associationId={associationId} noticeId={noticeId} item={item} />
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

/** An item's documents, each with Remove, and a form to attach another (D-076). */
function ItemDocuments({ associationId, noticeId, item }: { associationId: string; noticeId: string; item: AgendaItemView }) {
  const [removal, remove] = useActionState(
    (_previous: FormState, form: FormData) =>
      removeAgendaDocumentAction(associationId, noticeId, item.id, String(form.get("documentId"))),
    EMPTY,
  );
  const [state, attach] = useActionState(
    (previous: FormState, form: FormData) =>
      withUploadedDocument(associationId, form, (prepared) =>
        attachAgendaDocumentAction(associationId, noticeId, item.id, previous, prepared),
      ),
    EMPTY,
  );
  const link = "rounded-md border-2 border-foreground/60 bg-white px-3 py-1 font-semibold";
  return (
    <div className="mt-3">
      <FormProblem message={removal.problem} />
      {item.documents.length > 0 && (
        <>
          <p className="font-semibold">Documents</p>
          <ul aria-label={`Documents: ${item.title}`} className="mt-1 space-y-2">
            {item.documents.map((document) => (
              <li key={document.id} className="flex flex-wrap items-center gap-3">
                <a href={`/associations/${associationId}/files/${document.fileId}`}>{document.title}</a>
                <form action={remove}>
                  <input type="hidden" name="documentId" value={document.id} />
                  <button type="submit" className={link} aria-label={`Remove document: ${document.title}`}>
                    Remove
                  </button>
                </form>
              </li>
            ))}
          </ul>
          <p className="mt-2 max-w-prose text-muted-foreground">
            {item.kind === "closed_session"
              ? "Documents on a closed-session item are never posted (L-24)."
              : "Documents stay in the Workspace for now; they are not on the Notices Page."}
          </p>
        </>
      )}
      <SavedStatus message={removal.saved} />
      <details className="mt-2">
        <summary className="cursor-pointer underline underline-offset-4">
          Attach a document<span className="sr-only"> to item {item.position}</span>
        </summary>
        <form action={attach} noValidate className="mt-3">
          <FormProblem message={state.problem} />
          <DocumentFields state={state} required />
          <SubmitButton>Attach document</SubmitButton>
          <SavedStatus message={state.saved} />
        </form>
      </details>
    </div>
  );
}

function EditItemForm({ associationId, noticeId, item }: { associationId: string; noticeId: string; item: AgendaItemView }) {
  const [state, action] = useRoundedAction(editAgendaItemAction.bind(null, associationId, noticeId, item.id));
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <ItemFields key={state.round} state={state} item={item} />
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
