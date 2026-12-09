import { randomUUID } from "node:crypto";

import { CommandRefused, defineCommand, type RunCommand, type Actor } from "@/server/commands/command";
import { requiredText } from "@/server/commands/fields";
import type { Database } from "@/server/db/database";
import { listReminders, loadSnapshot } from "./queries";
import { openReminders, recordKey, remindersOn, type Reminder, type ReminderRecord } from "./reminders";

/**
 * The actions a Manager records on Reminders (D-135). Each is checked against
 * the Reminders as they stand inside the command's transaction, so two Managers
 * acting at once can't record one on a Reminder that has just cleared.
 */

type RecordRef = Pick<ReminderRecord, "kind" | "id">;

/**
 * A Manager opened a record while an event Reminder on it was open: that clears
 * it for every Manager (D-135). Recorded implicitly, never by a button.
 */
export const recordOpened = defineCommand<{ associationId: string; record: RecordRef }, { cleared: string[] }>({
  name: "reminder.record_opened",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, actor, now, associationId }, { record }) {
    const events = remindersOn(openReminders(await loadSnapshot(tx, associationId, now), now), record).filter(
      (reminder) => reminder.kind === "event",
    );
    if (events.length === 0) throw new CommandRefused(this.name, "Nothing on this record is waiting to be opened.");
    await tx
      .insertInto("reminderAction")
      .values({
        id: randomUUID(),
        associationId,
        recordedAt: now,
        kind: "opened",
        subject: recordKey(record),
        recordedById: actor.id,
        recordedByName: actor.name,
      })
      .execute();
    const cleared = events.map((reminder) => reminder.key);
    return { output: { cleared }, audit: { recordKind: record.kind, recordId: record.id, cleared } };
  },
});

/**
 * No action needed, with a reason, on a judgement-call Reminder (D-135). It is
 * logged and clears the Reminder for everyone. A statutory deadline or a missing
 * document never allows it.
 */
export const recordNoActionNeeded = defineCommand<{ associationId: string; key: string; reason: string }, void>({
  name: "reminder.no_action_needed",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, actor, now, associationId }, input) {
    const reason = requiredText(this.name, "Why no action is needed", input.reason);
    const reminder = openReminders(await loadSnapshot(tx, associationId, now), now).find((r) => r.key === input.key);
    if (!reminder) throw new CommandRefused(this.name, "That Reminder is no longer open.");
    if (!reminder.noActionNeeded) {
      throw new CommandRefused(this.name, `“${reminder.title}” can't be marked No action needed: it clears only once it is done.`);
    }
    await tx
      .insertInto("reminderAction")
      .values({
        id: randomUUID(),
        associationId,
        recordedAt: now,
        kind: "no_action_needed",
        subject: reminder.key,
        recordedById: actor.id,
        recordedByName: actor.name,
        reason,
      })
      .execute();
    return { output: undefined, audit: { reminder: reminder.key, code: reminder.code, title: reminder.title, reason } };
  },
});

/**
 * Called when a Manager opens a record's page: if an event Reminder on it is
 * open, records the opening, and returns the Reminders still open on it. A page
 * view writes nothing otherwise.
 */
export async function openRecord(
  services: { database: Database; run: RunCommand },
  actor: Actor,
  associationId: string,
  record: RecordRef,
  now: Date,
): Promise<Reminder[]> {
  const onRecord = remindersOn(await listReminders(services.database, associationId, now), record);
  if (!onRecord.some((reminder) => reminder.kind === "event")) return onRecord;
  try {
    await services.run(recordOpened, actor, { associationId, record });
  } catch (error) {
    // Another Manager opened it first: it has cleared either way.
    if (!(error instanceof CommandRefused)) throw error;
  }
  return onRecord.filter((reminder) => reminder.kind !== "event");
}
