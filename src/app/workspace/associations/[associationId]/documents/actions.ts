"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { describeNone, isNoneAnswer, type CertificateKind, type UploadSection } from "@/lib/association-documents";
import { formatCalendarDate } from "@/lib/format";
import {
  addAmendment,
  addAssociationDocument,
  addPreviousWebsiteBidList,
  adoptRetentionRulesDraft,
  addDirectorCertificate,
  addDirectorEntry,
  confirmNoneAsOf,
  markCopyOrNoticeNotDone,
  publishBatchToOwnerArea,
  publishToOwnerArea,
  recordDirectorLeft,
  refileAssociationDocument,
  removeFromOwnerArea,
  replaceAssociationDocument,
  saveRetentionRulesDraft,
  sortUnsortedFile,
  tickCopyOrNotice,
  uploadUnsorted,
  type Placement,
} from "@/server/association-documents/commands";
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

/** A version's title, date, expiry, adoption and files, as the upload, Replace and Add amendment forms send them. */
function versionInput(form: FormData) {
  return {
    title: text(form, "title"),
    documentDate: text(form, "documentDate"),
    expiresOn: text(form, "expiresOn") || null,
    adoptionDirector: text(form, "adoptionDirector") || null,
    postedCopy: { uploadId: text(form, "postedUploadId"), fileName: text(form, "postedUploadIdName") },
    // A meeting recording may be posted as a link in place of a file (D-265).
    postedLink: text(form, "postedLink") || null,
    original: text(form, "originalUploadId")
      ? { uploadId: text(form, "originalUploadId"), fileName: text(form, "originalUploadIdName") }
      : null,
  };
}

/** What was typed, to put back after a problem. A file is chosen again. */
function typedWithoutFiles(form: FormData): Record<string, string> {
  const values = typedValues(form);
  for (const field of ["postedUploadId", "postedUploadIdName", "originalUploadId", "originalUploadIdName"]) delete values[field];
  return values;
}

/** Uploads a document into its section, then opens it, ready to Publish. */
export async function addDocumentAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  let documentId = "";
  const refused = await attempt(async () => {
    const fiscalYear = text(form, "fiscalYear");
    ({ documentId } = await peopleServices().run(addAssociationDocument, actor, {
      associationId,
      section: text(form, "section") as UploadSection,
      fiscalYear: fiscalYear ? Number(fiscalYear) : null,
      proposed: text(form, "proposed") === "yes",
      ...versionInput(form),
    }));
  }, typedWithoutFiles(form));
  if (refused) return refused;
  redirect(`/associations/${associationId}/documents/${documentId}?added=1`);
}

/** Uploads a list of bids from the previous website into section e, then opens it, ready to Publish (D-145). */
export async function addPreviousWebsiteBidListAction(
  associationId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  let documentId = "";
  const refused = await attempt(async () => {
    const { postedCopy, original } = versionInput(form);
    ({ documentId } = await peopleServices().run(addPreviousWebsiteBidList, actor, {
      associationId,
      biddingClosedOn: text(form, "biddingClosedOn"),
      postedCopy,
      original,
    }));
  }, typedWithoutFiles(form));
  if (refused) return refused;
  redirect(`/associations/${associationId}/documents/${documentId}?added=1`);
}

/** Files an amendment under its base document, then opens it, ready to Publish (D-087). */
export async function addAmendmentAction(
  associationId: string,
  baseDocumentId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  let documentId = "";
  const refused = await attempt(async () => {
    const { title, documentDate, postedCopy, original } = versionInput(form);
    ({ documentId } = await peopleServices().run(addAmendment, actor, {
      associationId,
      baseDocumentId,
      title,
      documentDate,
      postedCopy,
      original,
    }));
  }, typedWithoutFiles(form));
  if (refused) return refused;
  redirect(`/associations/${associationId}/documents/${documentId}?added=1`);
}

/** Uploads a new version of a document; owners keep seeing the one before until it is Published (D-087). */
export async function replaceDocumentAction(
  associationId: string,
  documentId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  let version = 0;
  const refused = await attempt(async () => {
    ({ version } = await peopleServices().run(replaceAssociationDocument, actor, {
      associationId,
      documentId,
      ...versionInput(form),
    }));
  }, typedWithoutFiles(form));
  if (refused) return refused;
  redirect(`/associations/${associationId}/documents/${documentId}?replaced=${version}`);
}

/** Takes a document out of the Owner Area, with a reason. It stays in the Workspace (D-087). */
export async function removeDocumentAction(
  associationId: string,
  documentId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () => peopleServices().run(removeFromOwnerArea, actor, { associationId, documentId, reason: text(form, "reason") }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Removed from the Owner Area. It stays here, with every version." };
}

/** Re-files a document filed outside the catalog, before staff corrected the chapter, into a section of it (D-260). */
export async function refileDocumentAction(
  associationId: string,
  documentId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () => peopleServices().run(refileAssociationDocument, actor, { associationId, documentId, section: text(form, "section") }),
    typedValues(form),
  );
  if (refused) return refused;
  redirect(`/associations/${associationId}/documents/${documentId}?refiled=1`);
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

/**
 * Confirms that a section has nothing to post, as of today: "None as of" for
 * Chapter 720, or a condominium's "None exists" or "Not applicable" with a
 * reason (D-266).
 */
export async function confirmNoneAction(
  associationId: string,
  section: UploadSection,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const answer = text(form, "answer");
  let saved = "";
  const refused = await attempt(async () => {
    const result = await peopleServices().run(confirmNoneAsOf, actor, {
      associationId,
      section,
      answer: isNoneAnswer(answer) ? answer : undefined,
      reason: form.has("reason") ? text(form, "reason") : undefined,
    });
    saved = describeNone({ answer: result.answer, asOf: result.noneAsOf, reason: null });
  }, typedValues(form));
  if (refused) return refused;
  refresh();
  return { problem: null, saved: `Confirmed: ${saved.charAt(0).toLowerCase()}${saved.slice(1)}.` };
}

/** Adds a director's entry to Director certifications, then opens it (D-093). */
export async function addDirectorAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  let directorEntryId = "";
  const refused = await attempt(async () => {
    ({ directorEntryId } = await peopleServices().run(addDirectorEntry, actor, {
      associationId,
      directorName: text(form, "directorName"),
      tookOfficeOn: text(form, "tookOfficeOn"),
      tookOfficeBy: text(form, "tookOfficeBy") as "elected" | "appointed",
    }));
  }, typedValues(form));
  if (refused) return refused;
  redirect(`/associations/${associationId}/documents/directors/${directorEntryId}?added=1`);
}

/** Adds a certificate to a director's entry, then opens it, ready to Publish (D-093; L-27). */
export async function addCertificateAction(
  associationId: string,
  directorEntryId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  let documentId = "";
  const refused = await attempt(async () => {
    const { title, documentDate, postedCopy, original } = versionInput(form);
    ({ documentId } = await peopleServices().run(addDirectorCertificate, actor, {
      associationId,
      directorEntryId,
      certificateKind: text(form, "certificateKind") as CertificateKind,
      title,
      documentDate,
      postedCopy,
      original,
    }));
  }, typedWithoutFiles(form));
  if (refused) return refused;
  redirect(`/associations/${associationId}/documents/${documentId}?added=1`);
}

/** Marks a director "no longer serving": their certificates leave the Owner Area (D-093). */
export async function directorLeftAction(
  associationId: string,
  directorEntryId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () => peopleServices().run(recordDirectorLeft, actor, { associationId, directorEntryId, leftOn: text(form, "leftOn") }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Marked no longer serving. Their certificates have left the Owner Area and stay here." };
}

/** Ticks a copy-or-notice duty done on a date (D-097), a condominium's financial report delivery with its affidavit (D-283). */
export async function tickDutyAction(
  associationId: string,
  documentId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const ticked = form.getAll("redactionConfirmed").map(String);
  let result = { doneOn: "", affidavitDocumentId: null as string | null, affidavitPublished: false };
  const refused = await attempt(
    async () => {
      result = await peopleServices().run(tickCopyOrNotice, actor, {
        associationId,
        documentId,
        doneOn: text(form, "doneOn"),
        // A condominium's financial report delivery is ticked with its affidavit (D-283).
        affidavit: form.has("signedOn")
          ? {
              uploadId: text(form, "affidavitUploadId"),
              fileName: text(form, "affidavitUploadIdName"),
              signedOn: text(form, "signedOn"),
              authorisingDirector: form.has("authorisingDirector") ? text(form, "authorisingDirector") : null,
              redactionConfirmed: ticked,
            }
          : null,
      });
    },
    // Every ticked item, one per line, to tick again after a problem.
    { ...typedValues(form), redactionConfirmed: ticked.join("\n") },
  );
  if (refused) return refused;
  refresh();
  const affidavit = result.affidavitDocumentId
    ? result.affidavitPublished
      ? " The affidavit is published to the Owner Area under Affidavits."
      : " The affidavit is saved under Affidavits, to publish once the site has launched."
    : "";
  return { problem: null, saved: `Ticked: done on ${formatCalendarDate(result.doneOn)}.${affidavit}` };
}

/** Closes an overdue copy-or-notice duty as Not done, with the reason (D-135). */
export async function dutyNotDoneAction(
  associationId: string,
  documentId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () => peopleServices().run(markCopyOrNoticeNotDone, actor, { associationId, documentId, reason: text(form, "reason") }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Closed as Not done." };
}

/** Saves the Manager's edit of the retention rules draft (D-090). */
export async function saveRetentionDraftAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () => peopleServices().run(saveRetentionRulesDraft, actor, { associationId, body: text(form, "body") }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Draft saved." };
}

/** Records the Board's adoption of the saved draft; the app makes the rules from it, then opens them, ready to Publish. */
export async function adoptRetentionDraftAction(
  associationId: string,
  draftId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  let documentId = "";
  let version = 0;
  const refused = await attempt(async () => {
    ({ documentId, version } = await peopleServices().run(adoptRetentionRulesDraft, actor, {
      associationId,
      draftId,
      adoptedOn: text(form, "adoptedOn"),
      adoptionDirector: text(form, "adoptionDirector"),
    }));
  }, typedValues(form));
  if (refused) return refused;
  redirect(`/associations/${associationId}/documents/${documentId}?${version === 1 ? "added=1" : `replaced=${version}`}`);
}

/** Upload several (D-141): the files the browser sent to quarantine go into the Unsorted tray. */
export async function uploadSeveralAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  const uploadIds = form.getAll("uploadId").map(String);
  const names = form.getAll("uploadName").map(String);
  let count = 0;
  const refused = await attempt(async () => {
    const { unsortedFileIds } = await peopleServices().run(uploadUnsorted, actor, {
      associationId,
      files: uploadIds.map((uploadId, index) => ({ uploadId, fileName: names[index] ?? null })),
    });
    count = unsortedFileIds.length;
  });
  if (refused) return refused;
  refresh();
  return { problem: null, saved: `${count === 1 ? "1 file" : `${count} files`} added to Unsorted. Sort each into its section.` };
}

/** Where the sort form places the file: its section, and what it is there (D-141). */
function placementOf(form: FormData): Placement {
  const section = text(form, "section") as UploadSection;
  if (section === "director_certifications") {
    return {
      kind: "certificate",
      directorEntryId: text(form, "directorEntryId"),
      certificateKind: text(form, "certificateKind") as CertificateKind,
    };
  }
  if (text(form, "kind") === "amendment") return { kind: "amendment", baseDocumentId: text(form, "baseDocumentId") };
  const fiscalYear = text(form, "fiscalYear");
  return { kind: "document", section, fiscalYear: fiscalYear ? Number(fiscalYear) : null, proposed: text(form, "proposed") === "yes" };
}

/** Sorts an unsorted file into one section as a new document, then opens it, ready to Publish (D-141). */
export async function sortUnsortedAction(
  associationId: string,
  unsortedFileId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  let documentId = "";
  const refused = await attempt(async () => {
    const { title, documentDate, expiresOn, adoptionDirector, postedCopy } = versionInput(form);
    ({ documentId } = await peopleServices().run(sortUnsortedFile, actor, {
      associationId,
      unsortedFileId,
      placement: placementOf(form),
      title,
      documentDate,
      expiresOn,
      adoptionDirector,
      postedCopy: postedCopy.uploadId ? postedCopy : null,
    }));
  }, typedWithoutFiles(form));
  if (refused) return refused;
  redirect(`/associations/${associationId}/documents/${documentId}?sorted=1`);
}

/** A batch Publish (D-142): one (5)(g) confirmation for every document left ticked. */
export async function publishBatchAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  const ticked = form.getAll("redactionConfirmed").map(String);
  const documentIds = form.getAll("documentId").map(String);
  let count = 0;
  const refused = await attempt(
    async () => {
      const { published } = await peopleServices().run(publishBatchToOwnerArea, actor, {
        associationId,
        documentIds,
        authorisingDirector: text(form, "authorisingDirector"),
        redactionConfirmed: ticked,
      });
      count = published.length;
    },
    // Every ticked item and document, one per line, to tick again after a problem.
    { ...typedValues(form), redactionConfirmed: ticked.join("\n"), documentId: documentIds.join("\n") },
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: `Published ${count === 1 ? "1 document" : `${count} documents`} to the Owner Area.` };
}
