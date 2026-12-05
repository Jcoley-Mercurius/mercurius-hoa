"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import type { UploadSection } from "@/lib/association-documents";
import { formatCalendarDate } from "@/lib/format";
import { addAssociationDocument, confirmNoneAsOf, publishToOwnerArea } from "@/server/association-documents/commands";
import { getFileStore } from "@/server/files/runtime";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../session";
import { attempt, managerActor, typedValues, type FormState } from "../act";

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

/** A one-time address for the browser to upload a posted copy or original to, before a command keeps it. */
export async function beginDocumentUploadAction(associationId: string): Promise<{ uploadId: string; url: string }> {
  await requireManagerOf(associationId);
  return getFileStore().beginUpload(associationId);
}

/** Uploads a document into its section, then opens it, ready to Publish. */
export async function addDocumentAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  // A file is chosen again after a problem.
  const values = typedValues(form);
  for (const field of ["postedUploadId", "postedUploadIdName", "originalUploadId", "originalUploadIdName"]) delete values[field];

  let documentId = "";
  const refused = await attempt(async () => {
    ({ documentId } = await peopleServices().run(addAssociationDocument, actor, {
      associationId,
      section: text(form, "section") as UploadSection,
      title: text(form, "title"),
      documentDate: text(form, "documentDate"),
      postedCopy: { uploadId: text(form, "postedUploadId"), fileName: text(form, "postedUploadIdName") },
      original: text(form, "originalUploadId")
        ? { uploadId: text(form, "originalUploadId"), fileName: text(form, "originalUploadIdName") }
        : null,
    }));
  }, values);
  if (refused) return refused;
  redirect(`/associations/${associationId}/documents/${documentId}?added=1`);
}

/** Publishes a document to the Owner Area after the (5)(g) confirmation, with the authorising director. */
export async function publishDocumentAction(
  associationId: string,
  documentId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const ticked = form.getAll("redactionConfirmed").map(String);
  const refused = await attempt(
    () =>
      peopleServices().run(publishToOwnerArea, actor, {
        associationId,
        record: { type: "association_document", documentId },
        authorisingDirector: text(form, "authorisingDirector"),
        redactionConfirmed: ticked,
      }),
    // Every ticked item, one per line, to tick again after a problem.
    { ...typedValues(form), redactionConfirmed: ticked.join("\n") },
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Published to the Owner Area." };
}

/** Confirms that a section has nothing to post, as of today. */
export async function confirmNoneAction(associationId: string, section: UploadSection): Promise<FormState> {
  const actor = await managerActor(associationId);
  let noneAsOf = "";
  const refused = await attempt(async () => {
    ({ noneAsOf } = await peopleServices().run(confirmNoneAsOf, actor, { associationId, section }));
  });
  if (refused) return refused;
  refresh();
  return { problem: null, saved: `Confirmed: none as of ${formatCalendarDate(noneAsOf)}.` };
}
