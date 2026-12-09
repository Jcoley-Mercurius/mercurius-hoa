"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { peopleServices } from "@/server/people/runtime";
import { recordNoActionNeeded } from "@/server/reminders/commands";
import { attempt, managerActor, typedValues, type FormState } from "./act";

/** What the Needs attention list says after No action needed, keyed by the ?done= it redirects with. */
export type ReminderDone = "no_action_needed";

/**
 * No action needed, with a reason, on a judgement-call Reminder (D-135). From the
 * Needs attention list it goes back to the list, which says so; from the record
 * the page is shown again without the line.
 */
export async function recordNoActionNeededAction(
  associationId: string,
  key: string,
  from: "list" | "record",
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(recordNoActionNeeded, actor, {
        associationId,
        key,
        reason: String(form.get("reason") ?? ""),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  if (from === "list") redirect(`/associations/${associationId}?done=${"no_action_needed" satisfies ReminderDone}`);
  refresh();
  return { problem: null };
}
