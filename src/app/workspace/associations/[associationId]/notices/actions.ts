"use server";

import { refresh, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import {
  addAgendaItem,
  createNotice,
  discardNoticeChanges,
  editAgendaItem,
  editNotice,
  moveAgendaItem,
  publishNotice,
  removeAgendaItem,
  setRelatedNotice,
  withdrawNotice,
} from "@/server/notices/commands";
import { peopleServices } from "@/server/people/runtime";
import { publicNoticesTag } from "@/server/site/public-site";
import { attempt, managerActor, typedValues, type FormState } from "../act";

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

export async function createNoticeAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  let noticeId = "";
  const refused = await attempt(async () => {
    ({ noticeId } = await peopleServices().run(createNotice, actor, {
      associationId,
      meetingType: "board_meeting",
      details: { meetingDate: text(form, "meetingDate"), startTime: text(form, "startTime"), place: text(form, "place") },
    }));
  }, typedValues(form));
  if (refused) return refused;
  redirect(`/associations/${associationId}/notices/${noticeId}`);
}

export async function saveMeetingAction(
  associationId: string,
  noticeId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(editNotice, actor, {
        associationId,
        noticeId,
        changes: {
          meetingDate: text(form, "meetingDate"),
          startTime: text(form, "startTime"),
          place: text(form, "place"),
          remoteJoining: text(form, "remoteJoining"),
          otherInformation: text(form, "otherInformation"),
          authorisingDirector: text(form, "authorisingDirector"),
        },
      }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Saved." };
}

export async function addAgendaItemAction(
  associationId: string,
  noticeId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(addAgendaItem, actor, {
        associationId,
        noticeId,
        title: text(form, "title"),
        description: text(form, "description"),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Item added." };
}

export async function editAgendaItemAction(
  associationId: string,
  noticeId: string,
  agendaItemId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(editAgendaItem, actor, {
        associationId,
        noticeId,
        agendaItemId,
        title: text(form, "title"),
        description: text(form, "description"),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Item saved." };
}

/** Moves an item up or down, or takes it off the agenda, as the button pressed says. */
export async function arrangeAgendaItemAction(
  associationId: string,
  noticeId: string,
  agendaItemId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const { run } = peopleServices();
  const operation = text(form, "operation");
  const refused = await attempt(() =>
    operation === "remove"
      ? run(removeAgendaItem, actor, { associationId, noticeId, agendaItemId })
      : run(moveAgendaItem, actor, { associationId, noticeId, agendaItemId, direction: operation === "up" ? "up" : "down" }),
  );
  if (refused) return refused;
  refresh();
  return { problem: null };
}

export async function setRelatedNoticeAction(
  associationId: string,
  noticeId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(setRelatedNotice, actor, {
        associationId,
        noticeId,
        relatedNoticeId: text(form, "relatedNoticeId") || null,
      }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Saved." };
}

/** Publishes the draft, or a published Notice's changes as a correction (D-081). */
export async function publishNoticeAction(
  associationId: string,
  noticeId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  let version = 0;
  const refused = await attempt(async () => {
    ({ version } = await peopleServices().run(publishNotice, actor, {
      associationId,
      noticeId,
      acknowledgeLate: form.get("acknowledgeLate") === "on",
    }));
  });
  // Either way the page shows the Notice as it now stands: published, or
  // late since the page was opened, with the warning to acknowledge.
  refresh();
  if (refused) return refused;
  // The Notices Page and homepage show it at once (D-119).
  updateTag(publicNoticesTag(associationId));
  return {
    problem: null,
    saved:
      version > 1
        ? "Correction published. The Notices Page shows it as corrected, with the earlier versions."
        : "Published. The Notice is on the Notices Page.",
  };
}

export async function discardNoticeChangesAction(associationId: string, noticeId: string): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(() => peopleServices().run(discardNoticeChanges, actor, { associationId, noticeId }));
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Changes discarded." };
}

export async function withdrawNoticeAction(
  associationId: string,
  noticeId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () => peopleServices().run(withdrawNotice, actor, { associationId, noticeId, reason: text(form, "reason") }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  updateTag(publicNoticesTag(associationId));
  return { problem: null, saved: "Withdrawn. The Notices Page shows it as withdrawn until the meeting date." };
}
