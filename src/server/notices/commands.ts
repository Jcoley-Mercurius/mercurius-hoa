import { randomUUID } from "node:crypto";

import { formatInstant } from "@/lib/format";
import { siteStatus } from "@/server/associations/site-status";
import { clockTime, localInstant } from "@/server/clock/calendar";
import { CommandRefused, defineCommand } from "@/server/commands/command";
import { isCalendarDate, isClockTime, optionalText, requiredText } from "@/server/commands/fields";
import type { Tx } from "@/server/db/database";
import type { Json } from "@/server/db/schema.generated";
import { noticeDeadline } from "./deadline";

/**
 * Drafting and publishing a Board Meeting Notice (D-010, D-025, D-075, D-077).
 *
 * A draft edits freely. Publish writes an insert-only version carrying who
 * published it, when, the typed authorising director and the late check made at
 * that moment. A late Publish needs its warning acknowledged and then succeeds;
 * the only refusal is a Public Site that isn't live. Corrections, withdrawal,
 * flags, emergencies and Members' Meetings come with later tickets.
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
      .values({
        id: noticeId,
        associationId,
        createdAt: now,
        meetingType: input.meetingType,
        meetingKind: "regular",
        ...details,
      })
      .execute();
    return {
      output: { noticeId },
      audit: { noticeId, meetingType: input.meetingType, meetingKind: "regular", ...details },
    };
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
    const current = await draftNotice(tx, this.name, noticeId);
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
  return {
    meetingDate,
    startTime,
    place: requiredText(command, "The place", details.place),
    remoteJoining: optionalText(details.remoteJoining),
    otherInformation: optionalText(details.otherInformation),
    authorisingDirector: optionalText(details.authorisingDirector),
  };
}

// ---------------------------------------------------------------------------
// Agenda Items on the draft (D-076: plain items for now)
// ---------------------------------------------------------------------------

export const addAgendaItem = defineCommand<
  { associationId: string; noticeId: string; title: string; description?: string | null },
  { agendaItemId: string }
>({
  name: "notice.add_agenda_item",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, associationId }, input) {
    await draftNotice(tx, this.name, input.noticeId);
    const title = requiredText(this.name, "The item's title", input.title);
    const description = optionalText(input.description);
    const position = (await draftAgenda(tx, input.noticeId)).length + 1;
    const agendaItemId = randomUUID();
    await tx
      .insertInto("agendaItem")
      .values({ id: agendaItemId, associationId, noticeId: input.noticeId, createdAt: now, position, title, description })
      .execute();
    return { output: { agendaItemId }, audit: { noticeId: input.noticeId, agendaItemId, position, title, description } };
  },
});

export const editAgendaItem = defineCommand<
  { associationId: string; noticeId: string; agendaItemId: string; title: string; description?: string | null },
  void
>({
  name: "notice.edit_agenda_item",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx }, input) {
    const item = await draftItem(tx, this.name, input.noticeId, input.agendaItemId);
    const title = requiredText(this.name, "The item's title", input.title);
    const description = optionalText(input.description);
    const changed: Record<string, Json> = {};
    if (title !== item.title) changed.title = { from: item.title, to: title };
    if (description !== item.description) changed.description = { from: item.description, to: description };
    if (Object.keys(changed).length === 0) throw new CommandRefused(this.name, "Nothing would change.");

    await tx.updateTable("agendaItem").set({ title, description }).where("id", "=", item.id).execute();
    return { output: undefined, audit: { noticeId: input.noticeId, agendaItemId: item.id, changes: changed } };
  },
});

export const moveAgendaItem = defineCommand<
  { associationId: string; noticeId: string; agendaItemId: string; direction: "up" | "down" },
  void
>({
  name: "notice.move_agenda_item",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx }, input) {
    const item = await draftItem(tx, this.name, input.noticeId, input.agendaItemId);
    const agenda = await draftAgenda(tx, input.noticeId);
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
    const item = await draftItem(tx, this.name, input.noticeId, input.agendaItemId);
    await tx.updateTable("agendaItem").set({ position: null }).where("id", "=", item.id).execute();
    for (const later of (await draftAgenda(tx, input.noticeId)).filter((other) => other.position > item.position)) {
      await tx.updateTable("agendaItem").set({ position: later.position - 1 }).where("id", "=", later.id).execute();
    }
    return {
      output: undefined,
      audit: { noticeId: input.noticeId, agendaItemId: item.id, position: item.position, title: item.title },
    };
  },
});

// ---------------------------------------------------------------------------
// Publish (D-010, D-025, D-075, D-077)
// ---------------------------------------------------------------------------

export interface PublishOutput {
  version: number;
  websiteDeadline: Date;
  late: boolean;
}

export const publishNotice = defineCommand<
  { associationId: string; noticeId: string; acknowledgeLate?: boolean },
  PublishOutput
>({
  name: "notice.publish",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    const notice = await draftNotice(tx, this.name, input.noticeId);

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
    const agenda = await draftAgenda(tx, notice.id);
    if (agenda.length === 0) throw new CommandRefused(this.name, "Add at least one Agenda Item before publishing.");

    const association = await tx
      .selectFrom("association")
      .select(["timeZone", "membersMeetingNoticeDays", "boardMeetingBylawsOwnRule"])
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();
    const { websiteDeadline, late } = noticeDeadline({
      meetingType: notice.meetingType,
      startsAt: localInstant(notice.meetingDate, notice.startTime, association.timeZone),
      timeZone: association.timeZone,
      settings: association,
      publishAt: now,
    });
    // Late is a warning, never a refusal (D-025): it only has to be acknowledged.
    if (late && !input.acknowledgeLate) {
      throw new CommandRefused(
        this.name,
        `This Notice is late: the calculated deadline was ${formatInstant(websiteDeadline, association.timeZone)}. ` +
          "Acknowledge the late warning to publish it.",
      );
    }

    const versionId = randomUUID();
    const version = 1;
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
        meetingType: notice.meetingType,
        meetingKind: notice.meetingKind,
        meetingDate: notice.meetingDate,
        startTime: notice.startTime,
        timeZone: association.timeZone,
        place: notice.place,
        remoteJoining: notice.remoteJoining,
        otherInformation: notice.otherInformation,
        websiteDeadline,
        late,
      })
      .execute();
    await tx
      .insertInto("noticeVersionAgendaItem")
      .values(
        agenda.map((item) => ({
          associationId,
          noticeVersionId: versionId,
          agendaItemId: item.id,
          position: item.position,
          title: item.title,
          description: item.description,
        })),
      )
      .execute();

    return {
      output: { version, websiteDeadline, late },
      audit: {
        noticeId: notice.id,
        version,
        authorisingDirector: notice.authorisingDirector,
        websiteDeadline: websiteDeadline.toISOString(),
        late,
        lateWarningAcknowledged: late ? true : undefined,
      },
    };
  },
});

// ---------------------------------------------------------------------------
// Reading the draft
// ---------------------------------------------------------------------------

/** A Notice that is still a draft. A published one changes only by correction (D-081). */
async function draftNotice(tx: Tx, command: string, noticeId: string) {
  const notice = await tx
    .selectFrom("notice")
    .select([
      "id",
      "meetingType",
      "meetingKind",
      "meetingDate",
      "startTime",
      "place",
      "remoteJoining",
      "otherInformation",
      "authorisingDirector",
    ])
    .where("id", "=", noticeId)
    .executeTakeFirst();
  if (!notice) throw new CommandRefused(command, "There is no such Notice.");
  if (notice.meetingType !== "board_meeting") throw new CommandRefused(command, "Only Board Meeting Notices can be drafted yet.");
  const published = await tx
    .selectFrom("noticeVersion")
    .select("id")
    .where("noticeId", "=", noticeId)
    .limit(1)
    .executeTakeFirst();
  if (published) throw new CommandRefused(command, "This Notice is published, so it is no longer a draft.");
  return { ...notice, meetingType: notice.meetingType, startTime: clockTime(notice.startTime) };
}

/** The draft's agenda, in order. */
async function draftAgenda(tx: Tx, noticeId: string) {
  const rows = await tx
    .selectFrom("agendaItem")
    .select(["id", "position", "title", "description"])
    .where("noticeId", "=", noticeId)
    .where("position", "is not", null)
    .orderBy("position")
    .execute();
  return rows.map((row) => ({ ...row, position: row.position! }));
}

async function draftItem(tx: Tx, command: string, noticeId: string, agendaItemId: string) {
  await draftNotice(tx, command, noticeId);
  const item = (await draftAgenda(tx, noticeId)).find((other) => other.id === agendaItemId);
  if (!item) throw new CommandRefused(command, "That item is not on this Notice's agenda.");
  return item;
}
