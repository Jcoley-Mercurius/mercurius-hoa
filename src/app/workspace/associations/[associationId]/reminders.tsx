import Link from "next/link";

import { formatCalendarDate, formatInstant } from "@/lib/format";
import { REMINDER_GROUPS, reminderCounts, type Due, type Reminder, type ReminderGroup } from "@/server/reminders/reminders";
import { NoActionNeededForm } from "./reminder-forms";

/** How the Workspace shows Reminders (D-134). */

const GROUP_NAMES: Record<ReminderGroup, string> = {
  overdue: "Overdue",
  due_soon: "Due within 7 days",
  later: "Later",
};

export function describeDue(due: Due, timeZone: string): string {
  if (due === null) return "No deadline";
  return `Due ${due.kind === "instant" ? formatInstant(due.at, timeZone) : formatCalendarDate(due.on)}`;
}

/** "2 overdue, 1 due within 7 days", or null when neither. */
export function describeCounts(reminders: readonly Reminder[]): string | null {
  const { overdue, dueSoon } = reminderCounts(reminders);
  const parts = [overdue > 0 ? `${overdue} overdue` : null, dueSoon > 0 ? `${dueSoon} due within 7 days` : null];
  return parts.some(Boolean) ? parts.filter(Boolean).join(", ") : null;
}

/**
 * The Needs attention list: Overdue, Due within 7 days, then Later, each line
 * naming the record, what's needed and when, with who last acted (D-134). A
 * judgement call offers No action needed (D-135).
 */
export function NeedsAttention({
  associationId,
  reminders,
  timeZone,
}: {
  associationId: string;
  reminders: readonly Reminder[];
  timeZone: string;
}) {
  const counts = describeCounts(reminders);
  return (
    <section aria-labelledby="needs-attention" className="mt-8">
      <h2 id="needs-attention" className="mb-2 text-2xl font-semibold">
        Needs attention
      </h2>
      {reminders.length === 0 ? (
        <p>Nothing needs attention.</p>
      ) : (
        <>
          <p className="mb-6">{counts ?? "Nothing is overdue or due within 7 days."}</p>
          {REMINDER_GROUPS.map((group) => {
            const lines = reminders.filter((reminder) => reminder.group === group);
            if (lines.length === 0) return null;
            return (
              <section key={group} aria-labelledby={`reminders-${group}`} className="mb-8">
                <h3 id={`reminders-${group}`} className="mb-3 text-xl font-semibold">
                  {GROUP_NAMES[group]} ({lines.length})
                </h3>
                <ul className="space-y-4">
                  {lines.map((reminder) => (
                    <li key={reminder.key} className={`border-l-4 pl-4 ${group === "overdue" ? "border-problem" : "border-border"}`}>
                      <p className="font-semibold">
                        <Link href={reminder.href} prefetch={false}>
                          {reminder.record.name}
                        </Link>
                      </p>
                      <p>
                        {reminder.title}.{" "}
                        <span className={group === "overdue" ? "font-semibold text-problem" : undefined}>
                          {describeDue(reminder.due, timeZone)}.
                        </span>
                      </p>
                      <p className="text-muted-foreground">
                        {reminder.lastActed
                          ? `Last acted on by ${reminder.lastActed.name}, ${formatInstant(reminder.lastActed.at, timeZone)}`
                          : "No Manager has acted on it yet"}
                      </p>
                      {reminder.noActionNeeded && (
                        <NoActionNeededForm
                          associationId={associationId}
                          reminderKey={reminder.key}
                          title={`${reminder.record.name}: ${reminder.title}`}
                          from="list"
                        />
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </>
      )}
    </section>
  );
}

/**
 * The Reminders open on one record, shown on the record itself (D-134), with No
 * action needed where it applies. A page covering several records, such as
 * Association documents, names and links each line's record.
 */
export function RecordReminders({
  associationId,
  reminders,
  timeZone,
  named = false,
}: {
  associationId: string;
  reminders: readonly Reminder[];
  timeZone: string;
  named?: boolean;
}) {
  if (reminders.length === 0) return null;
  return (
    <section aria-labelledby="record-reminders" className="mt-6 rounded-md border-2 border-foreground p-4">
      <h2 id="record-reminders" className="mb-2 text-xl font-semibold">
        Needs attention
      </h2>
      <ul className="space-y-2">
        {reminders.map((reminder) => (
          <li key={reminder.key}>
            {named && (
              <>
                <Link href={reminder.href} prefetch={false}>
                  {reminder.record.name}
                </Link>
                :{" "}
              </>
            )}
            {reminder.title}.{" "}
            <span className={reminder.group === "overdue" ? "font-semibold text-problem" : undefined}>
              {describeDue(reminder.due, timeZone)}
              {reminder.group === "overdue" ? " (overdue)" : ""}.
            </span>
            {reminder.noActionNeeded && (
              <NoActionNeededForm
                associationId={associationId}
                reminderKey={reminder.key}
                title={named ? `${reminder.record.name}: ${reminder.title}` : reminder.title}
                from="record"
              />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
