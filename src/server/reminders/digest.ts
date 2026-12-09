import { isBusinessDay, localDate, localInstant } from "@/server/clock/calendar";
import { describeDue, type Reminder, type ReminderGroup } from "./reminders";

/**
 * The weekday digest e-mail (pure, no I/O; D-137, D-138). Each weekday at 7:00
 * a.m. in the Association's time zone the job works out the open Reminders and
 * compares them with what the last digest run saw. Only when one is new, became
 * due within 7 days or became overdue is each Manager e-mailed, and then the
 * e-mail lists every overdue and due-soon Reminder and every new one, each as
 * its record, what is needed, when, and a link. No record contents, Roster data
 * or attachments (D-128).
 */

/** The hour, on the Association's clock, from which a weekday's digest is due. */
export const DIGEST_TIME = "07:00";

/** What a digest run keeps: each open Reminder's key and group, nothing else. */
export type DigestState = Readonly<Record<string, ReminderGroup>>;

export function digestState(reminders: readonly Reminder[]): DigestState {
  return Object.fromEntries(reminders.map((reminder) => [reminder.key, reminder.group]));
}

export interface DigestLine {
  reminder: Reminder;
  /** Not open at the last digest run. */
  isNew: boolean;
}

/** One digest's contents: Overdue, Due within 7 days, and the new ones with no deadline soon. */
export interface Digest {
  overdue: DigestLine[];
  dueSoon: DigestLine[];
  /** New Reminders under Later; new overdue and due-soon ones are in their own group, marked new. */
  later: DigestLine[];
}

const URGENCY: Record<ReminderGroup, number> = { later: 0, due_soon: 1, overdue: 2 };

/**
 * What to e-mail, given what the last run saw (null before the first), or null
 * when nothing is new, became due within 7 days or became overdue. A Reminder
 * that cleared and came back counts as new; one that only became less urgent,
 * such as after a due date moved, sends nothing.
 */
export function digestFor(previous: DigestState | null, reminders: readonly Reminder[]): Digest | null {
  const lines = reminders.map((reminder) => ({ reminder, isNew: previous?.[reminder.key] === undefined }));
  const changed = lines.some(({ reminder, isNew }) => {
    if (isNew) return true;
    return URGENCY[reminder.group] > URGENCY[previous![reminder.key]!];
  });
  if (!changed) return null;
  return {
    overdue: lines.filter((line) => line.reminder.group === "overdue"),
    dueSoon: lines.filter((line) => line.reminder.group === "due_soon"),
    later: lines.filter((line) => line.reminder.group === "later" && line.isNew),
  };
}

/**
 * The Association-calendar day a digest is due for at `now`, or null: only on
 * a weekday (D-136), from 7:00 a.m. that day, and only once the Association had
 * launched by then, so launch day itself waits for the next weekday (D-138).
 * A run missed at 7:00 still goes out later that day.
 */
export function digestDayAt(now: Date, timeZone: string, firstLaunchedAt: Date): string | null {
  if (!isBusinessDay(now, timeZone)) return null;
  const today = localDate(now, timeZone);
  const dueFrom = localInstant(today, DIGEST_TIME, timeZone);
  if (now.getTime() < dueFrom.getTime()) return null;
  if (firstLaunchedAt.getTime() > dueFrom.getTime()) return null;
  return today;
}

/**
 * How a Reminder's record is named in the e-mail. An Access Request is named
 * by the person who sent it in the Workspace, but that is the requester's own
 * data, so the e-mail leaves it out.
 */
export function digestRecordName(reminder: Reminder): string {
  return reminder.record.kind === "access_request" ? "Access Request" : reminder.record.name;
}

export interface DigestEmail {
  subject: string;
  text: string;
}

/** The e-mail one Manager gets. `workspaceOrigin` makes each record's link absolute. */
export function digestEmail({
  digest,
  associationId,
  associationName,
  timeZone,
  workspaceOrigin,
}: {
  digest: Digest;
  associationId: string;
  associationName: string;
  timeZone: string;
  workspaceOrigin: string;
}): DigestEmail {
  const counts = [
    digest.overdue.length > 0 ? `${digest.overdue.length} overdue` : null,
    digest.dueSoon.length > 0 ? `${digest.dueSoon.length} due within 7 days` : null,
    digest.later.length > 0 ? `${digest.later.length} new` : null,
  ].filter(Boolean);
  const subject = `Needs attention at ${associationName}: ${counts.join(", ")}`;

  const section = (heading: string, lines: readonly DigestLine[]) => {
    if (lines.length === 0) return [];
    return [
      `${heading} (${lines.length})`,
      "",
      ...lines.flatMap(({ reminder, isNew }) => [
        `${isNew ? "New: " : ""}${digestRecordName(reminder)}`,
        `${reminder.title}. ${describeDue(reminder.due, timeZone)}.`,
        `${workspaceOrigin}${reminder.href}`,
        "",
      ]),
    ];
  };

  const text = [
    `Good morning,`,
    "",
    `This is what needs attention at ${associationName}: everything overdue or due within 7 days, and anything new since the last of these e-mails.`,
    "",
    ...section("Overdue", digest.overdue),
    ...section("Due within 7 days", digest.dueSoon),
    ...section("New, not due within 7 days", digest.later),
    `The full Needs attention list: ${workspaceOrigin}/associations/${associationId}`,
    "",
    `Every Manager of ${associationName} gets this e-mail on weekday mornings when something is new, due within 7 days or overdue. Any Manager can turn it off for the Association on the Association record: ${workspaceOrigin}/associations/${associationId}/record#digest-heading`,
  ].join("\n");

  return { subject, text };
}
