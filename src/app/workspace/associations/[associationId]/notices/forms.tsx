"use client";

import { useActionState, useState } from "react";

import { AgendaStatements } from "@/components/agenda-statements";
import {
  CheckboxField,
  Field,
  FormProblem,
  RadioGroupField,
  SavedStatus,
  SelectField,
  SubmitButton,
  TextAreaField,
} from "@/components/form";
import { bidRequestItemTitle, OWNER_QUESTIONS_TITLE } from "@/lib/agenda";
import { BID_REQUEST_STATE_NAMES } from "@/lib/bid-requests";
import { formatCalendarDate, formatInstant } from "@/lib/format";
import type { Words } from "@/lib/words";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import type { BidRequestState, MeetingType, NoticeDuty } from "@/server/db/schema.generated";
import { DEFAULT_SHARE_LINK_EXPIRY, SHARE_LINK_EXPIRIES } from "@/server/board-packets/share-link";
import { MAX_FILE_BYTES } from "@/server/files/file-types";
import { petitionPlaceBy } from "@/server/notices/deadline";
import { placementRule, type SettingRule } from "@/server/notices/document-placement";
import type { NoticeAgendaDocument, NoticeAgendaItem } from "@/server/notices/queries";
import type { FormState } from "../act";
import { RedactionChecklist } from "../redaction-checklist";
import { withUploadedFile } from "@/components/upload-file";
import { EMPTY, typed, useRoundedAction } from "../rounded-action";
import {
  addAgendaItemAction,
  arrangeAgendaItemAction,
  attachAgendaDocumentAction,
  beginAffidavitUploadAction,
  beginAgendaDocumentUploadAction,
  beginPreviousWebsiteEvidenceUploadAction,
  beginRecordingUploadAction,
  createNoticeAction,
  createShareLinkAction,
  discardNoticeChangesAction,
  editAgendaItemAction,
  markNoticeDutyNotDoneAction,
  publishAgendaDocumentAction,
  produceBoardPacketAction,
  publishNoticeAction,
  publishNoticeRecordingAction,
  recordPreviousWebsitePostingAction,
  removeAgendaDocumentAction,
  replaceAgendaDocumentAction,
  saveMeetingAction,
  setAgendaDocumentPlacementAction,
  setRelatedNoticeAction,
  tickNoticeDutyAction,
  turnOffShareLinkAction,
  uploadNoticeAffidavitAction,
  withdrawNoticeAction,
  type ShareLinkFormState,
} from "./actions";

/**
 * The Board Meeting and Members' Meeting Notice forms (D-075, D-081). Every
 * input is uncontrolled: after a problem each takes back what was typed,
 * otherwise the saved value.
 */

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

/** A Notice another one can point to: the original of an adjourned meeting (D-077). */
export interface NoticeChoice {
  value: string;
  label: string;
}

/** What goes with each kind of meeting as the forms show it. */
interface KindValues {
  meetingKind?: string;
  emergencyReason?: string | null;
  purposes?: string | null;
  adjournedFromNoticeId?: string | null;
  announcedBeforeAdjournment?: boolean;
}

const KIND_CHOICES = {
  board_meeting: [
    { value: "regular", label: "Regular" },
    { value: "emergency", label: "Emergency" },
  ],
  members_meeting: [
    { value: "", label: "Choose the kind of meeting" },
    { value: "annual", label: "Annual" },
    { value: "special", label: "Special" },
    { value: "adjourned", label: "Adjourned (continuing an earlier meeting)" },
  ],
} as const satisfies Record<MeetingType, readonly { value: string; label: string }[]>;

/**
 * The kind of meeting and what goes with it. A Board Meeting is regular or an
 * emergency, with the emergency's reason (D-078). A Members' Meeting is annual,
 * special with its purposes (§ 720.306(4)), or adjourned, naming the original
 * meeting's Notice and whether the new meeting was announced (D-077). Fields for
 * another kind aren't shown, so they aren't sent.
 */
function MeetingKindFields({
  state,
  meetingType,
  values = {},
  originals,
  words,
}: {
  state: FormState;
  meetingType: MeetingType;
  values?: KindValues;
  words: Words;
  /** The Members' Meeting Notices an adjourned meeting may continue. */
  originals: NoticeChoice[];
}) {
  const [kind, setKind] = useState(
    typed(state, "meetingKind", values.meetingKind ?? (meetingType === "board_meeting" ? "regular" : "")),
  );
  const announced = state.values ? state.values.announcedBeforeAdjournment === "on" : (values.announcedBeforeAdjournment ?? false);
  return (
    <>
      <SelectField
        label="Kind of meeting"
        hint={
          meetingType === "board_meeting"
            ? "An emergency meeting has no notice deadline. The Notices Page labels it “Emergency meeting”."
            : "A special meeting's notice states its purposes. An adjourned meeting continues one that was adjourned to a new date, time or place."
        }
        name="meetingKind"
        defaultValue={kind}
        onChange={(event) => setKind(event.target.value)}
        options={[...KIND_CHOICES[meetingType]]}
      />
      {kind === "emergency" && (
        <TextAreaField
          label="Reason for the emergency"
          hint="Why the Board can't wait for the usual notice. It is kept here in the Workspace and never shown on the website."
          name="emergencyReason"
          rows={2}
          defaultValue={typed(state, "emergencyReason", values.emergencyReason)}
          required
        />
      )}
      {kind === "special" && (
        <TextAreaField
          label="Purposes of the special meeting"
          hint={
            words.chapter === "718"
              ? "Why the meeting is called. Printed on the Notice with its agenda. Needed to publish it."
              : "The notice of a special meeting must state the purpose or purposes for which it is called (§ 720.306(4)). Printed on the Notice. Needed to publish it."
          }
          name="purposes"
          rows={3}
          defaultValue={typed(state, "purposes", values.purposes)}
          required
        />
      )}
      {kind === "adjourned" && (
        <>
          {originals.length === 0 ? (
            <p className="mb-5 max-w-prose rounded-md border-2 border-border p-4">
              There is no other {words.membersMeeting} Notice yet. Enter the original meeting&apos;s Notice first, so this
              one can link to it.
            </p>
          ) : (
            <SelectField
              label="The meeting that was adjourned"
              hint="The Notice of the original meeting. The Notices Page links the two. Needed to publish it."
              name="adjournedFromNoticeId"
              defaultValue={typed(state, "adjournedFromNoticeId", values.adjournedFromNoticeId)}
              options={[{ value: "", label: "Choose the original meeting's Notice" }, ...originals]}
            />
          )}
          <CheckboxField
            label="The new date, time and place were announced before the meeting adjourned"
            hint={
              words.chapter === "718"
                ? "Then no further notice is needed (a working reading, L-46): you can still publish this Notice, and it has no deadline."
                : "Then no further notice is needed (§ 720.306(7)): you can still publish this Notice, and it has no deadline."
            }
            name="announcedBeforeAdjournment"
            defaultChecked={announced}
          />
        </>
      )}
    </>
  );
}

/**
 * Starts a draft: a Board Meeting or a Members' Meeting, with its kind, date,
 * time and place. The meeting type can't change afterwards.
 */
export function NewNoticeForm({
  associationId,
  originals,
  words,
}: {
  associationId: string;
  originals: NoticeChoice[];
  words: Words;
}) {
  const [state, action] = useRoundedAction(createNoticeAction.bind(null, associationId));
  const [meetingType, setMeetingType] = useState<MeetingType>(
    typed(state, "meetingType", "board_meeting") === "members_meeting" ? "members_meeting" : "board_meeting",
  );
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <SelectField
        label="Meeting"
        hint="Each meeting has its own Notice. The type can't be changed once the draft is started."
        name="meetingType"
        className="[&_select]:w-56"
        defaultValue={meetingType}
        onChange={(event) => setMeetingType(event.target.value === "members_meeting" ? "members_meeting" : "board_meeting")}
        options={[
          { value: "board_meeting", label: "Board Meeting" },
          { value: "members_meeting", label: words.membersMeeting },
        ]}
      />
      {/* Changing the type starts its kind afresh. */}
      <MeetingKindFields
        key={`${state.round}-${meetingType}`}
        state={state}
        meetingType={meetingType}
        originals={originals}
        words={words}
      />
      <DateAndTime state={state} />
      <TextAreaField label="Place" hint={PLACE_HINT} name="place" rows={2} defaultValue={typed(state, "place", null)} required />
      <SubmitButton>Start a draft</SubmitButton>
    </form>
  );
}

export function MeetingForm({
  associationId,
  noticeId,
  meetingType,
  originals,
  meeting,
  words,
}: {
  associationId: string;
  noticeId: string;
  meetingType: MeetingType;
  words: Words;
  /** The other Members' Meeting Notices, for an adjourned meeting's original. */
  originals: NoticeChoice[];
  meeting: KindValues & {
    meetingDate: string;
    startTime: string;
    place: string;
    videoConference: boolean;
    meetingLink: string | null;
    conferencePhone: string | null;
    remoteJoining: string | null;
    otherInformation: string | null;
    authorisingDirector: string | null;
  };
}) {
  const [state, action] = useRoundedAction(saveMeetingAction.bind(null, associationId, noticeId));
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <MeetingKindFields
        key={state.round}
        state={state}
        meetingType={meetingType}
        values={meeting}
        originals={originals}
        words={words}
      />
      <DateAndTime state={state} meetingDate={meeting.meetingDate} startTime={meeting.startTime} />
      <PlaceAndVideoConference key={`place-${state.round}`} state={state} meeting={meeting} words={words} />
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

/**
 * The place, and whether the meeting is held by video conference (D-265). Held
 * that way, the place is the physical address where owners attend in person,
 * and the meeting link and conference telephone number are asked for too: the
 * Notice can't be published until all three are given (D-272). A draft saves
 * without them.
 */
function PlaceAndVideoConference({
  state,
  meeting,
  words,
}: {
  state: FormState;
  meeting: { place: string; videoConference: boolean; meetingLink: string | null; conferencePhone: string | null };
  words: Words;
}) {
  const [videoConference, setVideoConference] = useState(
    state.values ? state.values.videoConference === "on" : meeting.videoConference,
  );
  return (
    <>
      <CheckboxField
        label="Held by video conference"
        hint={
          words.chapter === "718"
            ? "The Notice must say so and give the meeting link, a conference telephone number and the physical address where owners can attend in person (§ 718.112(2)(c)1.). The meeting is recorded, and the recording is Published to the Owner Area within 30 days."
            : "Check your governing documents permit meetings by video conference. The Notice must give the meeting link, a conference telephone number and the physical address where owners can attend in person. Publishing the recording afterwards is optional."
        }
        name="videoConference"
        defaultChecked={videoConference}
        onChange={(event) => setVideoConference(event.target.checked)}
      />
      <TextAreaField
        label={videoConference ? "Physical address" : "Place"}
        hint={videoConference ? "Where owners can attend the meeting in person: the room and address." : PLACE_HINT}
        name="place"
        rows={2}
        defaultValue={typed(state, "place", meeting.place)}
        required
      />
      {videoConference && (
        <>
          <Field
            label="Meeting link"
            hint="The web address owners use to join by video. Needed to publish."
            name="meetingLink"
            type="url"
            inputMode="url"
            autoComplete="off"
            defaultValue={typed(state, "meetingLink", meeting.meetingLink)}
          />
          <Field
            label="Conference telephone number"
            hint="The number owners call to join by telephone, with any meeting ID or passcode. Needed to publish."
            name="conferencePhone"
            autoComplete="off"
            defaultValue={typed(state, "conferencePhone", meeting.conferencePhone)}
          />
        </>
      )}
    </>
  );
}

export type AgendaItemView = NoticeAgendaItem;

/** A Bid Request a Bid Request item can name (D-076). */
export interface BidRequestChoice {
  id: string;
  title: string;
  state: BidRequestState;
}

/** What every item's controls need to know about the Notice and its Association. */
export interface AgendaContext {
  associationId: string;
  noticeId: string;
  meetingType: MeetingType;
  /** The working copy's meeting date, to check a petition item's "place by" date against. */
  meetingDate: string;
  timeZone: string;
  /** The Association's words for Parcel and Members' Meeting (D-257). */
  words: Words;
  /** The governing chapter, whose redaction checklist a document's Publish confirms (D-268). */
  chapter: GoverningChapter;
  /** Every Bid Request; an item may newly name only an Open or Bidding closed one. */
  bidRequests: BidRequestChoice[];
  /** The items on the Notice as published, or null while it is a draft. */
  publishedItemIds: string[] | null;
  siteLive: boolean;
  /** The Notice's authorising director, offered for a document's Publish. */
  authorisingDirector: string | null;
  /** A posted document's deadline if it were Published now (D-080); null in an emergency. */
  documentDeadline: { at: string; late: boolean } | null;
}

/** The draft's agenda, each item with its own controls, and a form to add one. */
export function AgendaEditor({ context, items }: { context: AgendaContext; items: AgendaItemView[] }) {
  const { noticeId } = context;
  return (
    <>
      {items.length === 0 ? (
        <p className="mb-6">No items yet. A Notice needs at least one before it can be published.</p>
      ) : (
        <ol aria-label="Agenda Items" className="mb-8 space-y-4">
          {items.map((item, index) => (
            <AgendaItemRow
              key={item.id}
              context={context}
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
      <AddItemForm context={context} labelledBy={`add-item-${noticeId}`} />
    </>
  );
}

const ITEM_TITLE_HINT =
  "Specifically identify the business the meeting will consider, such as “Pool resurfacing contract with Bayside Pools” rather than “New business”.";

const DOCUMENT_HINT = `A PDF of at most ${MAX_FILE_BYTES / (1024 * 1024)} MB.`;

/** Uploads the chosen document to a one-time address, then hands its upload id to the action. */
function withUploadedDocument(
  associationId: string,
  form: FormData,
  action: (form: FormData) => Promise<FormState>,
): Promise<FormState> {
  return withUploadedFile(
    form,
    {
      fileField: "documentFile",
      uploadField: "documentUploadId",
      what: "The document",
      begin: () => beginAgendaDocumentUploadAction(associationId),
    },
    action,
  );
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

const KIND_OPTIONS = {
  board_meeting: [
    { value: "business", label: "Business" },
    { value: "bid_request", label: "Bid Request: consider Bids and make a Selection" },
    { value: "manager_conflict", label: "Manager conflict of interest" },
    { value: "closed_session", label: "Closed session" },
  ],
  members_meeting: [
    { value: "business", label: "Business" },
    { value: "bid_request", label: "Bid Request: consider Bids and make a Selection" },
    { value: "governing_document_amendment", label: "Governing-document amendment" },
  ],
} as const satisfies Record<MeetingType, readonly { value: string; label: string }[]>;

/** The kinds an item may be: a condominium Board Meeting also offers Owner questions (D-274). */
function kindOptions(meetingType: MeetingType, chapter: GoverningChapter): { value: string; label: string }[] {
  const options: { value: string; label: string }[] = [...KIND_OPTIONS[meetingType]];
  if (chapter === "718" && meetingType === "board_meeting") {
    options.push({ value: "owner_questions", label: "Owner questions: Unit Owners ask questions of the Board" });
  }
  return options;
}

/**
 * An item's title, description, kind and flags (D-076). Fields for another kind,
 * or a flag that isn't ticked, aren't shown, so they aren't sent. Its form keys
 * it on the action's round (see useRoundedAction).
 */
function ItemFields({
  state,
  context,
  item,
  onKind,
}: {
  state: FormState;
  context: AgendaContext;
  item?: AgendaItemView;
  onKind?: (kind: string) => void;
}) {
  const saved = state.values;
  const [kind, setKind] = useState(typed(state, "kind", item?.kind ?? "business"));
  const [assessment, setAssessment] = useState(typed(state, "assessment", item?.assessment ?? ""));
  const [petition, setPetition] = useState(saved ? saved.ownerPetition === "on" : item?.petitionReceivedOn != null);
  const [bidRequestId, setBidRequestId] = useState(typed(state, "bidRequestId", item?.bidRequestId ?? ""));
  const checked = (name: string, current: boolean | undefined) => (saved ? saved[name] === "on" : (current ?? false));

  // An item may newly name an Open or Bidding closed Bid Request; it keeps the one it names.
  const bidRequestChoices = context.bidRequests.filter(
    (choice) => choice.state === "open" || choice.state === "bidding_closed" || choice.id === item?.bidRequestId,
  );
  // Choosing a Bid Request offers its default title, which stays editable (D-076).
  const chosen = kind === "bid_request" ? bidRequestChoices.find((choice) => choice.id === bidRequestId) : undefined;
  const suggestTitle = chosen && chosen.id !== item?.bidRequestId && !saved;
  return (
    <>
      <SelectField
        label="Kind of item"
        name="kind"
        defaultValue={kind}
        onChange={(event) => {
          setKind(event.target.value);
          onKind?.(event.target.value);
        }}
        options={kindOptions(context.meetingType, context.chapter)}
      />
      {kind === "bid_request" &&
        (bidRequestChoices.length === 0 ? (
          <p className="mb-5 max-w-prose rounded-md border-2 border-border p-4">
            There is no Open or Bidding closed Bid Request to put on the agenda.
          </p>
        ) : (
          <SelectField
            label="Bid Request"
            hint="An Open or Bidding closed Bid Request. Its section goes in the Board Packet."
            name="bidRequestId"
            defaultValue={bidRequestId}
            onChange={(event) => setBidRequestId(event.target.value)}
            options={[
              { value: "", label: "Choose a Bid Request" },
              ...bidRequestChoices.map((choice) => ({
                value: choice.id,
                label: `${choice.title} (${BID_REQUEST_STATE_NAMES[choice.state]})`,
              })),
            ]}
          />
        ))}
      <Field
        // A new choice of Bid Request mounts the title again with its default.
        key={suggestTitle ? chosen.id : "title"}
        label="Title"
        hint={
          kind === "bid_request"
            ? `${ITEM_TITLE_HINT} Left blank, it is “Consider Bids for … and make a Selection”.`
            : kind === "owner_questions"
              ? `${ITEM_TITLE_HINT} Left blank, it is “${OWNER_QUESTIONS_TITLE}”. At least four Board Meetings a year must give Unit Owners this opportunity (§ 718.112(2)(c)).`
              : ITEM_TITLE_HINT
        }
        name="title"
        autoComplete="off"
        defaultValue={suggestTitle ? bidRequestItemTitle(chosen.title) : typed(state, "title", item?.title)}
        required={kind !== "bid_request" && kind !== "owner_questions"}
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
          hint={
            context.chapter === "718"
              ? "The session is still noticed, with its subject named, and its documents are never posted."
              : "The Board may meet without members other than directors for these (§ 720.303(2)(b)). The session is still noticed, with its subject named, and its documents are never posted."
          }
          name="closedSessionSubject"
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
      {context.chapter === "718" ? (
        <CondominiumFlags
          context={context}
          item={item}
          state={state}
          assessment={assessment}
          setAssessment={setAssessment}
          petition={petition}
          setPetition={setPetition}
        />
      ) : (
        context.meetingType === "board_meeting" && (
      <fieldset className="mb-5 max-w-2xl rounded-md border-2 border-border p-4">
        <legend className="px-1 font-semibold">Flags</legend>
        <p className="mb-4 text-muted-foreground">
          A special assessment, a {context.words.parcel.toLowerCase()}-use rule change or an owner petition makes the
          notice period 14 days. The app works the deadline out from the flags.
        </p>
        <SelectField
          label="Assessment"
          name="assessment"
          className="[&_select]:max-w-80"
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
            hint={`Printed on the Notice with a statement that assessments will be considered (§ 720.303(2)(c)2), such as “$1,250 per ${context.words.parcel.toLowerCase()} to repair the north lake seawall”.`}
            name="assessmentNature"
            rows={2}
            defaultValue={typed(state, "assessmentNature", item?.assessmentNature)}
            required
          />
        )}
        <CheckboxField
          label={`${context.words.parcel}-use rule change (14 days)`}
          hint={`An amendment to rules regarding ${context.words.parcel.toLowerCase()} use (§ 720.303(2)(c)2).`}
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
        )
      )}
    </>
  );
}

/**
 * A condominium's flags (D-264, D-273). On a Board Meeting: the Assessment,
 * Unit-use rule change and Owner petition flags of § 718.112(2)(c)1., and the
 * Proposed annual budget. On a Unit Owners' Meeting: the Proposed annual budget
 * only.
 */
function CondominiumFlags({
  context,
  item,
  state,
  assessment,
  setAssessment,
  petition,
  setPetition,
}: {
  context: AgendaContext;
  item?: AgendaItemView;
  state: FormState;
  assessment: string;
  setAssessment: (value: string) => void;
  petition: boolean;
  setPetition: (value: boolean) => void;
}) {
  const saved = state.values;
  const checked = (name: string, current: boolean | undefined) => (saved ? saved[name] === "on" : (current ?? false));
  const board = context.meetingType === "board_meeting";
  return (
    <fieldset className="mb-5 max-w-2xl rounded-md border-2 border-border p-4">
      <legend className="px-1 font-semibold">Flags</legend>
      <p className="mb-4 text-muted-foreground">
        {board
          ? "A special assessment, a unit-use rule change or a proposed annual budget makes the notice period 14 days, with an affidavit. The app works the deadline and the notice duties out from the flags."
          : "A proposed annual budget adds the 14-day budget mailing to the notice duties."}
      </p>
      {board && (
        <>
          <SelectField
            label="Assessment"
            name="assessment"
            className="[&_select]:max-w-80"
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
              label="Estimated cost and purposes"
              hint="Printed on the Notice with a statement that assessments will be considered (§ 718.112(2)(c)3.), such as “$1,250 per unit to repair the parking garage”."
              name="assessmentNature"
              rows={2}
              defaultValue={typed(state, "assessmentNature", item?.assessmentNature)}
              required
            />
          )}
          <CheckboxField
            label="Unit-use rule change (14 days)"
            hint="An amendment to rules regarding unit use (§ 718.112(2)(c)1.)."
            name="parcelUseRuleChange"
            defaultChecked={checked("parcelUseRuleChange", item?.parcelUseRuleChange)}
          />
        </>
      )}
      <CheckboxField
        label="Proposed annual budget (14 days)"
        hint="The proposed annual budget will be considered. Deliver the notice and a copy of the proposed budget to every Unit Owner 14 days ahead, with an affidavit (§ 718.112(2)(e)1.)."
        name="proposedBudget"
        defaultChecked={checked("proposedBudget", item?.proposedBudget)}
      />
      {board && (
        <>
          <CheckboxField
            label="Owner petition"
            hint="Placed on the agenda because 20 percent of the voting interests petitioned the Board (§ 718.112(2)(c)1.). The meeting keeps its 48-hour notice."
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
        </>
      )}
    </fieldset>
  );
}

/** The documents an item kind is saved with: a conflict item's contracts, an amendment's full text. */
const FIRST_DOCUMENT = {
  manager_conflict: {
    legend: "Contracts and transactional documents",
    hint: "The Notice must include a copy of every contract and transactional document for the proposed activity (§ 468.4335(3)). Attach the first one now and any others after adding the item. They are always posted to the Owner Area.",
  },
  governing_document_amendment: {
    legend: "Full text of the amendment",
    hint: "The full text of the provision to be amended, with additions underlined and deletions struck through, or a “Substantial rewording” notation (§ 720.306(1)(e)). It is always posted to the Owner Area.",
  },
} as const;

/** A condominium's amendment hint names no Chapter 720 rule. */
const CONDOMINIUM_AMENDMENT_HINT = "The full text of the proposed amendment. It is always posted to the Owner Area.";

function AddItemForm({ context, labelledBy }: { context: AgendaContext; labelledBy: string }) {
  const { associationId, noticeId } = context;
  const [kind, setKind] = useState("business");
  const [state, action] = useRoundedAction(async (previous, form) => {
    const result = await withUploadedDocument(associationId, form, (prepared) =>
      addAgendaItemAction(associationId, noticeId, previous, prepared),
    );
    // Once an item is added, the next one starts afresh as business.
    if (!result.problem) setKind("business");
    return result;
  });
  const listed = kind in FIRST_DOCUMENT ? FIRST_DOCUMENT[kind as keyof typeof FIRST_DOCUMENT] : null;
  const first =
    listed && kind === "governing_document_amendment" && context.chapter === "718"
      ? { ...listed, hint: CONDOMINIUM_AMENDMENT_HINT }
      : listed;
  return (
    <form action={action} aria-labelledby={labelledBy} noValidate>
      <FormProblem message={state.problem} />
      <ItemFields key={state.round} state={state} context={context} onKind={setKind} />
      {first && (
        <fieldset className="mb-5 max-w-2xl rounded-md border-2 border-border p-4">
          <legend className="px-1 font-semibold">{first.legend}</legend>
          <p className="mb-4 text-muted-foreground">{first.hint}</p>
          <DocumentFields state={state} required />
        </fieldset>
      )}
      <SubmitButton>Add item</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

function AgendaItemRow({
  context,
  item,
  first,
  last,
}: {
  context: AgendaContext;
  item: AgendaItemView;
  first: boolean;
  last: boolean;
}) {
  const { associationId, noticeId, meetingDate } = context;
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
      <AgendaStatements item={{ ...item, ownerPetition: item.petitionReceivedOn !== null }} words={context.words} />
      {item.bidRequest && (
        <>
          <p className="mt-2">
            Bid Request:{" "}
            <a href={`/associations/${associationId}/bid-requests/${item.bidRequest.id}`}>{item.bidRequest.title}</a> (
            {BID_REQUEST_STATE_NAMES[item.bidRequest.state]}). Its section goes in the Board Packet.
          </p>
          {item.bidRequest.state === "cancelled" && (
            <p className="mt-2 max-w-prose rounded-md bg-notice p-3 text-notice-foreground">
              <strong>This Bid Request was Cancelled.</strong> The item stays on the agenda until you change it. Decide
              whether to correct the Notice; nothing on a published Notice changes by itself.
            </p>
          )}
        </>
      )}
      {placeBy && (
        <p className={meetingDate > placeBy ? "mt-2 max-w-prose rounded-md bg-notice p-3 text-notice-foreground" : "mt-2 max-w-prose"}>
          Petition received {formatCalendarDate(item.petitionReceivedOn!)}. Place it on an agenda by{" "}
          <strong>{formatCalendarDate(placeBy)}</strong>, 60 days after receipt (
          {context.chapter === "718" ? "§ 718.112(2)(c)1." : "§ 720.303(2)(d)"}).
          {meetingDate > placeBy && " This meeting is after that date."}
        </p>
      )}
      {item.kind === "manager_conflict" && (
        <p className="mt-2 max-w-prose">
          Approval requires an affirmative vote of two-thirds of all directors present (§ 468.4335(3)). The minutes
          record the vote; the app doesn&apos;t count it.
        </p>
      )}
      <ItemDocuments context={context} item={item} />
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
          <EditItemForm context={context} item={item} />
        </div>
      </details>
    </li>
  );
}

/** The two settings' boxes (D-080): a setting the item's rule fixes shows as fixed, and isn't sent. */
function PlacementFields({
  state,
  meetingType,
  rules,
  current,
  words,
}: {
  state: FormState;
  meetingType: MeetingType;
  words: Words;
  rules: { posted: SettingRule; inBoardPacket: SettingRule };
  current: { posted: boolean; inBoardPacket: boolean } | null;
}) {
  const box = (rule: SettingRule, name: "posted" | "inBoardPacket") => {
    if (typeof rule !== "object") return rule === "always";
    if (state.values) return state.values[name] === "on";
    return current ? current[name] : rule.byDefault;
  };
  const postedHint =
    rules.posted === "always"
      ? "Always posted: owners must be able to see this item's documents."
      : rules.posted === "never"
        ? "Never posted: a closed session's documents go in the Board Packet only (L-24)."
        : meetingType === "members_meeting"
          ? `Documents for a ${words.membersMeeting} are posted at least 7 days before it (${
              words.chapter === "718" ? "§ 718.111(12)(g)2.m" : "§ 720.303(4)(b)1.l"
            }).`
          : `Posted documents are listed under this meeting in the Owner Area, and the Notices Page says so. You post each one after the ${
              words.chapter === "718" ? "(c)5." : "(5)(g)"
            } checklist.`;
  return (
    <>
      <CheckboxField
        label="Post to the Owner Area"
        hint={postedHint}
        name="posted"
        defaultChecked={box(rules.posted, "posted")}
        disabled={typeof rules.posted !== "object"}
      />
      {rules.inBoardPacket !== "never" && (
        <CheckboxField
          label="Include in the Board Packet"
          hint={
            rules.inBoardPacket === "always"
              ? "Always in the Board Packet: it isn't posted anywhere else."
              : "For directors only. A Board Meeting document goes in the Board Packet, the Owner Area or both."
          }
          name="inBoardPacket"
          defaultChecked={box(rules.inBoardPacket, "inBoardPacket")}
          disabled={typeof rules.inBoardPacket !== "object"}
        />
      )}
    </>
  );
}

/** An item's documents, each with where it goes and its controls, and a form to attach another (D-080). */
function ItemDocuments({ context, item }: { context: AgendaContext; item: AgendaItemView }) {
  const { associationId, noticeId } = context;
  const [state, attach] = useRoundedAction((previous: FormState, form: FormData) =>
    withUploadedDocument(associationId, form, (prepared) =>
      attachAgendaDocumentAction(associationId, noticeId, item.id, previous, prepared),
    ),
  );
  // A new document follows the item's D-080 rule, as the server applies it.
  const rules = placementRule(context.meetingType, item.kind);
  return (
    <div className="mt-3">
      {item.documents.length > 0 && (
        <>
          <p className="font-semibold">Documents</p>
          <ul aria-label={`Documents: ${item.title}`} className="mt-1 space-y-3">
            {item.documents.map((document) => (
              <DocumentRow key={document.id} context={context} item={item} document={document} />
            ))}
          </ul>
        </>
      )}
      <details className="mt-2">
        <summary className="cursor-pointer underline underline-offset-4">
          Attach a document<span className="sr-only"> to item {item.position}</span>
        </summary>
        <form action={attach} aria-label={`Attach a document: ${item.title}`} noValidate className="mt-3">
          <FormProblem message={state.problem} />
          <div key={state.round}>
            <DocumentFields state={state} required />
            <PlacementFields state={state} meetingType={context.meetingType} rules={rules} current={null} words={context.words} />
          </div>
          <SubmitButton>Attach document</SubmitButton>
          <SavedStatus message={state.saved} />
        </form>
      </details>
    </div>
  );
}

/** Where a document goes and whether owners see it, in words. */
function documentStatus(context: AgendaContext, document: NoticeAgendaDocument): string {
  const latest = document.versions.at(-1)!;
  const shown = document.versions.findLast((version) => version.publication !== null);
  const at = (instant: Date) => formatInstant(instant, context.timeZone);
  const packet =
    document.rule.inBoardPacket === "never"
      ? ""
      : document.placement.inBoardPacket
        ? "In the Board Packet. "
        : "Not in the Board Packet. ";
  if (document.rule.posted === "never") return `${packet}Never posted: closed session.`;
  if (shown && shown.id === latest.id) {
    return `${packet}Posted to the Owner Area ${at(shown.publication!.publishedAt)}${shown.publication!.late ? ", late" : ""}.`;
  }
  if (shown) {
    return `${packet}Version ${latest.version} isn't posted yet: owners see version ${shown.version}, posted ${at(shown.publication!.publishedAt)}.`;
  }
  if (!document.placement.posted) return `${packet}Not posted: it stays out of the Owner Area unless you post it.`;
  return `${packet}To be posted to the Owner Area${context.documentDeadline ? ` by ${context.documentDeadline.at}` : ""}: not posted yet.`;
}

function DocumentRow({
  context,
  item,
  document,
}: {
  context: AgendaContext;
  item: AgendaItemView;
  document: NoticeAgendaDocument;
}) {
  const { associationId, noticeId } = context;
  const [removal, remove] = useActionState(
    () => removeAgendaDocumentAction(associationId, noticeId, item.id, document.id),
    EMPTY,
  );
  const latest = document.versions.at(-1)!;
  const choosable = typeof document.rule.posted === "object" || typeof document.rule.inBoardPacket === "object";
  const postable = document.rule.posted !== "never" && latest.publication === null;
  const button = "rounded-md border-2 border-foreground/60 bg-white px-3 py-1 font-semibold";
  return (
    <li className="rounded-md border border-border p-3">
      <FormProblem message={removal.problem} />
      <a href={`/associations/${associationId}/files/${document.fileId}`} className="font-semibold">
        {document.title}
      </a>
      {latest.version > 1 && <span> (version {latest.version})</span>}
      <p className="mt-1 max-w-prose">{documentStatus(context, document)}</p>
      {document.accessibilityWarning && document.placement.posted && (
        <p className="mt-2 max-w-prose rounded-md border-2 border-notice bg-notice/20 p-3">
          <span className="font-semibold">Accessibility: </span>
          {document.accessibilityWarning}
        </p>
      )}
      {postable && (
        <details className="mt-2">
          <summary className="cursor-pointer underline underline-offset-4">
            Post to the Owner Area<span className="sr-only">: {document.title}</span>
          </summary>
          <div className="mt-3">
            <PublishDocumentPanel context={context} item={item} document={document} />
          </div>
        </details>
      )}
      {choosable && (
        <details className="mt-2">
          <summary className="cursor-pointer underline underline-offset-4">
            Where it goes<span className="sr-only">: {document.title}</span>
          </summary>
          <div className="mt-3">
            <PlacementForm context={context} item={item} document={document} />
          </div>
        </details>
      )}
      <details className="mt-2">
        <summary className="cursor-pointer underline underline-offset-4">
          Replace<span className="sr-only">: {document.title}</span>
        </summary>
        <div className="mt-3">
          <ReplaceDocumentForm context={context} item={item} document={document} />
        </div>
      </details>
      <form action={remove} className="mt-3">
        <button type="submit" className={button} aria-label={`Remove document: ${document.title}`}>
          Remove
        </button>
        {document.versions.some((version) => version.publication) ? (
          <span className="ml-3 text-muted-foreground">Removing it takes it out of the Owner Area.</span>
        ) : null}
      </form>
      <SavedStatus message={removal.saved} />
    </li>
  );
}

function PlacementForm({ context, item, document }: { context: AgendaContext; item: AgendaItemView; document: NoticeAgendaDocument }) {
  const [state, action] = useRoundedAction(
    setAgendaDocumentPlacementAction.bind(null, context.associationId, context.noticeId, item.id, document.id),
  );
  return (
    <form action={action} aria-label={`Where it goes: ${document.title}`} noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <PlacementFields
          state={state}
          meetingType={context.meetingType}
          rules={document.rule}
          current={document.placement}
          words={context.words}
        />
      </div>
      <SubmitButton>Save where it goes</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

function ReplaceDocumentForm({
  context,
  item,
  document,
}: {
  context: AgendaContext;
  item: AgendaItemView;
  document: NoticeAgendaDocument;
}) {
  const { associationId, noticeId } = context;
  const [state, action] = useRoundedAction((previous: FormState, form: FormData) =>
    withUploadedDocument(associationId, form, (prepared) =>
      replaceAgendaDocumentAction(associationId, noticeId, item.id, document.id, previous, prepared),
    ),
  );
  return (
    <form action={action} aria-label={`Replace: ${document.title}`} noValidate>
      <FormProblem message={state.problem} />
      <p className="mb-4 max-w-prose text-muted-foreground">
        The new file becomes the next version. Every version is kept. If this document is posted, owners keep seeing the
        posted version until you post the new one.
      </p>
      <div key={state.round}>
        <Field
          label="New title (optional)"
          hint="Left blank, the title stays the same."
          name="documentTitle"
          autoComplete="off"
          defaultValue={typed(state, "documentTitle", null)}
        />
        <Field label="Document" hint={DOCUMENT_HINT} name="documentFile" type="file" accept="application/pdf" required />
      </div>
      <SubmitButton>Add new version</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/**
 * Posting a document's latest version (D-080, D-088): only once the Notice is
 * published with the item on it, on a live site, after the (5)(g) checklist,
 * with the authorising director and, when late, the warning acknowledged.
 */
function PublishDocumentPanel({
  context,
  item,
  document,
}: {
  context: AgendaContext;
  item: AgendaItemView;
  document: NoticeAgendaDocument;
}) {
  if (!context.siteLive) {
    return <p className="max-w-prose">The Public Site isn&apos;t live, so nothing can be posted until it is.</p>;
  }
  if (context.publishedItemIds === null) {
    return (
      <p className="max-w-prose">
        Publish the Notice first. A meeting&apos;s documents are listed under its Notice in the Owner Area.
      </p>
    );
  }
  if (!context.publishedItemIds.includes(item.id)) {
    return (
      <p className="max-w-prose">
        This item isn&apos;t on the Notice as published. Publish the correction that adds it, then post its documents.
      </p>
    );
  }
  return <PublishDocumentForm context={context} item={item} document={document} />;
}

function PublishDocumentForm({
  context,
  item,
  document,
}: {
  context: AgendaContext;
  item: AgendaItemView;
  document: NoticeAgendaDocument;
}) {
  const [state, action] = useRoundedAction(
    publishAgendaDocumentAction.bind(null, context.associationId, context.noticeId, item.id, document.id),
  );
  const deadline = context.documentDeadline;
  return (
    <form action={action} aria-label={`Post to the Owner Area: ${document.title}`} noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        {deadline?.late && (
          <div className="mb-5 max-w-prose rounded-md bg-notice p-4 text-notice-foreground">
            <p>
              <strong>Posting this document is late.</strong> Its calculated deadline was {deadline.at}. You can still
              post it. The warning stays here in the Workspace and owners never see it.
            </p>
            <CheckboxField
              className="mt-4 mb-0"
              label="I understand this document is late, and I want to post it"
              name="acknowledgeLate"
            />
          </div>
        )}
        <RedactionChecklist state={state} chapter={context.chapter} />
        <Field
          label="Authorising director"
          hint="The director who authorised posting it, typed as they sign. It is recorded with the Publish and never shown to owners."
          name="authorisingDirector"
          autoComplete="off"
          defaultValue={typed(state, "authorisingDirector", context.authorisingDirector)}
          required
        />
      </div>
      <p className="mb-5 max-w-prose">
        Posting puts this version under the meeting in the Owner Area straight away, with its own publish time, and the
        Notices Page says the item has documents. It doesn&apos;t change the Notice.
      </p>
      <SubmitButton>Post to the Owner Area</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

function EditItemForm({ context, item }: { context: AgendaContext; item: AgendaItemView }) {
  const [state, action] = useRoundedAction(editAgendaItemAction.bind(null, context.associationId, context.noticeId, item.id));
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <ItemFields key={state.round} state={state} context={context} item={item} />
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
  words,
}: {
  associationId: string;
  noticeId: string;
  relatedNoticeId: string | null;
  words: Words;
  /** The Association's other Notices. */
  options: { value: string; label: string }[];
}) {
  const [state, action] = useActionState(setRelatedNoticeAction.bind(null, associationId, noticeId), EMPTY);
  return (
    <form action={action} noValidate>
      <FormProblem message={state.problem} />
      <SelectField
        label="Related Notice (optional)"
        hint={`For example, the organisational Board Meeting after an annual ${words.membersMeeting}. The Notices Page links each to the other.`}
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

/** Produces the next Board Packet version; it takes a few seconds to print (D-054, D-055). */
export function ProduceBoardPacketForm({ associationId, noticeId, next }: { associationId: string; noticeId: string; next: number }) {
  const [state, action] = useActionState(produceBoardPacketAction.bind(null, associationId, noticeId), EMPTY);
  return (
    <form action={action} noValidate className="mt-4">
      <FormProblem message={state.problem} />
      <SubmitButton>{next === 1 ? "Produce the Board Packet" : `Produce version ${next}`}</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/**
 * Creates a share link to one Board Packet version (D-055, D-127), and shows
 * the link this once: only its token's hash is kept, so it can't be shown again.
 */
export function CreateShareLinkForm({
  associationId,
  boardPacketVersionId,
  version,
}: {
  associationId: string;
  boardPacketVersionId: string;
  version: number;
}) {
  const [state, action] = useActionState<ShareLinkFormState, FormData>(
    createShareLinkAction.bind(null, associationId, boardPacketVersionId),
    EMPTY,
  );
  return (
    <form action={action} noValidate className="mt-4">
      <FormProblem message={state.problem} />
      <RadioGroupField
        legend="The link expires"
        hint="It stops working at the end of that day. You can turn it off sooner."
        name="expiry"
        options={SHARE_LINK_EXPIRIES.map(({ expiry, label }) => ({ value: expiry, label }))}
        defaultValue={DEFAULT_SHARE_LINK_EXPIRY}
      />
      <SubmitButton>Create a share link to version {version}</SubmitButton>
      <SavedStatus message={state.saved} />
      {state.link && (
        <div className="mt-2 rounded-md border-2 border-foreground/60 p-4">
          <Field
            label={`Share link to version ${version}`}
            hint="Copy it now and send it to the directors. It is shown only this once: the app keeps no copy it can show again. If it is lost, turn it off and create another."
            value={state.link}
            readOnly
            onFocus={(event) => event.currentTarget.select()}
            className="mb-0"
          />
        </div>
      )}
    </form>
  );
}

/** Turns one share link off (D-055): it stops opening at once. */
export function TurnOffShareLinkForm({ associationId, shareLinkId }: { associationId: string; shareLinkId: string }) {
  const [state, action] = useActionState(turnOffShareLinkAction.bind(null, associationId, shareLinkId), EMPTY);
  return (
    <form
      action={action}
      noValidate
      onFocus={({ target }) => {
        // On a phone the button can be half out of the table's scroll box (#226), and the browser leaves it there.
        // By keyboard only: scrolling on a press would move the button from under the finger.
        if (target.matches(":focus-visible")) target.scrollIntoView({ block: "nearest", inline: "nearest" });
      }}
    >
      <FormProblem message={state.problem} />
      <SubmitButton>Turn off</SubmitButton>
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

/**
 * Uploads the signed notice affidavit (§ 720.306(5), L-15): an Official Record
 * kept here, never Published (D-092). Another upload becomes the next version.
 */
export function AffidavitForm({
  associationId,
  noticeId,
  replacing,
  condominium,
  today,
}: {
  associationId: string;
  noticeId: string;
  replacing: boolean;
  /** A condominium's affidavit is Published under Affidavits as it is uploaded (D-275). */
  condominium: { chapter: GoverningChapter; authorisingDirector: string | null } | null;
  today: string;
}) {
  const [state, action] = useRoundedAction((previous: FormState, form: FormData) =>
    withUploadedFile(
      form,
      {
        fileField: "affidavitFile",
        uploadField: "affidavitUploadId",
        what: "The affidavit",
        begin: () => beginAffidavitUploadAction(associationId),
      },
      (prepared) => uploadNoticeAffidavitAction(associationId, noticeId, previous, prepared),
    ),
  );
  return (
    <form action={action} aria-label="Upload the signed affidavit" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field
          label={replacing ? "Signed affidavit: a new version" : "Signed affidavit"}
          hint={
            condominium
              ? `${DOCUMENT_HINT} Published to the Owner Area under Affidavits as soon as it is uploaded (§ 718.111(12)(g)2.r).`
              : `${DOCUMENT_HINT} Kept here in the Workspace only. It is never posted to the Owner Area or the Notices Page.`
          }
          name="affidavitFile"
          type="file"
          accept="application/pdf"
          required
        />
        {condominium && (
          <>
            <Field
              label="Date signed"
              hint="The day the affidavit was signed. Owners see it as the document's date."
              name="signedOn"
              type="date"
              max={today}
              defaultValue={typed(state, "signedOn", "")}
              required
            />
            <RedactionChecklist state={state} chapter={condominium.chapter} />
            <Field
              label="Authorising director"
              hint="The director who authorised posting it, typed as they sign. It is recorded with the Publish and never shown to owners."
              name="authorisingDirector"
              autoComplete="off"
              defaultValue={typed(state, "authorisingDirector", condominium.authorisingDirector)}
              required
            />
          </>
        )}
      </div>
      <SubmitButton>
        {condominium
          ? replacing
            ? "Upload and publish new version"
            : "Upload and publish affidavit"
          : replacing
            ? "Upload new version"
            : "Upload affidavit"}
      </SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/**
 * Publishes the recording of a meeting held by video conference (D-265): a link
 * to it, or its file, with the chapter's redaction checklist and the
 * authorising director. A condominium's goes under Meeting recordings; a
 * Chapter 720 Association's, optional, under Other documents.
 */
export function RecordingForm({
  associationId,
  noticeId,
  chapter,
  authorisingDirector,
}: {
  associationId: string;
  noticeId: string;
  chapter: GoverningChapter;
  authorisingDirector: string | null;
}) {
  const [state, action] = useRoundedAction((previous: FormState, form: FormData) =>
    withUploadedFile(
      form,
      {
        fileField: "recordingFile",
        uploadField: "recordingUploadId",
        what: "The recording",
        begin: () => beginRecordingUploadAction(associationId),
      },
      (prepared) => publishNoticeRecordingAction(associationId, noticeId, previous, prepared),
    ),
  );
  return (
    <form action={action} aria-label="Publish the recording" noValidate>
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field
          label="Link to the recording"
          hint="Where owners watch it, such as on a video platform. Or upload its file below instead."
          name="recordingLink"
          type="url"
          inputMode="url"
          autoComplete="off"
          defaultValue={typed(state, "recordingLink", null)}
        />
        <Field
          label="Recording file"
          hint={`Or the recording itself: any file type, at most ${MAX_FILE_BYTES / (1024 * 1024)} MB. Give a link or a file, not both.`}
          name="recordingFile"
          type="file"
        />
        <RedactionChecklist state={state} chapter={chapter} />
        <Field
          label="Authorising director"
          hint="The director who authorised posting it, typed as they sign. It is recorded with the Publish and never shown to owners."
          name="authorisingDirector"
          autoComplete="off"
          defaultValue={typed(state, "authorisingDirector", authorisingDirector)}
          required
        />
      </div>
      <SubmitButton>Publish recording</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/**
 * Records when the meeting was first posted on the previous website, on the
 * Association's clock, with an optional screenshot or PDF as evidence (D-144).
 */
export function PreviousWebsitePostingForm({
  associationId,
  noticeId,
  correcting,
}: {
  associationId: string;
  noticeId: string;
  /** A record is already kept: this one becomes the next version. */
  correcting: boolean;
}) {
  const [state, action] = useRoundedAction((previous: FormState, form: FormData) =>
    withUploadedFile(
      form,
      {
        fileField: "evidenceFile",
        uploadField: "evidenceUploadId",
        what: "The evidence",
        begin: () => beginPreviousWebsiteEvidenceUploadAction(associationId),
      },
      (prepared) => recordPreviousWebsitePostingAction(associationId, noticeId, previous, prepared),
    ),
  );
  return (
    <form
      action={action}
      aria-label={correcting ? "Correct the earlier posting on the previous website" : "Record the earlier posting on the previous website"}
      noValidate
    >
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <div className="flex flex-wrap gap-x-6">
          <Field
            label="First posted on the previous website on"
            name="firstPostedOn"
            type="date"
            className="max-w-xs [&_input]:w-48"
            defaultValue={typed(state, "firstPostedOn", null)}
            required
          />
          <Field
            label="At"
            hint="On the Association's clock."
            name="firstPostedTime"
            type="time"
            className="max-w-xs [&_input]:w-36"
            defaultValue={typed(state, "firstPostedTime", null)}
            required
          />
        </div>
        <Field
          label="Evidence (optional)"
          hint="A screenshot or PDF of the Notice on the previous website. Kept here in the Workspace only. It is never posted to the Owner Area or the Notices Page."
          name="evidenceFile"
          type="file"
          accept="application/pdf,image/png,image/jpeg"
        />
      </div>
      <SubmitButton>{correcting ? "Record correction" : "Record earlier posting"}</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/** Ticks a notice duty "done on <date>" (D-079). */
export function TickNoticeDutyForm({
  associationId,
  noticeId,
  duty,
  label,
  today,
}: {
  associationId: string;
  noticeId: string;
  duty: NoticeDuty;
  /** What the line is, for the form's name. */
  label: string;
  /** YYYY-MM-DD, the default date. */
  today: string;
}) {
  const [state, action] = useRoundedAction(tickNoticeDutyAction.bind(null, associationId, noticeId, duty));
  return (
    <form action={action} aria-label={`Tick done: ${label}`} noValidate className="flex flex-wrap items-end gap-x-4">
      <FormProblem message={state.problem} />
      <div key={state.round}>
        <Field
          label="Done on"
          name="doneOn"
          type="date"
          className="mb-3 max-w-xs [&_input]:w-48"
          defaultValue={typed(state, "doneOn", today)}
          required
        />
      </div>
      <SubmitButton className="mb-3 px-4 py-2 text-base">Tick done</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}

/** Closes an overdue notice duty as Not done, with the reason (D-135). */
export function NoticeDutyNotDoneForm({
  associationId,
  noticeId,
  duty,
  label,
}: {
  associationId: string;
  noticeId: string;
  duty: NoticeDuty;
  label: string;
}) {
  const [state, action] = useActionState(markNoticeDutyNotDoneAction.bind(null, associationId, noticeId, duty), EMPTY);
  return (
    <form action={action} aria-label={`Not done: ${label}`} noValidate>
      <FormProblem message={state.problem} />
      <TextAreaField
        label="Why it wasn't done"
        hint="Kept here on the Notice as the record."
        name="reason"
        rows={2}
        defaultValue={typed(state, "reason", null)}
        required
      />
      <SubmitButton>Close as Not done</SubmitButton>
      <SavedStatus message={state.saved} />
    </form>
  );
}
