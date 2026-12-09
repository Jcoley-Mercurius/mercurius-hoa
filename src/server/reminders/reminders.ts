import { meetingName, meetingWhen } from "@/lib/meetings";
import { addDays, localDate, localInstant } from "@/server/clock/calendar";
import type { BidRequestState, MeetingKind, MeetingType } from "@/server/db/schema.generated";
import { deadlineOf, type AgendaFlags, type NoticeSettings } from "@/server/notices/deadline";

/**
 * The Reminders module (pure, no I/O). From a snapshot of an Association's
 * records, the stored actions on Reminders and "now", it works out each open
 * Reminder: what is needed, on which record, by when, which group it falls in,
 * and what the Manager may record about it (D-133 to D-136, D-139). No Reminder
 * is ever stored; fixing the record clears it for every Manager at once.
 *
 * A Reminder never prevents an action. It is not a warning at the moment of an
 * action, and not a checklist line itself: an unticked line raises one (D-133).
 */

/** The D-139 catalogue lines this module raises so far. */
export type ReminderCode = "N1" | "B1" | "B3";

/**
 * How a Reminder clears (D-135):
 * - "condition": when its record no longer meets the condition;
 * - "event": also when any Manager opens its record after the event;
 * - "checklist": when its line is ticked, or closed as Not done once overdue.
 */
export type ReminderKind = "condition" | "event" | "checklist";

/** Overdue, Due within 7 days, or Later, which takes every line with no deadline (D-134). */
export type ReminderGroup = "overdue" | "due_soon" | "later";

export const REMINDER_GROUPS: readonly ReminderGroup[] = ["overdue", "due_soon", "later"];

/** "Due within 7 days" (D-134). */
export const DUE_SOON_DAYS = 7;

/**
 * When a Reminder is due: an instant (a Notice's website deadline), a day on the
 * Association's calendar (a bid due date), or no deadline.
 */
export type Due = { kind: "instant"; at: Date } | { kind: "date"; on: string } | null;

/** The record a Reminder is about, which its line links to. */
export interface ReminderRecord {
  kind: "notice" | "bid_request";
  id: string;
  /** How the record is named on the line, such as the Bid Request's title. */
  name: string;
}

/** The last Manager to act on a record, from the audit log (D-134). */
export interface LastActed {
  name: string;
  at: Date;
}

/** A Notice with no published version yet: a draft (D-010). */
export interface DraftNotice {
  id: string;
  meetingType: MeetingType;
  meetingKind: MeetingKind;
  meetingDate: string;
  startTime: string;
  announcedBeforeAdjournment: boolean;
  /** Its working copy's Agenda Items' flags (D-076). */
  agenda: readonly AgendaFlags[];
}

export interface SnapshotBidRequest {
  id: string;
  title: string;
  state: BidRequestState;
  /** On the Association's calendar (D-069). */
  bidDueOn: string;
  /**
   * The latest thing Mercurius sent to the Bid Request: a Referral or its "No
   * Marketplace Vendor fits" answer (D-109). Null if neither has arrived.
   */
  lastArrival: { kind: "referral" | "no_fit"; at: Date } | null;
}

/** A stored action on a Reminder (D-135). "Not done" is kept on the checklist line's own record. */
export interface ReminderAction {
  kind: "opened" | "no_action_needed";
  /** The Reminder's key for "No action needed"; the record's key for "opened". */
  subject: string;
  recordedAt: Date;
}

/** What the Reminders are worked out from. */
export interface ReminderSnapshot {
  associationId: string;
  /** The Association's time zone: every day is counted in it (D-069, D-136). */
  timeZone: string;
  noticeSettings: NoticeSettings;
  draftNotices: readonly DraftNotice[];
  bidRequests: readonly SnapshotBidRequest[];
  actions: readonly ReminderAction[];
  /** By record key (see recordKey). */
  lastActed: ReadonlyMap<string, LastActed>;
}

/** One open Reminder, as the Needs attention list shows it. */
export interface Reminder {
  /** Names this Reminder on its record, such as "B1:<Bid Request id>". */
  key: string;
  code: ReminderCode;
  kind: ReminderKind;
  /** What is needed, in a few words. */
  title: string;
  record: ReminderRecord;
  /** The record's page in the Workspace. */
  href: string;
  due: Due;
  group: ReminderGroup;
  /** Whether a Manager may record No action needed, with a reason: judgement calls only (D-135). */
  noActionNeeded: boolean;
  /** Whether a Manager may close it as Not done: an overdue checklist line only (D-135). */
  notDone: boolean;
  lastActed: LastActed | null;
}

/** What a catalogue line raises before the stored actions are applied. */
export interface RaisedReminder {
  record: ReminderRecord;
  title: string;
  due: Due;
  /** When the condition began, or the event happened; null when it can't be told. */
  raisedAt: Date | null;
}

/** One line of the D-139 catalogue. */
export interface CatalogueLine {
  code: string;
  kind: ReminderKind;
  /** A judgement call, which No action needed may clear (D-135). */
  noActionNeeded: boolean;
  raise(snapshot: ReminderSnapshot, now: Date): RaisedReminder[];
}

/** The key "opened" actions are recorded under: opening a record clears every event Reminder on it. */
export function recordKey(record: Pick<ReminderRecord, "kind" | "id">): string {
  return `${record.kind}:${record.id}`;
}

/** Where a record lives in the Workspace. */
export function recordHref(associationId: string, record: Pick<ReminderRecord, "kind" | "id">): string {
  const base = `/associations/${associationId}`;
  return record.kind === "notice" ? `${base}/notices/${record.id}` : `${base}/bid-requests/${record.id}`;
}

/**
 * N1: a draft Notice for a meeting still to come, due by its calculated website
 * deadline (D-077). An emergency has none, so it is due at the meeting's start;
 * so is an adjourned meeting announced before adjournment, which needs no
 * Notice. It clears once Published. No action needed never applies.
 */
const N1: CatalogueLine = {
  code: "N1",
  kind: "condition",
  noActionNeeded: false,
  raise({ draftNotices, timeZone, noticeSettings }, now) {
    return draftNotices.flatMap((notice) => {
      const startsAt = localInstant(notice.meetingDate, notice.startTime, timeZone);
      if (startsAt.getTime() <= now.getTime()) return [];
      const { websiteDeadline } = deadlineOf(notice, { startsAt, timeZone, settings: noticeSettings, publishAt: now });
      return [
        {
          record: { kind: "notice", id: notice.id, name: `${meetingName(notice)}, ${meetingWhen(notice)}` },
          title: "Publish the draft Notice",
          due: { kind: "instant", at: websiteDeadline ?? startsAt },
          raisedAt: null,
        },
      ];
    });
  },
};

/**
 * B1: bidding still Open once the bid due date has passed (D-044). It is due on
 * the bid due date, so Overdue from the moment it appears. It clears when
 * bidding closes, the Bid Request is Cancelled, or the due date is moved.
 */
const B1: CatalogueLine = {
  code: "B1",
  kind: "condition",
  noActionNeeded: false,
  raise({ bidRequests, timeZone }, now) {
    const today = localDate(now, timeZone);
    return bidRequests
      .filter((request) => request.state === "open" && request.bidDueOn < today)
      .map((request) => ({
        record: { kind: "bid_request", id: request.id, name: request.title },
        title: "Close bidding: the bid due date has passed",
        due: { kind: "date", on: request.bidDueOn },
        raisedAt: null,
      }));
  },
};

/**
 * B3: a new Referral, or Mercurius's "No Marketplace Vendor fits", to review
 * (D-109). An event with no deadline: it clears when any Manager opens the Bid
 * Request after it arrived, and the next arrival raises it again.
 */
const B3: CatalogueLine = {
  code: "B3",
  kind: "event",
  noActionNeeded: false,
  raise({ bidRequests }) {
    return bidRequests.flatMap((request) =>
      request.lastArrival
        ? [
            {
              record: { kind: "bid_request", id: request.id, name: request.title },
              title:
                request.lastArrival.kind === "referral"
                  ? "Review the new Referral from Mercurius"
                  : "Review Mercurius's answer: No Marketplace Vendor fits",
              due: null,
              raisedAt: request.lastArrival.at,
            },
          ]
        : [],
    );
  },
};

/** The catalogue so far, in the order D-139 lists it. */
export const CATALOGUE: readonly CatalogueLine[] = [N1, B1, B3];

/**
 * Every open Reminder at `now`, Overdue first, then Due within 7 days, then
 * Later; within a group, the earliest due first, then by record. An event
 * Reminder whose record a Manager opened after the event is cleared, as is a
 * judgement call answered No action needed since it was raised (D-135).
 */
export function openReminders(
  snapshot: ReminderSnapshot,
  now: Date,
  catalogue: readonly CatalogueLine[] = CATALOGUE,
): Reminder[] {
  const reminders: Reminder[] = [];
  for (const line of catalogue) {
    for (const raised of line.raise(snapshot, now)) {
      const key = `${line.code}:${raised.record.id}`;
      if (line.kind === "event" && openedSince(snapshot.actions, recordKey(raised.record), raised.raisedAt)) continue;
      if (line.noActionNeeded && answeredSince(snapshot.actions, key, raised.raisedAt)) continue;
      const group = groupOf(raised.due, now, snapshot.timeZone);
      reminders.push({
        key,
        code: line.code as ReminderCode,
        kind: line.kind,
        title: raised.title,
        record: raised.record,
        href: recordHref(snapshot.associationId, raised.record),
        due: raised.due,
        group,
        noActionNeeded: line.noActionNeeded,
        notDone: line.kind === "checklist" && group === "overdue",
        lastActed: snapshot.lastActed.get(recordKey(raised.record)) ?? null,
      });
    }
  }
  return reminders.sort(byUrgency);
}

/**
 * The group a due date puts a Reminder in at `now` (D-134). An instant is
 * Overdue once passed; a calendar day once it has ended in the Association's
 * time zone. Due within 7 days runs to the same moment, or day, a week ahead.
 */
export function groupOf(due: Due, now: Date, timeZone: string): ReminderGroup {
  if (due === null) return "later";
  const weekAhead = addDays(now, DUE_SOON_DAYS, timeZone);
  if (due.kind === "instant") {
    if (due.at.getTime() < now.getTime()) return "overdue";
    return due.at.getTime() <= weekAhead.getTime() ? "due_soon" : "later";
  }
  if (due.on < localDate(now, timeZone)) return "overdue";
  return due.on <= localDate(weekAhead, timeZone) ? "due_soon" : "later";
}

/** The counts the Workspace header shows (D-134): Overdue and Due within 7 days. */
export function reminderCounts(reminders: readonly Reminder[]): { overdue: number; dueSoon: number } {
  return {
    overdue: reminders.filter((r) => r.group === "overdue").length,
    dueSoon: reminders.filter((r) => r.group === "due_soon").length,
  };
}

/** The open Reminders on one record, for its own page (D-134). */
export function remindersOn(reminders: readonly Reminder[], record: Pick<ReminderRecord, "kind" | "id">): Reminder[] {
  return reminders.filter((r) => r.record.kind === record.kind && r.record.id === record.id);
}

function openedSince(actions: readonly ReminderAction[], subject: string, since: Date | null): boolean {
  return actions.some(
    (action) => action.kind === "opened" && action.subject === subject && (since === null || action.recordedAt >= since),
  );
}

function answeredSince(actions: readonly ReminderAction[], key: string, since: Date | null): boolean {
  return actions.some(
    (action) => action.kind === "no_action_needed" && action.subject === key && (since === null || action.recordedAt >= since),
  );
}

const GROUP_ORDER: Record<ReminderGroup, number> = { overdue: 0, due_soon: 1, later: 2 };

function byUrgency(a: Reminder, b: Reminder): number {
  return (
    GROUP_ORDER[a.group] - GROUP_ORDER[b.group] ||
    dueOrder(a.due) - dueOrder(b.due) ||
    a.record.name.localeCompare(b.record.name) ||
    a.code.localeCompare(b.code)
  );
}

/** Dates sort as the start of their day in UTC: close enough to order a list; no deadline sorts last. */
function dueOrder(due: Due): number {
  if (due === null) return Number.POSITIVE_INFINITY;
  return due.kind === "instant" ? due.at.getTime() : Date.parse(`${due.on}T00:00:00Z`);
}
