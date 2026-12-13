"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import type { CondominiumLaunchLine } from "@/lib/condominium-launch-lines";
import { formatCalendarDate } from "@/lib/format";
import {
  launchSite,
  markPreviousWebsiteNotDone,
  takeSiteOffline,
  tickCondominiumLaunchLine,
  tickLaunchContracts,
  tickPreviousWebsiteRetired,
  type PreviousWebsite,
} from "@/server/associations/commands";
import { peopleServices } from "@/server/people/runtime";
import { attempt, managerActor, typedValues, type FormState } from "./act";

/**
 * Launching the Public Site and Owner Area, taking them offline, ticking the
 * launch checklist's contracts line and a condominium's own lines, and
 * recording that the previous website was retired (D-071, D-099, D-147, D-269).
 */

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

/** What the Workspace home says after an action, keyed by the ?done= it redirects with. */
export type SiteDone = "launched" | "offline";

function done(associationId: string, what: SiteDone): never {
  redirect(`/associations/${associationId}?done=${what}`);
}

/** The Previous website as answered: unanswered is allowed, since only the homepage stops a launch. */
function previousWebsite(form: FormData): PreviousWebsite | undefined {
  const choice = text(form, "previousWebsite");
  if (choice === "none") return { kind: "none" };
  if (choice === "address") return { kind: "address", address: text(form, "previousWebsiteAddress") };
  return undefined;
}

export async function launchSiteAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  const values = typedValues(form);
  const refused = await attempt(
    () =>
      peopleServices().run(launchSite, actor, {
        associationId,
        authorisingDirector: text(form, "authorisingDirector"),
        previousWebsite: previousWebsite(form),
      }),
    values,
  );
  if (refused) return refused;
  done(associationId, "launched");
}

export async function takeSiteOfflineAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  const values = typedValues(form);
  if (form.get("confirm") !== "yes") {
    return { problem: "Tick the box to confirm. The statutory website is unavailable while the site is offline.", values };
  }
  const refused = await attempt(
    () =>
      peopleServices().run(takeSiteOffline, actor, {
        associationId,
        authorisingDirector: text(form, "authorisingDirector"),
        reason: text(form, "reason"),
      }),
    values,
  );
  if (refused) return refused;
  done(associationId, "offline");
}

export async function tickLaunchContractsAction(associationId: string): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(() => peopleServices().run(tickLaunchContracts, actor, { associationId }));
  if (refused) return refused;
  // The checklist is on this page: re-render it in place. A redirect to the
  // same page with only a #fragment is a scroll, not a fresh render.
  refresh();
  return { problem: null };
}

/** Ticks one of a condominium's launch lines, on the launch checklist or, after launch, the Homepage page (D-269). */
export async function tickCondominiumLaunchLineAction(associationId: string, line: CondominiumLaunchLine): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(() => peopleServices().run(tickCondominiumLaunchLine, actor, { associationId, line }));
  if (refused) return refused;
  refresh();
  return { problem: null };
}

/** Ticks L2: the previous website was retired or redirected on a date (D-147). */
export async function tickPreviousWebsiteRetiredAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  let doneOn = "";
  const refused = await attempt(async () => {
    ({ doneOn } = await peopleServices().run(tickPreviousWebsiteRetired, actor, { associationId, doneOn: text(form, "doneOn") }));
  }, typedValues(form));
  if (refused) return refused;
  refresh();
  return { problem: null, saved: `Ticked: retired or redirected on ${formatCalendarDate(doneOn)}.` };
}

/** Closes an overdue L2 as Not done, with the reason (D-135, D-147). */
export async function previousWebsiteNotDoneAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () => peopleServices().run(markPreviousWebsiteNotDone, actor, { associationId, reason: text(form, "reason") }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Closed as Not done." };
}
