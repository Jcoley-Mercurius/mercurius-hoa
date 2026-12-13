import { randomUUID } from "node:crypto";

import { bidRequestItemTitle, OWNER_QUESTIONS_TITLE } from "@/lib/agenda";
import { BID_REQUEST_STATE_NAMES } from "@/lib/bid-requests";
import { formatInstant } from "@/lib/format";
import { meetingName, meetingWhen } from "@/lib/meetings";
import type { Words } from "@/lib/words";
import {
  publishConditions,
  publishMeetingRecording,
  publishNoticeAffidavit,
} from "@/server/association-documents/commands";
import { withChapter } from "@/server/associations/governing-chapter";
import { siteStatus } from "@/server/associations/site-status";
import { associationWords } from "@/server/associations/words";
import { localDate, localInstant } from "@/server/clock/calendar";
import { CommandRefused, defineCommand, type CommandContext } from "@/server/commands/command";
import { isCalendarDate, isClockTime, optionalLink, optionalText, requiredText } from "@/server/commands/fields";
import type { Tx } from "@/server/db/database";
import type { AgendaItemKind, ClosedSessionSubject, Json, MeetingType } from "@/server/db/schema.generated";
import { FileRefused, MAX_FILE_BYTES, type StoredFile } from "@/server/files/file-store";
import { checkPdfAccessibility, type PdfAccessibility } from "@/server/files/pdf-accessibility";
import { neverPublishedRefusal } from "@/server/owner-area/never-published";
import { isShown } from "@/server/owner-area/visibility";
import { ownerQuestionsWarningFor } from "./owner-questions";
import { firstPostedOnPreviousWebsite, previousWebsitePostings } from "./previous-website";
import {
  AGENDA_ITEM_FIELDS,
  agendaDocuments,
  agendaItemFields,
  changedParts,
  latestPublished,
  publishedVersions,
  withdrawals,
  workingContent,
  type AgendaEntry,
  type AgendaItemFields,
} from "./content";
import { deadlineOf, meetingDocumentDeadline, type BoardMeetingKind, type MembersMeetingKind } from "./deadline";
import {
  documentRequired,
  flagsProblem,
  isChosen,
  kindProblem,
  placement,
  placementProblem,
  placementRule,
  type PlacementChoice,
} from "./document-placement";

/**
 * Drafting, publishing, correcting and withdrawing a Board Meeting or Members'
 * Meeting Notice (D-010, D-011, D-025, D-075, D-077, D-081).
 *
 * A Notice's working copy edits freely. Publish writes an insert-only version
 * carrying who published it, when, the typed authorising director and the late
 * check made at that moment. A published Notice is never edited in place: its
 * working copy takes the changes, and publishing them is a correction, the next
 * version, checked for lateness at its own publish time. A late Publish needs its
 * warning acknowledged and then succeeds; the only refusal is a Public Site that
 * isn't live. A withdrawal needs a reason and ends all changes.
 *
 * Agenda Items carry the D-076 flags and kinds; the strictest flag sets the
 * deadline. An emergency needs a reason, kept in the Workspace, and has no
 * deadline (D-078). A Bid Request item stands for an Open or Bidding closed Bid
 * Request.
 *
 * A Members' Meeting is annual, special or adjourned. A special one is published
 * only with its purposes (§ 720.306(4)); an adjourned one names the Notice of the
 * meeting it continues, and if its new date, time and place were announced
 * before adjournment its Notice is optional and has no deadline (§ 720.306(7),
 * D-077). Its signed notice affidavit is kept in the Workspace and never
 * Published (L-15, D-092).
 *
 * A meeting already noticed on the previous website may record when it was first
 * posted there, with optional evidence kept in the Workspace and never Published
 * (D-144). Its late check still runs on the publish time here, but a late Publish
 * then needs no acknowledgement: the Workspace notes the earlier posting in place
 * of the warning.
 *
 * Each document on an Agenda Item goes to the Board Packet, the Owner Area or
 * both, as D-080 allows for its meeting and item. It has its own versions, and
 * each is Published on its own, after the (5)(g) confirmation, with its own
 * publish time and late check. None of that versions the Notice.
 */

/** What a Notice says about its meeting (D-075). */
export interface MeetingDetails {
  /** The meeting's date, YYYY-MM-DD, on the Association's own calendar. */
  meetingDate: string;
  /** The start time, HH:MM on the 24-hour clock, in the Association's time zone. */
  startTime: string;
  /** Free text: the room and address. Held by video conference, the physical address where owners attend (D-265). */
  place: string;
  /** Held by video conference (D-265): Publish then needs the meeting link and conference telephone number (D-272). */
  videoConference?: boolean;
  /** The video conference's web link; kept only while held by video conference. */
  meetingLink?: string | null;
  /** The conference telephone number; kept only while held by video conference. */
  conferencePhone?: string | null;
  remoteJoining?: string | null;
  otherInformation?: string | null;
  /** Typed, not a director login (D-010). Publish requires it. */
  authorisingDirector?: string | null;
  /**
   * A Board Meeting is regular unless the Board meets in an emergency (D-078). A
   * Members' Meeting is annual, special or adjourned, and must say which.
   */
  meetingKind?: BoardMeetingKind | MembersMeetingKind;
  /** Why it is an emergency: required for one, kept in the Workspace and never on the Notices Page. */
  emergencyReason?: string | null;
  /** A special Members' Meeting's purposes (§ 720.306(4)): required to publish it, ignored for any other meeting. */
  purposes?: string | null;
  /** The Notice of the meeting an adjourned Members' Meeting continues: required to publish one. */
  adjournedFromNoticeId?: string | null;
  /** An adjourned meeting's new date, time and place were announced before adjournment (§ 720.306(7)). */
  announcedBeforeAdjournment?: boolean;
}

// ---------------------------------------------------------------------------
// The draft
// ---------------------------------------------------------------------------

export const createNotice = defineCommand<
  { associationId: string; meetingType: MeetingType; details: MeetingDetails },
  { noticeId: string }
>({
  name: "notice.create",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, associationId }, input) {
    const words = await associationWords(tx, associationId);
    if (input.meetingType !== "board_meeting" && input.meetingType !== "members_meeting") {
      throw new CommandRefused(this.name, `A Notice is for a Board Meeting or a ${words.membersMeeting}.`);
    }
    const noticeId = randomUUID();
    const details = await meetingDetails(this.name, tx, { id: noticeId, meetingType: input.meetingType }, input.details, words);
    await tx
      .insertInto("notice")
      .values({ id: noticeId, associationId, createdAt: now, meetingType: input.meetingType, ...details })
      .execute();
    return { output: { noticeId }, audit: { noticeId, meetingType: input.meetingType, ...details } };
  },
});

export const editNotice = defineCommand<
  { associationId: string; noticeId: string; changes: Partial<MeetingDetails> },
  void
>({
  name: "notice.edit",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, associationId }, { noticeId, changes }) {
    const current = await workingNotice(tx, this.name, noticeId);
    const words = await associationWords(tx, associationId);
    const next = await meetingDetails(this.name, tx, current, { ...current, ...changes }, words);

    const changed: Record<string, Json> = {};
    for (const [field, value] of Object.entries(next) as [keyof typeof next, Json][]) {
      if (current[field] !== value) changed[field] = { from: current[field], to: value };
    }
    if (Object.keys(changed).length === 0) throw new CommandRefused(this.name, "Nothing would change.");

    await tx.updateTable("notice").set(next).where("id", "=", noticeId).execute();
    return { output: undefined, audit: { noticeId, changes: changed } };
  },
});

/**
 * The meeting as the Manager gave it, checked for its type and kind. Details that
 * belong to another kind are cleared, so changing the kind never leaves an
 * emergency's reason, a special meeting's purposes or an adjourned meeting's link
 * behind. A special meeting's purposes and an adjourned meeting's original
 * Notice may wait for Publish; drafts edit freely (D-075).
 */
async function meetingDetails(
  command: string,
  tx: Tx,
  notice: { id: string; meetingType: MeetingType },
  details: MeetingDetails,
  words: Words,
) {
  const meetingDate = details.meetingDate.trim();
  if (!meetingDate) throw new CommandRefused(command, "The meeting's date is required.");
  if (!isCalendarDate(meetingDate)) {
    throw new CommandRefused(command, "The meeting's date must be a date such as 2026-11-23.");
  }
  const startTime = details.startTime.trim();
  if (!startTime) throw new CommandRefused(command, "The start time is required.");
  if (!isClockTime(startTime)) {
    throw new CommandRefused(command, "The start time must be a time such as 18:30.");
  }
  const meetingKind = notice.meetingType === "board_meeting" ? (details.meetingKind ?? "regular") : details.meetingKind;
  if (notice.meetingType === "board_meeting" && meetingKind !== "regular" && meetingKind !== "emergency") {
    throw new CommandRefused(command, "A Board Meeting is either regular or an emergency.");
  }
  if (notice.meetingType === "members_meeting" && !MEMBERS_MEETING_KINDS.includes(meetingKind as MembersMeetingKind)) {
    throw new CommandRefused(command, `Say whether the ${words.membersMeeting} is annual, special or adjourned.`);
  }
  const emergencyReason = meetingKind === "emergency" ? optionalText(details.emergencyReason) : null;
  if (meetingKind === "emergency" && !emergencyReason) {
    throw new CommandRefused(command, "Give the reason for meeting in an emergency. It stays in the Workspace.");
  }
  const adjournedFromNoticeId = meetingKind === "adjourned" ? optionalText(details.adjournedFromNoticeId) : null;
  if (adjournedFromNoticeId) await checkAdjournedFrom(command, tx, notice.id, adjournedFromNoticeId, words);
  // Not held by video conference, a Notice keeps no link or telephone number (D-265).
  const videoConference = details.videoConference ?? false;
  const conferencePhone = videoConference ? optionalText(details.conferencePhone) : null;
  if (conferencePhone && conferencePhone.length > MAX_PHONE_LENGTH) {
    throw new CommandRefused(command, `The conference telephone number is too long: at most ${MAX_PHONE_LENGTH} characters.`);
  }
  return {
    meetingKind: meetingKind!,
    emergencyReason,
    purposes: meetingKind === "special" ? optionalText(details.purposes) : null,
    adjournedFromNoticeId,
    announcedBeforeAdjournment: meetingKind === "adjourned" && (details.announcedBeforeAdjournment ?? false),
    meetingDate,
    startTime,
    place: requiredText(command, videoConference ? "The physical address" : "The place", details.place),
    videoConference,
    meetingLink: videoConference ? optionalLink(command, "The meeting link", details.meetingLink) : null,
    conferencePhone,
    remoteJoining: optionalText(details.remoteJoining),
    otherInformation: optionalText(details.otherInformation),
    authorisingDirector: optionalText(details.authorisingDirector),
  };
}

const MEMBERS_MEETING_KINDS: readonly MembersMeetingKind[] = ["annual", "special", "adjourned"];

/** The longest conference telephone number kept, as the database checks it. */
const MAX_PHONE_LENGTH = 100;

/** An adjourned meeting continues another Members' Meeting of the same Association (D-077). */
async function checkAdjournedFrom(command: string, tx: Tx, noticeId: string, adjournedFromNoticeId: string, words: Words) {
  if (adjournedFromNoticeId === noticeId) throw new CommandRefused(command, "A meeting can't be adjourned from itself.");
  const original = isId(adjournedFromNoticeId)
    ? await tx.selectFrom("notice").select("meetingType").where("id", "=", adjournedFromNoticeId).executeTakeFirst()
    : undefined;
  if (!original) throw new CommandRefused(command, "There is no such Notice for the adjourned meeting.");
  if (original.meetingType !== "members_meeting") {
    throw new CommandRefused(
      command,
      `An adjourned ${words.membersMeeting} continues a ${words.membersMeeting}. Choose that meeting's Notice.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Agenda Items on the draft (D-076)
// ---------------------------------------------------------------------------

/**
 * What an Agenda Item says. The kind and flags default to plain business. An
 * Owner petition is flagged by giving the date it was received.
 */
export interface AgendaItemDetails {
  /** A Bid Request item's title may be left blank for its default (D-076). */
  title: string;
  description?: string | null;
  kind?: AgendaItemKind;
  /** Required for a closed session (§ 720.303(2)(b), L-24). */
  closedSessionSubject?: ClosedSessionSubject | null;
  /** The Assessment flag (§ 720.303(2)(c)2, § 718.112(2)(c)1.): a regular or special assessment. */
  assessment?: "regular" | "special" | null;
  /** Required with the Assessment flag: "the nature of the assessments", or a condominium's estimated cost and purposes. */
  assessmentNature?: string | null;
  /** The Parcel-use rule change flag (§ 720.303(2)(c)2), unit use in a condominium (§ 718.112(2)(c)1.). */
  parcelUseRuleChange?: boolean;
  /** The Owner petition flag (§ 720.303(2)(d), § 718.112(2)(c)1.): the date the petition was received, YYYY-MM-DD. */
  petitionReceivedOn?: string | null;
  /** The Proposed annual budget flag, a condominium's only (§ 718.112(2)(e)1., D-273). */
  proposedBudget?: boolean;
  /** Required on a Manager conflict item (§ 468.4335(3)), with the description. */
  conflictDisclosure?: string | null;
  /** Required on a Bid Request item: an Open or Bidding closed Bid Request (D-076). */
  bidRequestId?: string | null;
}

/**
 * A document to attach: an upload, the title the Workspace lists it by, and
 * where it goes (D-080). A setting left out takes its default; one the item's
 * rule fixes is ignored.
 */
export interface AgendaDocumentUpload extends PlacementChoice {
  uploadId: string;
  title: string;
}

/** Documents attached to an Agenda Item are PDFs, such as the contracts on a conflict item. */
const AGENDA_DOCUMENT_TYPES = ["pdf"] as const;

/** The kinds a Bid Request item may name when it is added or changed to (D-076). */
const AGENDA_READY_STATES = new Set(["open", "bidding_closed"]);

/**
 * Adds an item at the end of the draft's agenda. A Manager conflict item is
 * saved only with its documents attached (§ 468.4335(3)), as is a
 * governing-document amendment with its full text (§ 720.306(1)(e)).
 */
export const addAgendaItem = defineCommand<
  { associationId: string; noticeId: string; documents?: AgendaDocumentUpload[] } & AgendaItemDetails,
  { agendaItemId: string; documentIds: string[] }
>({
  name: "notice.add_agenda_item",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, associationId } = context;
    const notice = await workingNotice(tx, this.name, input.noticeId);
    const words = await associationWords(tx, associationId);
    const fields = await itemFields(this.name, tx, notice, input, null, words);
    const uploads = input.documents ?? [];
    const required = documentRequired(fields.kind, words);
    if (required && uploads.length === 0) throw new CommandRefused(this.name, required);
    const position = notice.agenda.length + 1;
    const agendaItemId = randomUUID();
    await tx
      .insertInto("agendaItem")
      .values({ id: agendaItemId, associationId, noticeId: input.noticeId, createdAt: now, position, ...fields })
      .execute();
    const documents = [];
    for (const upload of uploads) {
      documents.push(await attachDocument(this.name, context, notice.meetingType, { id: agendaItemId, kind: fields.kind }, upload));
    }
    return {
      output: { agendaItemId, documentIds: documents.map((document) => document.documentId) },
      audit: {
        noticeId: input.noticeId,
        agendaItemId,
        position,
        ...fields,
        documents: documents.length > 0 ? documents.map((document) => document.audit) : undefined,
      },
    };
  },
});

/** Changes an item's wording, kind or flags. Its documents are attached and removed on their own. */
export const editAgendaItem = defineCommand<
  { associationId: string; noticeId: string; agendaItemId: string } & AgendaItemDetails,
  void
>({
  name: "notice.edit_agenda_item",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, associationId }, input) {
    const { notice, item } = await workingItem(tx, this.name, input.noticeId, input.agendaItemId);
    const words = await associationWords(tx, associationId);
    const fields = await itemFields(this.name, tx, notice, input, item, words);
    const changed: Record<string, Json> = {};
    for (const field of AGENDA_ITEM_FIELDS) {
      if (fields[field] !== item[field]) changed[field] = { from: item[field], to: fields[field] };
    }
    if (Object.keys(changed).length === 0) throw new CommandRefused(this.name, "Nothing would change.");

    const documents = (await agendaDocuments(tx, input.noticeId)).get(item.id) ?? [];
    const required = documentRequired(fields.kind, words);
    if (required && documents.length === 0) throw new CommandRefused(this.name, required);
    // A closed session's documents are never posted (L-24), so none may already be.
    if (fields.kind === "closed_session" && documents.some((document) => latestPublished(document))) {
      throw new CommandRefused(
        this.name,
        "This item has documents posted to the Owner Area, and a closed session's documents are never posted. Remove them first.",
      );
    }
    // Each document's settings follow its item's new rule: a fixed one is set, a chosen one kept.
    const rule = placementRule(notice.meetingType, fields.kind);
    for (const document of documents) {
      const next = placement(rule, {
        posted: isChosen(rule.posted) ? document.posted : undefined,
        inBoardPacket: isChosen(rule.inBoardPacket) ? document.inBoardPacket : undefined,
      });
      if (next.posted !== document.posted || next.inBoardPacket !== document.inBoardPacket) {
        await tx.updateTable("agendaItemDocument").set(next).where("id", "=", document.id).execute();
      }
    }

    await tx.updateTable("agendaItem").set(fields).where("id", "=", item.id).execute();
    return { output: undefined, audit: { noticeId: input.noticeId, agendaItemId: item.id, changes: changed } };
  },
});

/**
 * The item as the Manager gave it, checked against D-076's rules for its kind,
 * flags and meeting. A Bid Request item names an Open or Bidding closed Bid
 * Request, once per agenda, and takes its default title when none is typed.
 * Editing an item keeps the Bid Request it already names, whatever its state.
 */
async function itemFields(
  command: string,
  tx: Tx,
  notice: { meetingType: MeetingType; agenda: AgendaEntry[] },
  input: AgendaItemDetails,
  current: AgendaEntry | null,
  words: Words,
): Promise<AgendaItemFields> {
  let bidRequest: { id: string; title: string } | null = null;
  if ((input.kind ?? "business") === "bid_request") {
    const bidRequestId = input.bidRequestId?.trim() ?? "";
    if (!bidRequestId) throw new CommandRefused(command, "Choose the Bid Request this item is for.");
    const found = isId(bidRequestId)
      ? await tx.selectFrom("bidRequest").select(["id", "title", "state"]).where("id", "=", bidRequestId).executeTakeFirst()
      : undefined;
    if (!found) throw new CommandRefused(command, "There is no such Bid Request.");
    if (found.id !== current?.bidRequestId && !AGENDA_READY_STATES.has(found.state)) {
      throw new CommandRefused(
        command,
        `“${found.title}” is ${BID_REQUEST_STATE_NAMES[found.state]}. A Bid Request item is for one that is Open or Bidding closed.`,
      );
    }
    const already = notice.agenda.find((other) => other.id !== current?.id && other.bidRequestId === found.id);
    if (already) throw new CommandRefused(command, `“${found.title}” is already on this agenda, as “${already.title}”.`);
    bidRequest = found;
  }
  const defaultTitle = input.title.trim()
    ? null
    : bidRequest
      ? bidRequestItemTitle(bidRequest.title)
      : input.kind === "owner_questions"
        ? OWNER_QUESTIONS_TITLE
        : null;
  const fields = agendaItemDetails(command, { ...input, title: defaultTitle ?? input.title }, bidRequest?.id ?? null, words);
  const problem = kindProblem(notice.meetingType, fields.kind, words) ?? flagsProblem(notice.meetingType, fields, words);
  if (problem) throw new CommandRefused(command, problem);
  return fields;
}

const ITEM_KINDS: readonly AgendaItemKind[] = [
  "business",
  "bid_request",
  "manager_conflict",
  "closed_session",
  "governing_document_amendment",
  "owner_questions",
];

/** The item as the Manager gave it, checked against D-076's rules for its kind and flags. */
function agendaItemDetails(
  command: string,
  input: AgendaItemDetails,
  bidRequestId: string | null,
  words: Words,
): AgendaItemFields {
  const title = requiredText(command, "The item's title", input.title);
  const description = optionalText(input.description);

  const kind = input.kind ?? "business";
  if (!ITEM_KINDS.includes(kind)) {
    throw new CommandRefused(
      command,
      words.chapter === "718"
        ? "An item is business, a Bid Request item, a Manager conflict item, a closed session, a governing-document amendment or Owner questions."
        : "An item is business, a Bid Request item, a Manager conflict item, a closed session or a governing-document amendment.",
    );
  }

  let closedSessionSubject: ClosedSessionSubject | null = null;
  if (kind === "closed_session") {
    if (input.closedSessionSubject !== "attorney_litigation" && input.closedSessionSubject !== "personnel") {
      throw new CommandRefused(
        command,
        "Say what the closed session is for: the Association's attorney on proposed or pending litigation, or personnel.",
      );
    }
    closedSessionSubject = input.closedSessionSubject;
  }

  let conflictDisclosure: string | null = null;
  if (kind === "manager_conflict") {
    if (!description) {
      throw new CommandRefused(command, "Describe the proposed activity in the item's description (§ 468.4335(3)).");
    }
    conflictDisclosure = optionalText(input.conflictDisclosure);
    if (!conflictDisclosure) {
      throw new CommandRefused(command, "Disclose the possible conflict of interest (§ 468.4335(3)).");
    }
  }

  const assessment = input.assessment ?? null;
  if (assessment !== null && assessment !== "regular" && assessment !== "special") {
    throw new CommandRefused(command, "An assessment is regular or special.");
  }
  const assessmentNature = assessment ? optionalText(input.assessmentNature) : null;
  if (assessment && !assessmentNature) {
    throw new CommandRefused(
      command,
      words.chapter === "718"
        ? "State the estimated cost and purposes of the assessment. The Notice must include them (§ 718.112(2)(c)3.)."
        : "State the nature of the assessment. The Notice must include it (§ 720.303(2)(c)2).",
    );
  }

  let petitionReceivedOn: string | null = null;
  if (input.petitionReceivedOn !== undefined && input.petitionReceivedOn !== null) {
    petitionReceivedOn = input.petitionReceivedOn.trim();
    if (!petitionReceivedOn) throw new CommandRefused(command, "Give the date the owners' petition was received.");
    if (!isCalendarDate(petitionReceivedOn)) {
      throw new CommandRefused(command, "The date the petition was received must be a date such as 2026-11-02.");
    }
  }

  return {
    title,
    description,
    kind,
    closedSessionSubject,
    assessment,
    assessmentNature,
    parcelUseRuleChange: input.parcelUseRuleChange ?? false,
    petitionReceivedOn,
    proposedBudget: input.proposedBudget ?? false,
    conflictDisclosure,
    bidRequestId: kind === "bid_request" ? bidRequestId : null,
  };
}

// ---------------------------------------------------------------------------
// Documents on an Agenda Item (D-076, D-080, D-088, D-159)
// ---------------------------------------------------------------------------

/**
 * Attaches a PDF to an item on the working copy, to go where the Manager chose
 * and D-080 allows. Documents don't version the Notice, so attaching one to a
 * published Notice is not a correction. Posting it is its own Publish.
 */
export const attachAgendaDocument = defineCommand<
  { associationId: string; noticeId: string; agendaItemId: string } & AgendaDocumentUpload,
  { documentId: string; fileId: string }
>({
  name: "notice.attach_agenda_document",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { notice, item } = await workingItem(context.tx, this.name, input.noticeId, input.agendaItemId);
    const { documentId, fileId, audit } = await attachDocument(this.name, context, notice.meetingType, item, input);
    return { output: { documentId, fileId }, audit: { noticeId: input.noticeId, agendaItemId: item.id, ...audit } };
  },
});

/**
 * Replaces a document with a new version: a new PDF, and a new title if one is
 * given. Owners keep seeing the version last Published until this one is.
 */
export const replaceAgendaDocument = defineCommand<
  { associationId: string; noticeId: string; agendaItemId: string; documentId: string; uploadId: string; title?: string | null },
  { documentVersionId: string; version: number }
>({
  name: "notice.replace_agenda_document",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { item, document } = await workingDocument(context.tx, this.name, input);
    const latest = document.versions.at(-1)!;
    const title = optionalText(input.title) ?? latest.title;
    const { file, accessibility } = await keepDocumentFile(this.name, context, title, input.uploadId);
    const version = latest.version + 1;
    const documentVersionId = await insertDocumentVersion(context, document.id, version, title, file, accessibility);
    return {
      output: { documentVersionId, version },
      audit: {
        noticeId: input.noticeId,
        agendaItemId: item.id,
        documentId: document.id,
        documentVersionId,
        version,
        title,
        ...fileAudit(file, accessibility),
      },
    };
  },
});

/**
 * Changes where a document goes (D-080): posted to the Owner Area, in the Board
 * Packet, or both. Settings the item's rule fixes don't change. A document
 * already posted stays posted; removing it takes it out of the Owner Area.
 */
export const setAgendaDocumentPlacement = defineCommand<
  {
    associationId: string;
    noticeId: string;
    agendaItemId: string;
    documentId: string;
    posted: boolean;
    inBoardPacket: boolean;
  },
  void
>({
  name: "notice.set_agenda_document_placement",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, associationId }, input) {
    const { notice, item, document } = await workingDocument(tx, this.name, input);
    const rule = placementRule(notice.meetingType, item.kind);
    const choice = chosenOnly(rule, input);
    const problem = placementProblem(rule, choice, await associationWords(tx, associationId));
    if (problem) throw new CommandRefused(this.name, problem);
    const next = placement(rule, choice);
    if (!next.posted && latestPublished(document)) {
      throw new CommandRefused(
        this.name,
        `“${document.title}” is posted to the Owner Area. To take it out of the Owner Area, remove the document.`,
      );
    }
    if (next.posted === document.posted && next.inBoardPacket === document.inBoardPacket) {
      throw new CommandRefused(this.name, "Nothing would change.");
    }
    await tx.updateTable("agendaItemDocument").set(next).where("id", "=", document.id).execute();
    return {
      output: undefined,
      audit: {
        noticeId: input.noticeId,
        agendaItemId: item.id,
        documentId: document.id,
        title: document.title,
        posted: next.posted === document.posted ? undefined : { from: document.posted, to: next.posted },
        inBoardPacket:
          next.inBoardPacket === document.inBoardPacket ? undefined : { from: document.inBoardPacket, to: next.inBoardPacket },
      },
    };
  },
});

export interface PublishAgendaDocumentOutput {
  documentVersionId: string;
  version: number;
  /** Null in an emergency, which has no deadline. */
  websiteDeadline: Date | null;
  late: boolean;
}

/**
 * Publishes a document's latest version to the Owner Area, where it is listed
 * under its meeting (D-080). Like every Owner Area Publish it needs a live site,
 * the (5)(g) confirmation and the typed authorising director (D-010, D-088). Its
 * deadline is its own: the Notice's on a Board Meeting, 7 days before a Members'
 * Meeting. Late is a warning to acknowledge, never a refusal (D-025).
 *
 * The Notice must be published, with the item on it, so a recorded publish time
 * never claims a posting owners couldn't find (D-075). Publishing a Board
 * Meeting document records the Manager's choice to post it. A closed-session
 * document is never posted (L-24).
 */
export const publishAgendaDocument = defineCommand<
  {
    associationId: string;
    noticeId: string;
    agendaItemId: string;
    documentId: string;
    authorisingDirector: string;
    /** The (5)(g) checklist items the Manager ticked, in the words shown. */
    redactionConfirmed: readonly string[];
    acknowledgeLate?: boolean;
  },
  PublishAgendaDocumentOutput
>({
  name: "notice.publish_agenda_document",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    const { notice, item, document } = await workingDocument(tx, this.name, input);
    const rule = placementRule(notice.meetingType, item.kind);
    if (rule.posted === "never") throw new CommandRefused(this.name, neverPublishedRefusal("closed_session_document"));
    if (!document.posted && rule.posted !== "always" && !isChosen(rule.posted)) {
      throw new CommandRefused(this.name, "This document can't be posted to the Owner Area.");
    }

    const published = (await publishedVersions(tx, associationId, notice.id)).get(notice.id)?.at(-1);
    if (!published) {
      throw new CommandRefused(
        this.name,
        "Publish the Notice first. A meeting's documents are posted under its Notice in the Owner Area.",
      );
    }
    if (!published.content.agenda.some((entry) => entry.id === item.id)) {
      throw new CommandRefused(
        this.name,
        `“${item.title}” isn't on the Notice as published. Publish the correction that adds it, then post its documents.`,
      );
    }
    const latest = document.versions.at(-1)!;
    if (latest.publication) {
      throw new CommandRefused(
        this.name,
        latest.version === 1
          ? `“${latest.title}” is already posted to the Owner Area.`
          : `Version ${latest.version} of “${latest.title}” is already posted to the Owner Area.`,
      );
    }
    const { authorisingDirector, redactionConfirmed } = await publishConditions(this.name, tx, associationId, input);

    const association = await tx
      .selectFrom("association")
      .select(["timeZone", "membersMeetingNoticeDays", "boardMeetingBylawsOwnRule", "governingChapter"])
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow()
      .then(withChapter);
    const { content } = published;
    const { websiteDeadline, late } = meetingDocumentDeadline(
      { ...content, startsAt: localInstant(content.meetingDate, content.startTime, association.timeZone) },
      { timeZone: association.timeZone, settings: association },
      now,
    );
    if (late && !input.acknowledgeLate) {
      throw new CommandRefused(
        this.name,
        `“${latest.title}” is late: its calculated deadline was ${formatInstant(websiteDeadline!, association.timeZone)}. ` +
          "Acknowledge the late warning to post it.",
      );
    }

    // Posting a document that defaulted to the Board Packet only is the Manager's choice to post it.
    const chosePosting = !document.posted;
    if (chosePosting) await tx.updateTable("agendaItemDocument").set({ posted: true }).where("id", "=", document.id).execute();
    await tx
      .insertInto("agendaItemDocumentPublication")
      .values({
        documentVersionId: latest.id,
        associationId,
        documentId: document.id,
        publishedAt: now,
        publisherId: actor.id,
        publisherName: actor.name,
        authorisingDirector,
        redactionConfirmed,
        websiteDeadline,
        late,
      })
      .execute();
    return {
      output: { documentVersionId: latest.id, version: latest.version, websiteDeadline, late },
      audit: {
        noticeId: notice.id,
        agendaItemId: item.id,
        documentId: document.id,
        documentVersionId: latest.id,
        version: latest.version,
        title: latest.title,
        posted: chosePosting ? { from: false, to: true } : undefined,
        authorisingDirector,
        redactionConfirmed,
        websiteDeadline: websiteDeadline?.toISOString() ?? null,
        late,
        lateWarningAcknowledged: late ? true : undefined,
      },
    };
  },
});

/**
 * Takes a document off an item. Its record, versions and file are kept, and if
 * it was posted it leaves the Owner Area. A conflict or amendment item keeps at
 * least one.
 */
export const removeAgendaDocument = defineCommand<
  { associationId: string; noticeId: string; agendaItemId: string; documentId: string },
  void
>({
  name: "notice.remove_agenda_document",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, associationId }, input) {
    const { item, document, documents } = await workingDocument(tx, this.name, input);
    if (documentRequired(item.kind, await associationWords(tx, associationId)) && documents.length === 1) {
      throw new CommandRefused(
        this.name,
        item.kind === "manager_conflict"
          ? "A Manager conflict item keeps at least one contract or transactional document. Attach another or replace this one instead."
          : "A governing-document amendment item keeps its full-text document. Replace it with a new version instead.",
      );
    }
    await tx.updateTable("agendaItemDocument").set({ removedAt: now }).where("id", "=", document.id).execute();
    return {
      output: undefined,
      audit: {
        noticeId: input.noticeId,
        agendaItemId: item.id,
        documentId: document.id,
        title: document.title,
        leftOwnerArea: latestPublished(document) ? true : undefined,
      },
    };
  },
});

/** A setting the Manager may choose as given; one the rule fixes left out, so the rule decides it. */
function chosenOnly(rule: ReturnType<typeof placementRule>, choice: PlacementChoice): PlacementChoice {
  return {
    posted: isChosen(rule.posted) ? choice.posted : undefined,
    inBoardPacket: isChosen(rule.inBoardPacket) ? choice.inBoardPacket : undefined,
  };
}

async function attachDocument(
  command: string,
  context: CommandContext,
  meetingType: MeetingType,
  item: { id: string; kind: AgendaItemKind },
  upload: AgendaDocumentUpload,
) {
  const { tx, now, associationId } = context;
  const title = requiredText(command, "The document's title", upload.title);
  const rule = placementRule(meetingType, item.kind);
  const choice = chosenOnly(rule, upload);
  const problem = placementProblem(rule, choice, await associationWords(tx, associationId));
  if (problem) throw new CommandRefused(command, `${title}: ${problem}`);
  const where = placement(rule, choice);
  const { file, accessibility } = await keepDocumentFile(command, context, title, upload.uploadId);
  const documentId = randomUUID();
  await tx
    .insertInto("agendaItemDocument")
    .values({ id: documentId, associationId, agendaItemId: item.id, attachedAt: now, ...where })
    .execute();
  const documentVersionId = await insertDocumentVersion(context, documentId, 1, title, file, accessibility);
  return {
    documentId,
    fileId: file.id,
    audit: { documentId, documentVersionId, title, ...where, ...fileAudit(file, accessibility) },
  };
}

/** Keeps an uploaded PDF, checked for a text layer and tags (D-159): a warning, never a refusal. */
async function keepDocumentFile(command: string, { keepUpload }: CommandContext, title: string, uploadId: string) {
  let accessibility: PdfAccessibility = { hasTextLayer: false, tagged: false };
  try {
    const file = await keepUpload({
      uploadId,
      types: AGENDA_DOCUMENT_TYPES,
      maxBytes: MAX_FILE_BYTES,
      inspect: (bytes) => (accessibility = checkPdfAccessibility(bytes)),
    });
    return { file, accessibility };
  } catch (error) {
    if (error instanceof FileRefused) throw new CommandRefused(command, `${title}: ${error.message}`);
    throw error;
  }
}

async function insertDocumentVersion(
  { tx, now, associationId }: CommandContext,
  documentId: string,
  version: number,
  title: string,
  file: StoredFile,
  accessibility: PdfAccessibility,
): Promise<string> {
  const id = randomUUID();
  await tx
    .insertInto("agendaItemDocumentVersion")
    .values({
      id,
      associationId,
      documentId,
      version,
      title,
      fileId: file.id,
      hasTextLayer: accessibility.hasTextLayer,
      isTagged: accessibility.tagged,
      addedAt: now,
    })
    .execute();
  return id;
}

function fileAudit(file: StoredFile, accessibility: PdfAccessibility) {
  return {
    fileId: file.id,
    contentType: file.contentType,
    sizeBytes: file.sizeBytes,
    sha256: file.sha256,
    hasTextLayer: accessibility.hasTextLayer,
    isTagged: accessibility.tagged,
  };
}

function isId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export const moveAgendaItem = defineCommand<
  { associationId: string; noticeId: string; agendaItemId: string; direction: "up" | "down" },
  void
>({
  name: "notice.move_agenda_item",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx }, input) {
    const { notice, item } = await workingItem(tx, this.name, input.noticeId, input.agendaItemId);
    const agenda = notice.agenda;
    const index = agenda.findIndex((other) => other.id === item.id);
    const neighbour = agenda[input.direction === "up" ? index - 1 : index + 1];
    if (!neighbour) {
      throw new CommandRefused(this.name, `"${item.title}" is already ${input.direction === "up" ? "first" : "last"}.`);
    }
    // The positions' uniqueness is checked at commit, so the two can swap.
    await tx.updateTable("agendaItem").set({ position: neighbour.position }).where("id", "=", item.id).execute();
    await tx.updateTable("agendaItem").set({ position: item.position }).where("id", "=", neighbour.id).execute();
    return {
      output: undefined,
      audit: { noticeId: input.noticeId, agendaItemId: item.id, from: item.position, to: neighbour.position },
    };
  },
});

/** Takes an item off the draft's agenda. Its row is kept, with no position. */
export const removeAgendaItem = defineCommand<
  { associationId: string; noticeId: string; agendaItemId: string },
  void
>({
  name: "notice.remove_agenda_item",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx }, input) {
    const { notice, item } = await workingItem(tx, this.name, input.noticeId, input.agendaItemId);
    await tx.updateTable("agendaItem").set({ position: null }).where("id", "=", item.id).execute();
    for (const later of notice.agenda.filter((other) => other.position > item.position)) {
      await tx.updateTable("agendaItem").set({ position: later.position - 1 }).where("id", "=", later.id).execute();
    }
    return {
      output: undefined,
      audit: { noticeId: input.noticeId, agendaItemId: item.id, position: item.position, title: item.title },
    };
  },
});


// ---------------------------------------------------------------------------
// Related Notices (D-075)
// ---------------------------------------------------------------------------

/**
 * Links the working copy to a related Notice, or unlinks it with null. On a
 * published Notice the link reaches the Notices Page with the next correction.
 */
export const setRelatedNotice = defineCommand<
  { associationId: string; noticeId: string; relatedNoticeId: string | null },
  void
>({
  name: "notice.set_related",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx }, { noticeId, relatedNoticeId }) {
    const notice = await workingNotice(tx, this.name, noticeId);
    if (relatedNoticeId === noticeId) throw new CommandRefused(this.name, "A Notice can't be related to itself.");
    if (relatedNoticeId) {
      const related = await tx.selectFrom("notice").select("id").where("id", "=", relatedNoticeId).executeTakeFirst();
      if (!related) throw new CommandRefused(this.name, "There is no such related Notice.");
    }
    if (notice.relatedNoticeId === relatedNoticeId) throw new CommandRefused(this.name, "Nothing would change.");
    await tx.updateTable("notice").set({ relatedNoticeId }).where("id", "=", noticeId).execute();
    return { output: undefined, audit: { noticeId, from: notice.relatedNoticeId, to: relatedNoticeId } };
  },
});

// ---------------------------------------------------------------------------
// The notice affidavit (D-079, D-092, D-264, D-275, L-15)
// ---------------------------------------------------------------------------

/** The signed affidavit is kept as a PDF, like a scanned signature page. */
const AFFIDAVIT_TYPES = ["pdf"] as const;

/**
 * Keeps the signed affidavit of a Notice's notice. Uploading another makes it
 * the next version; every earlier one is kept. It is evidence of the notice
 * given, not part of what the Notice says, so it never versions the Notice, and
 * a withdrawn Notice's affidavit can still be kept.
 *
 * - Chapter 720: a Members' Meeting's (§ 720.306(5)), an Official Record in the
 *   Workspace, never Published (D-092).
 * - A condominium: any published Notice's, Board Meetings included
 *   (§ 718.112(2)(c)1., (2)(d)4., (2)(e)1.). Each upload is Published at once
 *   under Affidavits, dated the day it was signed, with the (c)5 confirmation
 *   and the authorising director (§ 718.111(12)(g)2.r, D-264, D-275).
 */
export const uploadNoticeAffidavit = defineCommand<
  {
    associationId: string;
    noticeId: string;
    uploadId: string;
    fileName?: string | null;
    /** A condominium's only, and required for it: the day the affidavit was signed, YYYY-MM-DD. */
    signedOn?: string | null;
    /** A condominium's only, and required for it: the director authorising the Publish (D-010). */
    authorisingDirector?: string | null;
    /** A condominium's only, and required for it: the (c)5 checklist items the Manager ticked, in the words shown. */
    redactionConfirmed?: readonly string[];
  },
  { affidavitId: string; version: number; fileId: string; documentId: string | null }
>({
  name: "notice.upload_affidavit",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, actor, associationId, keepUpload } = context;
    const notice = isId(input.noticeId)
      ? await tx.selectFrom("notice").select(["id", "meetingType"]).where("id", "=", input.noticeId).executeTakeFirst()
      : undefined;
    if (!notice) throw new CommandRefused(this.name, "There is no such Notice.");
    const words = await associationWords(tx, associationId);
    const condominium = words.chapter === "718";
    if (!condominium && notice.meetingType !== "members_meeting") {
      throw new CommandRefused(this.name, `Only a ${words.membersMeeting} Notice has an affidavit (§ 720.306(5)).`);
    }

    // A condominium's affidavit is Published under Affidavits, so it needs what a Publish needs (D-275).
    let publishing: { title: string; signedOn: string; conditions: { authorisingDirector: string; redactionConfirmed: string[] } } | null =
      null;
    if (condominium) {
      const published = (await publishedVersions(tx, associationId, notice.id)).get(notice.id)?.at(-1);
      if (!published) {
        throw new CommandRefused(this.name, "Publish the Notice first. Its affidavit is evidence of the notice given.");
      }
      const { timeZone } = await tx
        .selectFrom("association")
        .select("timeZone")
        .where("id", "=", associationId)
        .executeTakeFirstOrThrow();
      const signedOn = input.signedOn?.trim() ?? "";
      if (!isCalendarDate(signedOn)) throw new CommandRefused(this.name, "Enter the date the affidavit was signed.");
      if (signedOn > localDate(now, timeZone)) {
        throw new CommandRefused(this.name, "The date the affidavit was signed can't be after today.");
      }
      const conditions = await publishConditions(this.name, tx, associationId, {
        authorisingDirector: input.authorisingDirector ?? "",
        redactionConfirmed: input.redactionConfirmed ?? [],
      });
      const { content } = published;
      publishing = {
        title: `Affidavit of notice: ${meetingName(content, words)}, ${meetingWhen(content)}`,
        signedOn,
        conditions,
      };
    }

    if (!input.uploadId.trim()) throw new CommandRefused(this.name, "Choose the signed affidavit's PDF to upload.");
    let file: StoredFile;
    let accessibility: PdfAccessibility = { hasTextLayer: false, tagged: false };
    try {
      file = await keepUpload({
        uploadId: input.uploadId,
        types: AFFIDAVIT_TYPES,
        maxBytes: MAX_FILE_BYTES,
        fileName: optionalText(input.fileName),
        inspect: condominium ? (bytes) => (accessibility = checkPdfAccessibility(bytes)) : undefined,
      });
    } catch (error) {
      if (error instanceof FileRefused) throw new CommandRefused(this.name, `The affidavit: ${error.message}`);
      throw error;
    }

    const document = publishing
      ? await publishNoticeAffidavit(
          context,
          { title: publishing.title, signedOn: publishing.signedOn, file, accessibility },
          publishing.conditions,
        )
      : null;

    const latest = await tx
      .selectFrom("noticeAffidavit")
      .select("version")
      .where("noticeId", "=", notice.id)
      .orderBy("version", "desc")
      .executeTakeFirst();
    const version = (latest?.version ?? 0) + 1;
    const affidavitId = randomUUID();
    await tx
      .insertInto("noticeAffidavit")
      .values({
        id: affidavitId,
        associationId,
        noticeId: notice.id,
        version,
        fileId: file.id,
        uploadedAt: now,
        uploaderId: actor.id,
        uploaderName: actor.name,
        associationDocumentId: document?.documentId ?? null,
      })
      .execute();
    return {
      output: { affidavitId, version, fileId: file.id, documentId: document?.documentId ?? null },
      audit: {
        noticeId: notice.id,
        affidavitId,
        version,
        fileId: file.id,
        fileName: file.fileName ?? undefined,
        contentType: file.contentType,
        sizeBytes: file.sizeBytes,
        sha256: file.sha256,
        signedOn: publishing?.signedOn,
        published: document?.audit,
      },
    };
  },
});

// ---------------------------------------------------------------------------
// The recording of a meeting held by video conference (D-265, L-40)
// ---------------------------------------------------------------------------

/**
 * Publishes the recording of a meeting held by video conference, as an
 * Association document tied to its Notice: a link to it, or its file, of any
 * type. It needs what any Owner Area Publish needs, the chapter's redaction
 * checklist and the authorising director.
 *
 * - A condominium's goes under Meeting recordings, dated the day of the meeting,
 *   and stays in the Owner Area 12 months from then (§ 718.111(12)(g)2.f, L-40).
 *   Reminder N8 asks for it within 30 days of the meeting.
 * - A Chapter 720 Association's is optional, a product choice, and goes under
 *   Other documents with no Reminder (D-265).
 *
 * The Notice's latest version must be held by video conference, not withdrawn,
 * and its meeting must have started. A Notice has one recording: a new version
 * of it goes through Replace on its document page.
 */
export const publishNoticeRecording = defineCommand<
  {
    associationId: string;
    noticeId: string;
    /** A link to the recording, such as on a video platform; or give its file. */
    link?: string | null;
    /** The recording's file: any type, at most 50 MB (D-123); or give its link. */
    uploadId?: string | null;
    fileName?: string | null;
    authorisingDirector: string;
    /** The chapter's redaction checklist items the Manager ticked, in the words shown. */
    redactionConfirmed: readonly string[];
  },
  { documentId: string; documentVersionId: string }
>({
  name: "notice.publish_recording",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, associationId } = context;
    const notice = isId(input.noticeId)
      ? await tx.selectFrom("notice").select("id").where("id", "=", input.noticeId).executeTakeFirst()
      : undefined;
    if (!notice) throw new CommandRefused(this.name, "There is no such Notice.");
    const published = (await publishedVersions(tx, associationId, notice.id)).get(notice.id)?.at(-1);
    if (!published?.content.videoConference) {
      throw new CommandRefused(this.name, "Only a published Notice of a meeting held by video conference has a recording.");
    }
    if ((await withdrawals(tx, associationId, notice.id)).has(notice.id)) {
      throw new CommandRefused(this.name, "This Notice was withdrawn, so its meeting has no recording.");
    }
    const { content } = published;
    const { timeZone } = await tx
      .selectFrom("association")
      .select("timeZone")
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();
    if (localInstant(content.meetingDate, content.startTime, timeZone) > now) {
      throw new CommandRefused(this.name, "The meeting hasn't started yet, so there is no recording to publish.");
    }
    const existing = await tx
      .selectFrom("associationDocument")
      .select("id")
      .where("noticeId", "=", notice.id)
      .executeTakeFirst();
    if (existing) {
      throw new CommandRefused(
        this.name,
        "This meeting's recording is already filed. To post another version, open it and use Replace.",
      );
    }
    const words = await associationWords(tx, associationId);
    const condominium = words.chapter === "718";
    // § 718.111(12)(g)2.f covers the preceding 12 months only (L-40).
    if (condominium && !isShown({ kind: "bid_list", closedOn: content.meetingDate }, localDate(now, timeZone))) {
      throw new CommandRefused(
        this.name,
        "The meeting was more than 12 months ago, so its recording is no longer posted (§ 718.111(12)(g)2.f).",
      );
    }
    const link = optionalText(input.link);
    const uploadId = optionalText(input.uploadId);
    if (!link === !uploadId) throw new CommandRefused(this.name, "Give the recording: a link to it, or its file, but not both.");

    const conditions = await publishConditions(this.name, tx, associationId, {
      authorisingDirector: input.authorisingDirector,
      redactionConfirmed: input.redactionConfirmed,
    });
    const recording = {
      noticeId: notice.id,
      section: condominium ? ("recordings" as const) : ("other_documents" as const),
      title: `Recording: ${meetingName(content, words)}, ${meetingWhen(content)}`,
      meetingDate: content.meetingDate,
      postedCopy: uploadId ? { uploadId, fileName: optionalText(input.fileName) } : null,
      postedLink: link,
    };
    const { documentId, documentVersionId, audit } = await publishMeetingRecording(this.name, context, recording, conditions);
    return { output: { documentId, documentVersionId }, audit: { noticeId: notice.id, published: audit } };
  },
});

// ---------------------------------------------------------------------------
// Noticed earlier on the previous website (D-144)
// ---------------------------------------------------------------------------

/** Evidence of the earlier posting: a screenshot or a PDF. */
const PREVIOUS_WEBSITE_EVIDENCE_TYPES = ["pdf", "png", "jpeg"] as const;

/**
 * Records that an upcoming meeting was first posted on the previous website at a
 * date and time, on the Association's clock, optionally with a screenshot or
 * PDF as evidence (D-144). The record and its evidence are an Official Record
 * kept in the Workspace, never Published (D-092). Recording again makes the
 * next version; every earlier one is kept. It is not part of what the Notice
 * says, so it never versions the Notice, and the Notices Page shows only the
 * publish time here.
 */
export const recordPreviousWebsitePosting = defineCommand<
  {
    associationId: string;
    noticeId: string;
    /** YYYY-MM-DD, on the Association's calendar. */
    firstPostedOn: string;
    /** HH:MM, on the Association's clock. */
    firstPostedTime: string;
    evidence?: { uploadId: string; fileName?: string | null } | null;
  },
  { version: number; firstPostedAt: Date; evidenceFileId: string | null }
>({
  name: "notice.record_previous_website_posting",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId, keepUpload }, input) {
    const notice = isId(input.noticeId)
      ? await tx.selectFrom("notice").select(["id", "meetingDate", "startTime"]).where("id", "=", input.noticeId).executeTakeFirst()
      : undefined;
    if (!notice) throw new CommandRefused(this.name, "There is no such Notice.");
    const firstPostedOn = input.firstPostedOn.trim();
    const firstPostedTime = input.firstPostedTime.trim();
    if (!isCalendarDate(firstPostedOn)) {
      throw new CommandRefused(this.name, "Enter the date it was first posted on the previous website.");
    }
    if (!isClockTime(firstPostedTime)) {
      throw new CommandRefused(this.name, "Enter the time it was first posted on the previous website, such as 09:00.");
    }
    const { timeZone } = await tx
      .selectFrom("association")
      .select("timeZone")
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();
    const firstPostedAt = localInstant(firstPostedOn, firstPostedTime, timeZone);
    if (firstPostedAt.getTime() > now.getTime()) {
      throw new CommandRefused(this.name, "The time it was first posted on the previous website can't be in the future.");
    }
    if (firstPostedAt.getTime() >= localInstant(notice.meetingDate, notice.startTime, timeZone).getTime()) {
      throw new CommandRefused(this.name, "It was posted on the previous website before the meeting, so the time must be before the meeting starts.");
    }

    let evidence: StoredFile | null = null;
    if (input.evidence?.uploadId.trim()) {
      try {
        evidence = await keepUpload({
          uploadId: input.evidence.uploadId,
          types: PREVIOUS_WEBSITE_EVIDENCE_TYPES,
          maxBytes: MAX_FILE_BYTES,
          fileName: optionalText(input.evidence.fileName),
        });
      } catch (error) {
        if (error instanceof FileRefused) throw new CommandRefused(this.name, `The evidence: ${error.message}`);
        throw error;
      }
    }

    const latest = await tx
      .selectFrom("noticePreviousPosting")
      .select("version")
      .where("noticeId", "=", notice.id)
      .orderBy("version", "desc")
      .executeTakeFirst();
    const version = (latest?.version ?? 0) + 1;
    await tx
      .insertInto("noticePreviousPosting")
      .values({
        id: randomUUID(),
        associationId,
        noticeId: notice.id,
        version,
        firstPostedAt,
        evidenceFileId: evidence?.id ?? null,
        recordedAt: now,
        recorderId: actor.id,
        recorderName: actor.name,
      })
      .execute();
    return {
      output: { version, firstPostedAt, evidenceFileId: evidence?.id ?? null },
      audit: {
        noticeId: notice.id,
        version,
        firstPostedAt: firstPostedAt.toISOString(),
        evidence: evidence
          ? {
              fileId: evidence.id,
              fileName: evidence.fileName ?? undefined,
              contentType: evidence.contentType,
              sizeBytes: evidence.sizeBytes,
              sha256: evidence.sha256,
            }
          : undefined,
      },
    };
  },
});

// ---------------------------------------------------------------------------
// Publish and correct (D-010, D-011, D-025, D-075, D-077, D-081)
// ---------------------------------------------------------------------------

export interface PublishOutput {
  version: number;
  /** Null for an emergency, which has no deadline (D-078). */
  websiteDeadline: Date | null;
  late: boolean;
}

/**
 * Publishes the working copy as the Notice's next version: the first Publish, or
 * a correction. A correction must change something the Notice says, and its late
 * check is its own, made now against the meeting as corrected (D-081).
 */
export const publishNotice = defineCommand<
  { associationId: string; noticeId: string; acknowledgeLate?: boolean },
  PublishOutput
>({
  name: "notice.publish",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    const notice = await workingNotice(tx, this.name, input.noticeId);

    // The one refusal (D-075): nothing is published while the Public Site isn't live.
    const status = await siteStatus(tx, associationId);
    if (status === "not_launched") {
      throw new CommandRefused(this.name, "The Public Site hasn't launched yet, so nothing can be published.");
    }
    if (status === "offline") {
      throw new CommandRefused(this.name, "The Public Site is offline, so nothing can be published.");
    }

    // A Notice must name its authorising director and identify its business.
    if (!notice.authorisingDirector) {
      throw new CommandRefused(this.name, "Type the authorising director's name before publishing.");
    }
    const words = await associationWords(tx, associationId);
    if (notice.meetingKind === "special" && !notice.purposes) {
      throw new CommandRefused(
        this.name,
        words.chapter === "718"
          ? "State the purposes of the special meeting before publishing."
          : "State the purposes of the special meeting before publishing. The notice must include them (§ 720.306(4)).",
      );
    }
    if (notice.meetingKind === "adjourned" && !notice.adjournedFromNoticeId) {
      throw new CommandRefused(this.name, "Choose the Notice of the meeting that was adjourned before publishing.");
    }
    // The one hard stop in the condominium work, for both chapters (D-272): the
    // three are part of what "held by video conference" means.
    const missing = videoConferenceMissing(notice);
    if (missing.length > 0) {
      throw new CommandRefused(
        this.name,
        `This meeting is held by video conference, so its Notice must give the meeting link, a conference telephone number and the physical address. Add the ${listOf(missing)} before publishing.`,
      );
    }
    if (notice.agenda.length === 0) {
      throw new CommandRefused(this.name, "Add at least one Agenda Item before publishing.");
    }
    // A conflict or amendment item keeps its documents, but discarding changes can bring one back without them.
    const documents = await agendaDocuments(tx, notice.id);
    const bare = notice.agenda.find((item) => documentRequired(item.kind, words) && !documents.has(item.id));
    if (bare) throw new CommandRefused(this.name, `"${bare.title}": ${documentRequired(bare.kind, words)}`);

    // A correction changes what the Notice says, not only its publication record.
    const latest = (await publishedVersions(tx, associationId, notice.id)).get(notice.id)?.at(-1);
    const changes = latest ? changedParts(latest.content, notice) : null;
    if (latest && changes?.length === 0) {
      throw new CommandRefused(
        this.name,
        `Nothing on this Notice has changed since version ${latest.version} was published.`,
      );
    }

    const association = await tx
      .selectFrom("association")
      .select(["timeZone", "membersMeetingNoticeDays", "boardMeetingBylawsOwnRule", "governingChapter"])
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow()
      .then(withChapter);
    const firstPosted = firstPostedOnPreviousWebsite(
      (await previousWebsitePostings(tx, associationId, notice.id)).get(notice.id),
    );
    const { websiteDeadline, late, lateWarning, noticedEarlier } = deadlineOf(notice, {
      startsAt: localInstant(notice.meetingDate, notice.startTime, association.timeZone),
      timeZone: association.timeZone,
      settings: association,
      publishAt: now,
      firstPostedOnPreviousWebsite: firstPosted,
    });
    // Late is a warning, never a refusal (D-025): it only has to be acknowledged.
    // Noticed earlier on the previous website, there is no warning to acknowledge (D-144).
    if (lateWarning && !input.acknowledgeLate) {
      throw new CommandRefused(
        this.name,
        `This Notice is late: the calculated deadline was ${formatInstant(websiteDeadline!, association.timeZone)}. ` +
          "Acknowledge the late warning to publish it.",
      );
    }

    // A warning, never a refusal (D-267): the audit records that it was shown.
    const ownerQuestions = await ownerQuestionsWarningFor(tx, associationId, notice);

    const versionId = randomUUID();
    const version = (latest?.version ?? 0) + 1;
    await tx
      .insertInto("noticeVersion")
      .values({
        id: versionId,
        associationId,
        noticeId: notice.id,
        version,
        publishedAt: now,
        publisherId: actor.id,
        publisherName: actor.name,
        authorisingDirector: notice.authorisingDirector,
        emergencyReason: notice.emergencyReason,
        meetingType: notice.meetingType,
        meetingKind: notice.meetingKind,
        meetingDate: notice.meetingDate,
        startTime: notice.startTime,
        timeZone: association.timeZone,
        place: notice.place,
        videoConference: notice.videoConference,
        meetingLink: notice.meetingLink,
        conferencePhone: notice.conferencePhone,
        remoteJoining: notice.remoteJoining,
        otherInformation: notice.otherInformation,
        relatedNoticeId: notice.relatedNoticeId,
        purposes: notice.purposes,
        adjournedFromNoticeId: notice.adjournedFromNoticeId,
        announcedBeforeAdjournment: notice.announcedBeforeAdjournment,
        websiteDeadline,
        late,
      })
      .execute();
    await tx
      .insertInto("noticeVersionAgendaItem")
      .values(
        notice.agenda.map((item) => ({
          associationId,
          noticeVersionId: versionId,
          agendaItemId: item.id,
          position: item.position,
          ...agendaItemFields(item),
        })),
      )
      .execute();

    return {
      output: { version, websiteDeadline, late },
      audit: {
        noticeId: notice.id,
        version,
        changes: changes ?? undefined,
        authorisingDirector: notice.authorisingDirector,
        emergencyReason: notice.emergencyReason ?? undefined,
        websiteDeadline: websiteDeadline?.toISOString() ?? null,
        late,
        lateWarningAcknowledged: lateWarning ? true : undefined,
        noticedEarlierOnPreviousWebsite: noticedEarlier ? firstPosted!.toISOString() : undefined,
        ownerQuestionsWarning: ownerQuestions?.id,
      },
    };
  },
});

/**
 * What a Notice held by video conference still lacks of the meeting link, the
 * conference telephone number and the physical address (D-272); nothing for one
 * that isn't. The place is always given, so in practice it is the first two.
 */
export function videoConferenceMissing(notice: {
  videoConference: boolean;
  meetingLink: string | null;
  conferencePhone: string | null;
  place: string;
}): string[] {
  if (!notice.videoConference) return [];
  return [
    ...(notice.meetingLink ? [] : ["meeting link"]),
    ...(notice.conferencePhone ? [] : ["conference telephone number"]),
    ...(notice.place.trim() ? [] : ["physical address"]),
  ];
}

/** "meeting link and conference telephone number" */
function listOf(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Puts a published Notice's working copy back to its latest version, dropping unpublished changes. */
export const discardNoticeChanges = defineCommand<{ associationId: string; noticeId: string }, void>({
  name: "notice.discard_changes",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, associationId }, { noticeId }) {
    const notice = await workingNotice(tx, this.name, noticeId);
    const latest = (await publishedVersions(tx, associationId, noticeId)).get(noticeId)?.at(-1);
    if (!latest) throw new CommandRefused(this.name, "A draft has no published version to go back to.");
    const changes = changedParts(latest.content, notice);
    // The authorising director and an emergency's reason are part of the publication
    // record, not of what the Notice says, but they go back too.
    const recordChanges = [
      ...(notice.authorisingDirector !== latest.authorisingDirector ? ["authorisingDirector"] : []),
      ...(notice.emergencyReason !== latest.emergencyReason ? ["emergencyReason"] : []),
    ];
    if (changes.length === 0 && recordChanges.length === 0) {
      throw new CommandRefused(this.name, "There are no unpublished changes to discard.");
    }

    const { content } = latest;
    await tx
      .updateTable("notice")
      .set({
        meetingKind: content.meetingKind,
        meetingDate: content.meetingDate,
        startTime: content.startTime,
        place: content.place,
        videoConference: content.videoConference,
        meetingLink: content.meetingLink,
        conferencePhone: content.conferencePhone,
        remoteJoining: content.remoteJoining,
        otherInformation: content.otherInformation,
        relatedNoticeId: content.relatedNoticeId,
        purposes: content.purposes,
        adjournedFromNoticeId: content.adjournedFromNoticeId,
        announcedBeforeAdjournment: content.announcedBeforeAdjournment,
        authorisingDirector: latest.authorisingDirector,
        emergencyReason: latest.emergencyReason,
      })
      .where("id", "=", noticeId)
      .execute();
    // Every item comes off the agenda, then the published ones go back as published.
    // The positions' uniqueness is checked at commit.
    await tx.updateTable("agendaItem").set({ position: null }).where("noticeId", "=", noticeId).execute();
    for (const item of content.agenda) {
      await tx
        .updateTable("agendaItem")
        .set({ position: item.position, ...agendaItemFields(item) })
        .where("id", "=", item.id)
        .execute();
    }
    return {
      output: undefined,
      audit: { noticeId, version: latest.version, discarded: [...changes, ...recordChanges] },
    };
  },
});

// ---------------------------------------------------------------------------
// Withdraw (D-011, D-081)
// ---------------------------------------------------------------------------

/**
 * Withdraws a published Notice, with a stated reason. It stays on the Notices
 * Page, marked withdrawn, until the meeting date, and can't be changed again.
 * Once the meeting has started there is nothing left to withdraw.
 */
export const withdrawNotice = defineCommand<{ associationId: string; noticeId: string; reason: string }, void>({
  name: "notice.withdraw",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    const notice = await tx.selectFrom("notice").select("id").where("id", "=", input.noticeId).executeTakeFirst();
    if (!notice) throw new CommandRefused(this.name, "There is no such Notice.");
    if ((await withdrawals(tx, associationId, notice.id)).has(notice.id)) {
      throw new CommandRefused(this.name, "This Notice has already been withdrawn.");
    }
    const latest = (await publishedVersions(tx, associationId, notice.id)).get(notice.id)?.at(-1);
    if (!latest) throw new CommandRefused(this.name, "Only a published Notice can be withdrawn.");

    const { timeZone } = await tx
      .selectFrom("association")
      .select("timeZone")
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();
    if (localInstant(latest.content.meetingDate, latest.content.startTime, timeZone) <= now) {
      throw new CommandRefused(this.name, "The meeting has already started, so its Notice can't be withdrawn.");
    }
    const reason = optionalText(input.reason);
    if (!reason) throw new CommandRefused(this.name, "Give the reason for withdrawing this Notice.");

    await tx
      .insertInto("noticeWithdrawal")
      .values({
        associationId,
        noticeId: notice.id,
        withdrawnAt: now,
        withdrawnById: actor.id,
        withdrawnByName: actor.name,
        reason,
      })
      .execute();
    return { output: undefined, audit: { noticeId: notice.id, version: latest.version, reason } };
  },
});

// ---------------------------------------------------------------------------
// Reading the working copy
// ---------------------------------------------------------------------------

/**
 * A Notice whose working copy can still change: a draft, or a published Notice
 * taking a correction. A withdrawn Notice never changes again (D-081).
 */
async function workingNotice(tx: Tx, command: string, noticeId: string) {
  const notice = await workingContent(tx, noticeId);
  if (!notice) throw new CommandRefused(command, "There is no such Notice.");
  const withdrawn = await tx
    .selectFrom("noticeWithdrawal")
    .select("noticeId")
    .where("noticeId", "=", noticeId)
    .executeTakeFirst();
  if (withdrawn) throw new CommandRefused(command, "This Notice has been withdrawn, so it can't be changed.");
  return notice;
}

/** An item on the working copy's agenda, with its Notice. */
async function workingItem(tx: Tx, command: string, noticeId: string, agendaItemId: string) {
  const notice = await workingNotice(tx, command, noticeId);
  const item = notice.agenda.find((other) => other.id === agendaItemId);
  if (!item) throw new CommandRefused(command, "That item is not on this Notice's agenda.");
  return { notice, item };
}

/** A document on an item of the working copy, with the item's other documents. */
async function workingDocument(
  tx: Tx,
  command: string,
  input: { noticeId: string; agendaItemId: string; documentId: string },
) {
  const { notice, item } = await workingItem(tx, command, input.noticeId, input.agendaItemId);
  const documents = (await agendaDocuments(tx, input.noticeId)).get(item.id) ?? [];
  const document = documents.find((other) => other.id === input.documentId);
  if (!document) throw new CommandRefused(command, "That document is not on this item.");
  return { notice, item, document, documents };
}
