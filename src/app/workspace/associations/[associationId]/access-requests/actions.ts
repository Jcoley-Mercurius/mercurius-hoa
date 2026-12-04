"use server";

import { redirect } from "next/navigation";

import type { AccessRequestRefusal } from "@/server/db/schema.generated";
import { getFileStore } from "@/server/files/runtime";
import {
  grantAccessRequest,
  holdAccessRequest,
  personFromKey,
  recordAccessRequest,
  refuseAccessRequest,
} from "@/server/owner-area/access-requests";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../session";
import { attempt, managerActor, typedValues, type FormState } from "../act";

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

/** A one-time address for the browser to upload a request's original to, before the command keeps it. */
export async function beginAccessRequestUploadAction(associationId: string): Promise<{ uploadId: string; url: string }> {
  await requireManagerOf(associationId);
  return getFileStore().beginUpload(associationId);
}

/** Records a paper or e-mailed request with its original (D-057). */
export async function recordAccessRequestAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  const values = typedValues(form);
  delete values.originalUploadId;
  let accessRequestId = "";
  const refused = await attempt(async () => {
    ({ accessRequestId } = await peopleServices().run(recordAccessRequest, actor, {
      associationId,
      channel: text(form, "channel") as "paper" | "email",
      receivedOn: text(form, "receivedOn"),
      name: text(form, "name"),
      propertyAddress: text(form, "propertyAddress"),
      email: text(form, "email"),
      telephone: text(form, "telephone"),
      uploadId: text(form, "originalUploadId") || null,
    }));
  }, values);
  if (refused) return refused;
  redirect(`/associations/${associationId}/access-requests/${accessRequestId}?done=recorded`);
}

const done = (associationId: string, accessRequestId: string, what: string) =>
  redirect(`/associations/${associationId}/access-requests/${accessRequestId}?done=${what}`);

export async function grantAccessRequestAction(
  associationId: string,
  accessRequestId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const person = personFromKey(text(form, "person"));
  if (!person) return { problem: "Choose who on the Roster to grant it to." };
  const refused = await attempt(() => peopleServices().run(grantAccessRequest, actor, { associationId, accessRequestId, person }));
  if (refused) return refused;
  done(associationId, accessRequestId, "granted");
  return { problem: null };
}

export async function refuseAccessRequestAction(
  associationId: string,
  accessRequestId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const reason = text(form, "reason");
  if (!reason) return { problem: "Choose why the request is refused.", values: typedValues(form) };
  const refused = await attempt(
    () =>
      peopleServices().run(refuseAccessRequest, actor, {
        associationId,
        accessRequestId,
        reason: reason as AccessRequestRefusal,
        detail: text(form, "detail"),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  done(associationId, accessRequestId, "refused");
  return { problem: null };
}

export async function holdAccessRequestAction(
  associationId: string,
  accessRequestId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () => peopleServices().run(holdAccessRequest, actor, { associationId, accessRequestId, note: text(form, "note") }),
    typedValues(form),
  );
  if (refused) return refused;
  done(associationId, accessRequestId, "held");
  return { problem: null };
}
