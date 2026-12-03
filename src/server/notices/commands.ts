import { randomUUID } from "node:crypto";

import { formatInstant } from "@/lib/format";
import { siteStatus } from "@/server/associations/site-status";
import { localInstant } from "@/server/clock/calendar";
import { CommandRefused, defineCommand, type CommandContext } from "@/server/commands/command";
import { isCalendarDate, isClockTime, optionalText, requiredText } from "@/server/commands/fields";
import type { Tx } from "@/server/db/database";
import type { AgendaItemKind, ClosedSessionSubject, Json } from "@/server/db/schema.generated";
import { FileRefused, MAX_FILE_BYTES, type StoredFile } from "@/server/files/file-store";
import {
  AGENDA_ITEM_FIELDS,
  agendaDocuments,
  agendaItemFields,
  changedParts,
  publishedVersions,
  withdrawals,
  workingContent,
  type AgendaItemFields,
} from "./content";
import { noticeDeadline, type BoardMeetingKind } from "./deadline";

/**
 * Drafting, publishing, correcting and withdrawing a Board Meeting Notice (D-010,
 * D-011, D-025, D-075, D-077, D-081).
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
 * deadline (D-078). Members' Meetings come with a later ticket.
 */

/** What a Notice says about its meeting (D-075). */
export interface MeetingDetails {
  /** The meeting's date, YYYY-MM-DD, on the Association's own calendar. */
  meetingDate: string;
  /** The start time, HH:MM on the 24-hour clock, in the Association's time zone. */
  startTime: string;
  /** Free text: the room and address. */
  place: string;
  remoteJoining?: string | null;
  otherInformation?: string | null;
  /** Typed, not a director login (D-010). Publish requires it. */
  authorisingDirector?: string | null;
  /** Regular unless the Board meets in an emergency (D-078). */
  meetingKind?: BoardMeetingKind;
  /** Why it is an emergency: required for one, kept in the Workspace and never on the Notices Page. */
  emergencyReason?: string | null;
}

// ---------------------------------------------------------------------------
// The draft
// ---------------------------------------------------------------------------

export const createNotice = defineCommand<
  { associationId: string; meetingType: "board_meeting"; details: MeetingDetails },
  { noticeId: string }
>({
  name: "notice.create",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, associationId }, input) {
    const details = meetingDetails(this.name, input.details);
    const noticeId = randomUUID();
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
  async execute({ tx }, { noticeId, changes }) {
    const current = await workingNotice(tx, this.name, noticeId);
    const next = meetingDetails(this.name, { ...current, ...changes });

    const changed: Record<string, Json> = {};
    for (const [field, value] of Object.entries(next) as [keyof typeof next, Json][]) {
      if (current[field] !== value) changed[field] = { from: current[field], to: value };
    }
    if (Object.keys(changed).length === 0) throw new CommandRefused(this.name, "Nothing would change.");

    await tx.updateTable("notice").set(next).where("id", "=", noticeId).execute();
    return { output: undefined, audit: { noticeId, changes: changed } };
  },
});

function meetingDetails(command: string, details: MeetingDetails) {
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
  const meetingKind = details.meetingKind ?? "regular";
  if (meetingKind !== "regular" && meetingKind !== "emergency") {
    throw new CommandRefused(command, "A Board Meeting is either regular or an emergency.");
  }
  const emergencyReason = meetingKind === "emergency" ? optionalText(details.emergencyReason) : null;
  if (meetingKind === "emergency" && !emergencyReason) {
    throw new CommandRefused(command, "Give the reason for meeting in an emergency. It stays in the Workspace.");
  }
  return {
    meetingKind,
    emergencyReason,
    meetingDate,
    startTime,
    place: requiredText(command, "The place", details.place),
    remoteJoining: optionalText(details.remoteJoining),
    otherInformation: optionalText(details.otherInformation),
    authorisingDirector: optionalText(details.authorisingDirector),
  };
}

// ---------------------------------------------------------------------------
// Agenda Items on the draft (D-076)
// ---------------------------------------------------------------------------

/**
 * What an Agenda Item says. The kind and flags default to plain business. An
 * Owner petition is flagged by giving the date it was received.
 */
export interface AgendaItemDetails {
  title: string;
  description?: string | null;
  kind?: AgendaItemKind;
  /** Required for a closed session (§ 720.303(2)(b), L-24). */
  closedSessionSubject?: ClosedSessionSubject | null;
  /** The Assessment flag (§ 720.303(2)(c)2): a regular or special assessment. */
  assessment?: "regular" | "special" | null;
  /** Required with the Assessment flag: "the nature of the assessments". */
  assessmentNature?: string | null;
  /** The Parcel-use rule change flag (§ 720.303(2)(c)2). */
  parcelUseRuleChange?: boolean;
  /** The Owner petition flag (§ 720.303(2)(d)): the date the petition was received, YYYY-MM-DD. */
  petitionReceivedOn?: string | null;
  /** Required on a Manager conflict item (§ 468.4335(3)), with the description. */
  conflictDisclosure?: string | null;
}

/** A document to attach: an upload, and the title the Workspace lists it by. */
export interface AgendaDocumentUpload {
  uploadId: string;
  title: string;
}

/** Documents attached to an Agenda Item are PDFs, such as the contracts on a conflict item. */
const AGENDA_DOCUMENT_TYPES = ["pdf"] as const;

const CONFLICT_NEEDS_DOCUMENTS =
  "Attach a copy of every contract and transactional document for the proposed activity (§ 468.4335(3)).";

/**
 * Adds an item at the end of the draft's agenda. A Manager conflict item is
 * saved only with its documents attached (§ 468.4335(3)).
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
    await workingNotice(tx, this.name, input.noticeId);
    const fields = agendaItemDetails(this.name, input);
    const uploads = input.documents ?? [];
    if (fields.kind === "manager_conflict" && uploads.length === 0) {
      throw new CommandRefused(this.name, CONFLICT_NEEDS_DOCUMENTS);
    }
    const position = (await workingAgenda(tx, input.noticeId)).length + 1;
    const agendaItemId = randomUUID();
    await tx
      .insertInto("agendaItem")
      .values({ id: agendaItemId, associationId, noticeId: input.noticeId, createdAt: now, position, ...fields })
      .execute();
    const documents = [];
    for (const upload of uploads) documents.push(await attachDocument(this.name, context, agendaItemId, upload));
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
  async execute({ tx }, input) {
    const item = await workingItem(tx, this.name, input.noticeId, input.agendaItemId);
    const fields = agendaItemDetails(this.name, input);
    const changed: Record<string, Json> = {};
    for (const field of AGENDA_ITEM_FIELDS) {
      if (fields[field] !== item[field]) changed[field] = { from: item[field], to: fields[field] };
    }
    if (Object.keys(changed).length === 0) throw new CommandRefused(this.name, "Nothing would change.");
    if (fields.kind === "manager_conflict" && !(await agendaDocuments(tx, input.noticeId)).has(item.id)) {
      throw new CommandRefused(this.name, CONFLICT_NEEDS_DOCUMENTS);
    }

    await tx.updateTable("agendaItem").set(fields).where("id", "=", item.id).execute();
    return { output: undefined, audit: { noticeId: input.noticeId, agendaItemId: item.id, changes: changed } };
  },
});

/** The item as the Manager gave it, checked against D-076's rules for its kind and flags. */
function agendaItemDetails(command: string, input: AgendaItemDetails): AgendaItemFields {
  const title = requiredText(command, "The item's title", input.title);
  const description = optionalText(input.description);

  const kind = input.kind ?? "business";
  if (!["business", "manager_conflict", "closed_session"].includes(kind)) {
    throw new CommandRefused(command, "An item is business, a Manager conflict item or a closed session.");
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
    throw new CommandRefused(command, "State the nature of the assessment. The Notice must include it (§ 720.303(2)(c)2).");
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
    conflictDisclosure,
  };
}

// ---------------------------------------------------------------------------
// Documents on an Agenda Item (D-076, D-080): kept in the Workspace
// ---------------------------------------------------------------------------

/**
 * Attaches a PDF to an item on the working copy. Documents don't version the
 * Notice (D-080), so attaching one to a published Notice is not a correction.
 * It stays in the Workspace; posting it is a later ticket's.
 */
export const attachAgendaDocument = defineCommand<
  { associationId: string; noticeId: string; agendaItemId: string } & AgendaDocumentUpload,
  { documentId: string; fileId: string }
>({
  name: "notice.attach_agenda_document",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const item = await workingItem(context.tx, this.name, input.noticeId, input.agendaItemId);
    const { documentId, fileId, audit } = await attachDocument(this.name, context, item.id, input);
    return { output: { documentId, fileId }, audit: { noticeId: input.noticeId, agendaItemId: item.id, ...audit } };
  },
});

/** Takes a document off an item. Its record and file are kept. A conflict item keeps at least one. */
export const removeAgendaDocument = defineCommand<
  { associationId: string; noticeId: string; agendaItemId: string; documentId: string },
  void
>({
  name: "notice.remove_agenda_document",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now }, input) {
    const item = await workingItem(tx, this.name, input.noticeId, input.agendaItemId);
    const documents = (await agendaDocuments(tx, input.noticeId)).get(item.id) ?? [];
    const document = documents.find((other) => other.id === input.documentId);
    if (!document) throw new CommandRefused(this.name, "That document is not on this item.");
    if (item.kind === "manager_conflict" && documents.length === 1) {
      throw new CommandRefused(
        this.name,
        "A Manager conflict item keeps at least one contract or transactional document. Attach its replacement first.",
      );
    }
    await tx.updateTable("agendaItemDocument").set({ removedAt: now }).where("id", "=", document.id).execute();
    return {
      output: undefined,
      audit: { noticeId: input.noticeId, agendaItemId: item.id, documentId: document.id, title: document.title },
    };
  },
});

async function attachDocument(
  command: string,
  { tx, now, associationId, keepUpload }: CommandContext,
  agendaItemId: string,
  upload: AgendaDocumentUpload,
) {
  const title = requiredText(command, "The document's title", upload.title);
  let file: StoredFile;
  try {
    file = await keepUpload({ uploadId: upload.uploadId, types: AGENDA_DOCUMENT_TYPES, maxBytes: MAX_FILE_BYTES });
  } catch (error) {
    if (error instanceof FileRefused) throw new CommandRefused(command, `${title}: ${error.message}`);
    throw error;
  }
  const documentId = randomUUID();
  await tx
    .insertInto("agendaItemDocument")
    .values({ id: documentId, associationId, agendaItemId, fileId: file.id, title, attachedAt: now })
    .execute();
  return {
    documentId,
    fileId: file.id,
    audit: { documentId, title, fileId: file.id, contentType: file.contentType, sizeBytes: file.sizeBytes, sha256: file.sha256 },
  };
}

export const moveAgendaItem = defineCommand<
  { associationId: string; noticeId: string; agendaItemId: string; direction: "up" | "down" },
  void
>({
  name: "notice.move_agenda_item",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx }, input) {
    const item = await workingItem(tx, this.name, input.noticeId, input.agendaItemId);
    const agenda = await workingAgenda(tx, input.noticeId);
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
    const item = await workingItem(tx, this.name, input.noticeId, input.agendaItemId);
    await tx.updateTable("agendaItem").set({ position: null }).where("id", "=", item.id).execute();
    for (const later of (await workingAgenda(tx, input.noticeId)).filter((other) => other.position > item.position)) {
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
    if (notice.agenda.length === 0) {
      throw new CommandRefused(this.name, "Add at least one Agenda Item before publishing.");
    }
    // A conflict item keeps its documents, but discarding changes can bring one back without them.
    const documents = await agendaDocuments(tx, notice.id);
    const bare = notice.agenda.find((item) => item.kind === "manager_conflict" && !documents.has(item.id));
    if (bare) throw new CommandRefused(this.name, `"${bare.title}": ${CONFLICT_NEEDS_DOCUMENTS}`);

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
      .select(["timeZone", "membersMeetingNoticeDays", "boardMeetingBylawsOwnRule"])
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();
    const { websiteDeadline, late } = noticeDeadline({
      meetingType: notice.meetingType,
      meetingKind: notice.meetingKind,
      agenda: notice.agenda,
      startsAt: localInstant(notice.meetingDate, notice.startTime, association.timeZone),
      timeZone: association.timeZone,
      settings: association,
      publishAt: now,
    });
    // Late is a warning, never a refusal (D-025): it only has to be acknowledged.
    if (late && !input.acknowledgeLate) {
      throw new CommandRefused(
        this.name,
        `This Notice is late: the calculated deadline was ${formatInstant(websiteDeadline!, association.timeZone)}. ` +
          "Acknowledge the late warning to publish it.",
      );
    }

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
        remoteJoining: notice.remoteJoining,
        otherInformation: notice.otherInformation,
        relatedNoticeId: notice.relatedNoticeId,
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
        lateWarningAcknowledged: late ? true : undefined,
      },
    };
  },
});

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
        remoteJoining: content.remoteJoining,
        otherInformation: content.otherInformation,
        relatedNoticeId: content.relatedNoticeId,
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
  if (notice.meetingType !== "board_meeting") throw new CommandRefused(command, "Only Board Meeting Notices can be drafted yet.");
  const withdrawn = await tx
    .selectFrom("noticeWithdrawal")
    .select("noticeId")
    .where("noticeId", "=", noticeId)
    .executeTakeFirst();
  if (withdrawn) throw new CommandRefused(command, "This Notice has been withdrawn, so it can't be changed.");
  // A Board Meeting's kind is regular or emergency; the table allows nothing else for one.
  return { ...notice, meetingType: notice.meetingType, meetingKind: notice.meetingKind as BoardMeetingKind };
}

/** The working copy's agenda, in order. */
async function workingAgenda(tx: Tx, noticeId: string) {
  const rows = await tx
    .selectFrom("agendaItem")
    .select(["id", "position", ...AGENDA_ITEM_FIELDS])
    .where("noticeId", "=", noticeId)
    .where("position", "is not", null)
    .orderBy("position")
    .execute();
  return rows.map((row) => ({ ...row, position: row.position! }));
}

async function workingItem(tx: Tx, command: string, noticeId: string, agendaItemId: string) {
  await workingNotice(tx, command, noticeId);
  const item = (await workingAgenda(tx, noticeId)).find((other) => other.id === agendaItemId);
  if (!item) throw new CommandRefused(command, "That item is not on this Notice's agenda.");
  return item;
}
