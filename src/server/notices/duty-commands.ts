import { formatCalendarDate, formatInstant } from "@/lib/format";
import { localDate } from "@/server/clock/calendar";
import { CommandRefused, defineCommand, type CommandContext } from "@/server/commands/command";
import { isCalendarDate, requiredText } from "@/server/commands/fields";
import type { NoticeDuty } from "./duties";
import { loadDutyChecklist, type DutyChecklist, type DutyChecklistLine } from "./duty-checklist";

/**
 * Recording a notice duty (D-079, D-135): ticked "done on <date>", or closed as
 * Not done with a reason once its due time has passed. Each line is closed
 * once, and the record is a record, never evidence: nothing waits on it.
 */

export const tickNoticeDuty = defineCommand<
  { associationId: string; noticeId: string; duty: NoticeDuty; /** YYYY-MM-DD: when it was done. */ doneOn: string },
  { doneOn: string }
>({
  name: "notice_duty.done",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { checklist, line } = await openLine(context, this.name, input);
    if (line.duty === "affidavit") {
      throw new CommandRefused(this.name, "The affidavit line is met by uploading the signed affidavit.");
    }
    if (!isCalendarDate(input.doneOn)) throw new CommandRefused(this.name, "Enter the date it was done.");
    if (input.doneOn > localDate(context.now, checklist.timeZone)) {
      throw new CommandRefused(this.name, "The date it was done can't be after today.");
    }
    await record(context, input, checklist, { doneOn: input.doneOn, notDoneReason: null });
    return {
      output: { doneOn: input.doneOn },
      audit: { noticeId: input.noticeId, duty: line.duty, doneOn: input.doneOn, noticeVersion: checklist.latest.version },
    };
  },
});

export const markNoticeDutyNotDone = defineCommand<
  { associationId: string; noticeId: string; duty: NoticeDuty; reason: string },
  void
>({
  name: "notice_duty.not_done",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { checklist, line } = await openLine(context, this.name, input);
    if (line.status.outcome === "open" && !line.status.overdue) {
      throw new CommandRefused(
        this.name,
        `This line isn't due until ${formatInstant(line.dueAt, checklist.timeZone)}. Before then it can only be ticked.`,
      );
    }
    const reason = requiredText(this.name, "Why it wasn't done", input.reason);
    await record(context, input, checklist, { doneOn: null, notDoneReason: reason });
    return {
      output: undefined,
      audit: { noticeId: input.noticeId, duty: line.duty, reason, noticeVersion: checklist.latest.version },
    };
  },
});

/** The line to record against: on a published, unwithdrawn Notice, and still open. */
async function openLine(
  { tx, associationId, now }: CommandContext,
  command: string,
  input: { noticeId: string; duty: NoticeDuty },
): Promise<{ checklist: DutyChecklist; line: DutyChecklistLine }> {
  const checklist = /^[0-9a-f-]{36}$/.test(input.noticeId)
    ? await loadDutyChecklist(tx, associationId, input.noticeId, now)
    : null;
  if (!checklist) throw new CommandRefused(command, "There is no such published Notice.");
  if (checklist.withdrawn) throw new CommandRefused(command, "This Notice was withdrawn, so its notice duties no longer apply.");
  const line = checklist.lines.find((candidate) => candidate.duty === input.duty);
  if (!line) throw new CommandRefused(command, "This Notice has no such notice duty.");
  switch (line.status.outcome) {
    case "done":
      throw new CommandRefused(command, `This line is already ticked done on ${formatCalendarDate(line.status.doneOn)}.`);
    case "not_done":
      throw new CommandRefused(command, "This line is already closed as Not done.");
    case "uploaded":
      throw new CommandRefused(command, "The affidavit is already uploaded.");
  }
  return { checklist, line };
}

async function record(
  { tx, associationId, now, actor }: CommandContext,
  input: { noticeId: string; duty: NoticeDuty },
  checklist: DutyChecklist,
  outcome: { doneOn: string | null; notDoneReason: string | null },
) {
  await tx
    .insertInto("noticeDutyRecord")
    .values({
      associationId,
      noticeId: input.noticeId,
      duty: input.duty,
      ...outcome,
      noticeVersion: checklist.latest.version,
      recordedAt: now,
      recordedById: actor.id,
      recordedByName: actor.name,
    })
    .execute();
}
