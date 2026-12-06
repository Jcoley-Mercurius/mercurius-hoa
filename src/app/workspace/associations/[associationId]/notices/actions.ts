"use server";

import { refresh, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { produceBoardPacket } from "@/server/board-packets/commands";
import type { AgendaItemKind, ClosedSessionSubject, MeetingType } from "@/server/db/schema.generated";
import { getFileStore } from "@/server/files/runtime";
import {
  addAgendaItem,
  attachAgendaDocument,
  createNotice,
  discardNoticeChanges,
  editAgendaItem,
  editNotice,
  moveAgendaItem,
  publishAgendaDocument,
  publishNotice,
  removeAgendaDocument,
  removeAgendaItem,
  replaceAgendaDocument,
  setAgendaDocumentPlacement,
  setRelatedNotice,
  uploadNoticeAffidavit,
  withdrawNotice,
  type AgendaItemDetails,
  type MeetingDetails,
} from "@/server/notices/commands";
import { getPdfRenderer } from "@/server/pdf/runtime";
import { peopleServices } from "@/server/people/runtime";
import { publicNoticesTag } from "@/server/site/public-site";
import { requireManagerOf } from "../../../session";
import { attempt, managerActor, typedValues, type FormState } from "../act";

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

/**
 * The kind of meeting and what goes with it, from the meeting form: an
 * emergency's reason (D-078), a special meeting's purposes (§ 720.306(4)), an
 * adjourned meeting's original Notice and whether it was announced (D-077).
 * Fields for another kind aren't on the form; the command checks the rest.
 */
function meetingKind(form: FormData) {
  const meetingKind = (text(form, "meetingKind") || undefined) as MeetingDetails["meetingKind"];
  return {
    meetingKind,
    emergencyReason: meetingKind === "emergency" ? text(form, "emergencyReason") : null,
    purposes: meetingKind === "special" ? text(form, "purposes") : null,
    adjournedFromNoticeId: meetingKind === "adjourned" ? text(form, "adjournedFromNoticeId") || null : null,
    announcedBeforeAdjournment: meetingKind === "adjourned" && form.get("announcedBeforeAdjournment") === "on",
  };
}

/**
 * An Agenda Item's fields from its form (D-076). Fields for another kind or an
 * unticked flag aren't on the form, so they arrive empty; the command checks the rest.
 */
function agendaItemDetails(form: FormData): AgendaItemDetails {
  const assessment = text(form, "assessment");
  return {
    title: text(form, "title"),
    description: text(form, "description"),
    kind: (text(form, "kind") || "business") as AgendaItemKind,
    closedSessionSubject: (text(form, "closedSessionSubject") || null) as ClosedSessionSubject | null,
    assessment: assessment === "regular" || assessment === "special" ? assessment : null,
    assessmentNature: text(form, "assessmentNature"),
    parcelUseRuleChange: form.get("parcelUseRuleChange") === "on",
    petitionReceivedOn: form.get("ownerPetition") === "on" ? text(form, "petitionReceivedOn") : null,
    conflictDisclosure: text(form, "conflictDisclosure"),
    bidRequestId: text(form, "bidRequestId") || null,
  };
}

/**
 * Where a document goes, from its form's two boxes (D-080). A box the item's
 * rule fixes is shown disabled, so it isn't sent; the command ignores it.
 */
function placementChoice(form: FormData) {
  return { posted: form.get("posted") === "on", inBoardPacket: form.get("inBoardPacket") === "on" };
}

/** What was typed, without the upload the browser made for it. */
function typedItem(form: FormData) {
  const values = typedValues(form);
  delete values.documentUploadId;
  return values;
}

export async function createNoticeAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  let noticeId = "";
  const refused = await attempt(async () => {
    ({ noticeId } = await peopleServices().run(createNotice, actor, {
      associationId,
      meetingType: text(form, "meetingType") as MeetingType,
      details: {
        meetingDate: text(form, "meetingDate"),
        startTime: text(form, "startTime"),
        place: text(form, "place"),
        ...meetingKind(form),
      },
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
          ...meetingKind(form),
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
        ...agendaItemDetails(form),
        // A Manager conflict item is added with its first document (§ 468.4335(3)).
        documents: form.get("documentUploadId")
          ? [{ uploadId: text(form, "documentUploadId"), title: text(form, "documentTitle") }]
          : [],
      }),
    typedItem(form),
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
      peopleServices().run(editAgendaItem, actor, { associationId, noticeId, agendaItemId, ...agendaItemDetails(form) }),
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

/** A one-time address for the browser to upload an Agenda Item's document to, before a command keeps it. */
export async function beginAgendaDocumentUploadAction(associationId: string): Promise<{ uploadId: string; url: string }> {
  await requireManagerOf(associationId);
  return getFileStore().beginUpload(associationId);
}

export async function attachAgendaDocumentAction(
  associationId: string,
  noticeId: string,
  agendaItemId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(attachAgendaDocument, actor, {
        associationId,
        noticeId,
        agendaItemId,
        uploadId: text(form, "documentUploadId"),
        title: text(form, "documentTitle"),
        ...placementChoice(form),
      }),
    typedItem(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Document attached." };
}

/** A new version of a document: a new PDF, and a new title if one is typed. */
export async function replaceAgendaDocumentAction(
  associationId: string,
  noticeId: string,
  agendaItemId: string,
  documentId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  let version = 0;
  const refused = await attempt(async () => {
    ({ version } = await peopleServices().run(replaceAgendaDocument, actor, {
      associationId,
      noticeId,
      agendaItemId,
      documentId,
      uploadId: text(form, "documentUploadId"),
      title: text(form, "documentTitle"),
    }));
  }, typedItem(form));
  if (refused) return refused;
  refresh();
  return { problem: null, saved: `Version ${version} added.` };
}

export async function setAgendaDocumentPlacementAction(
  associationId: string,
  noticeId: string,
  agendaItemId: string,
  documentId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(setAgendaDocumentPlacement, actor, {
        associationId,
        noticeId,
        agendaItemId,
        documentId,
        ...placementChoice(form),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Saved." };
}

/** Posts a document's latest version to the Owner Area, after the (5)(g) confirmation (D-080, D-088). */
export async function publishAgendaDocumentAction(
  associationId: string,
  noticeId: string,
  agendaItemId: string,
  documentId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const ticked = form.getAll("redactionConfirmed").map(String);
  const refused = await attempt(
    () =>
      peopleServices().run(publishAgendaDocument, actor, {
        associationId,
        noticeId,
        agendaItemId,
        documentId,
        authorisingDirector: text(form, "authorisingDirector"),
        redactionConfirmed: ticked,
        acknowledgeLate: form.get("acknowledgeLate") === "on",
      }),
    // Every ticked item, one per line, to tick again after a problem.
    { ...typedValues(form), redactionConfirmed: ticked.join("\n") },
  );
  // Either way the page shows the document as it now stands, late since it was opened included.
  refresh();
  if (refused) return refused;
  // The Notices Page now says the item has documents (D-014).
  updateTag(publicNoticesTag(associationId));
  return { problem: null, saved: "Posted to the Owner Area." };
}

export async function removeAgendaDocumentAction(
  associationId: string,
  noticeId: string,
  agendaItemId: string,
  documentId: string,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(() =>
    peopleServices().run(removeAgendaDocument, actor, { associationId, noticeId, agendaItemId, documentId }),
  );
  if (refused) return refused;
  refresh();
  // A posted document leaves the Owner Area, and the Notices Page may no longer point to it.
  updateTag(publicNoticesTag(associationId));
  return { problem: null, saved: "Document removed." };
}

/** A one-time address for the browser to upload a signed notice affidavit to, before a command keeps it. */
export async function beginAffidavitUploadAction(associationId: string): Promise<{ uploadId: string; url: string }> {
  await requireManagerOf(associationId);
  return getFileStore().beginUpload(associationId);
}

/** Keeps a Members' Meeting's signed notice affidavit, in the Workspace only (L-15, D-092). */
export async function uploadNoticeAffidavitAction(
  associationId: string,
  noticeId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  let version = 0;
  const refused = await attempt(async () => {
    ({ version } = await peopleServices().run(uploadNoticeAffidavit, actor, {
      associationId,
      noticeId,
      uploadId: text(form, "affidavitUploadId"),
      fileName: text(form, "affidavitUploadIdName"),
    }));
  });
  if (refused) return refused;
  refresh();
  return {
    problem: null,
    saved: version > 1 ? `Affidavit version ${version} kept. Every earlier version is kept too.` : "Affidavit kept.",
  };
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

/**
 * Produces the next Board Packet version for a Board Meeting (D-054, D-055):
 * frozen and kept, for directors only (L-21). Nothing here Publishes it.
 */
export async function produceBoardPacketAction(associationId: string, noticeId: string): Promise<FormState> {
  const actor = await managerActor(associationId);
  let version = 0;
  const refused = await attempt(async () => {
    ({ version } = await peopleServices().run(produceBoardPacket(getPdfRenderer()), actor, { associationId, noticeId }));
  });
  if (refused) return refused;
  refresh();
  return { problem: null, saved: `Board Packet version ${version} produced.` };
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
