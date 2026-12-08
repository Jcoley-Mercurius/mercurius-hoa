"use server";

import { redirect } from "next/navigation";

import { inviteManager, resendManagerInvitation } from "@/server/people/invitations";
import { removeManager } from "@/server/people/manager-team";
import { peopleServices } from "@/server/people/runtime";
import { attempt, managerActor, typedValues, type FormState } from "../act";

/**
 * The Manager team's actions (D-067, D-068): invite a colleague as an equal
 * Manager, send a fresh invitation link, and remove another Manager with a
 * logged reason, never the last.
 */

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

/** What the Managers page says after an action, keyed by the ?done= it redirects with. */
export type ManagersDone = "invited" | "resent" | "removed";

function done(associationId: string, what: ManagersDone): never {
  redirect(`/associations/${associationId}/managers?done=${what}`);
}

export async function inviteManagerAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  const email = text(form, "email");
  if (!email.trim()) return { problem: "Enter your colleague's e-mail address.", values: typedValues(form) };
  const refused = await attempt(
    () => peopleServices().run(inviteManager, actor, { associationId, email }),
    typedValues(form),
  );
  if (refused) return refused;
  done(associationId, "invited");
}

export async function resendManagerInvitationAction(associationId: string, invitationId: string): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(() => peopleServices().run(resendManagerInvitation, actor, { associationId, invitationId }));
  if (refused) return refused;
  done(associationId, "resent");
}

export async function removeManagerAction(
  associationId: string,
  personId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const values = typedValues(form);
  if (!text(form, "reason").trim()) return { problem: "Say why they are being removed. The reason is logged.", values };
  if (form.get("confirm") !== "yes") return { problem: "Tick the box to confirm. They lose access at once.", values };
  const refused = await attempt(
    () => peopleServices().run(removeManager, actor, { associationId, personId, reason: text(form, "reason") }),
    values,
  );
  if (refused) return refused;
  done(associationId, "removed");
}
