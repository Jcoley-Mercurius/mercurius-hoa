"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import {
  bulkInviteOwners,
  inviteOwner,
  previewBulkInvite,
  type BulkInvitePreview,
} from "@/server/owner-area/invitations";
import { liftOwnerLoginSuspension, resetOwnerSecondFactor, suspendOwnerLogin } from "@/server/owner-area/logins";
import { peopleServices } from "@/server/people/runtime";
import {
  addOwnerToParcel,
  addParcel,
  addRepresentative,
  applyRosterUpload,
  editOwner,
  editParcel,
  recordEmailConsent,
  removeOwnerFromParcel,
  removeParcel,
  removeRepresentative,
  revokeEmailConsent,
  type OwnerChoice,
} from "@/server/roster/commands";
import { MAX_CSV_BYTES } from "@/server/roster/csv";
import { previewRosterUpload, type RosterUploadPreview } from "@/server/roster/queries";
import { describeHolder, diffChangesAnything, diffRemovesAnything } from "@/server/roster/roster-csv";
import { requireManagerOf } from "../../../session";
import { attempt, managerActor, typedValues, type FormState } from "../act";

const text = (form: FormData, name: string) => String(form.get(name) ?? "");
const confirmed = (form: FormData) => form.get("confirmLossOfAccess") === "on";

// ---------------------------------------------------------------------------
// Upload: preview, then apply
// ---------------------------------------------------------------------------

/** What the upload screen shows: the file's preview, and the file itself to apply. */
export interface UploadState {
  problem: string | null;
  preview?: UploadPreview;
}

export interface UploadPreview extends RosterUploadPreview {
  fileName: string;
  csv: string;
  /** Whether applying it would change anything, and take anything off. */
  changes: boolean;
  removes: boolean;
  /** Who would lose all access, as the confirmation names them. */
  losing: string[];
}

/** Reads the chosen file and previews it. Nothing is saved (D-056). */
export async function previewUploadAction(associationId: string, _previous: UploadState, form: FormData): Promise<UploadState> {
  await requireManagerOf(associationId);
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { problem: "Choose the Roster CSV to upload." };
  if (file.size > MAX_CSV_BYTES) return { problem: "That file is too large for a Roster. Upload the CSV from the template." };
  if (!/\.(csv|txt)$/i.test(file.name)) {
    return { problem: "Upload the Roster as a CSV file. In a spreadsheet, use Save As and choose CSV." };
  }
  const csv = await file.text();
  const { database, clock } = peopleServices();
  const preview = await previewRosterUpload(database, associationId, csv, clock.now());
  const { diff } = preview;
  return {
    problem: null,
    preview: {
      ...preview,
      fileName: file.name,
      csv,
      changes: diff !== null && diffChangesAnything(diff),
      removes: diff !== null && diffRemovesAnything(diff),
      losing: diff?.losingAccess.map(describeHolder) ?? [],
    },
  };
}

export async function applyUploadAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  const losingAccess = form.getAll("losingAccess").map(String);
  const refused = await attempt(() =>
    peopleServices().run(applyRosterUpload, actor, {
      associationId,
      csv: text(form, "csv"),
      // The names the preview showed travel with the confirmation, so a stale preview is refused.
      confirmed: form.get("confirmRemovals") === "on" ? { losingAccess } : null,
      reason: text(form, "reason"),
    }),
  );
  if (refused) return refused;
  redirect(`/associations/${associationId}/roster?uploaded=1`);
}

// ---------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------

/** An owner chosen from the Roster, or typed in as someone new. */
function ownerChoice(form: FormData): OwnerChoice {
  const ownerId = text(form, "ownerId");
  if (ownerId && ownerId !== "new") return { ownerId };
  return { name: text(form, "ownerName"), mailingAddress: text(form, "mailingAddress") };
}

export async function addParcelAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  let parcelId = "";
  const refused = await attempt(async () => {
    ({ parcelId } = await peopleServices().run(addParcel, actor, {
      associationId,
      parcelIdentification: text(form, "parcelIdentification"),
      propertyAddress: text(form, "propertyAddress"),
      owner: ownerChoice(form),
      reason: text(form, "reason"),
    }));
  }, typedValues(form));
  if (refused) return refused;
  redirect(`/associations/${associationId}/roster/parcels/${parcelId}`);
}

export async function editParcelAction(
  associationId: string,
  parcelId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(editParcel, actor, {
        associationId,
        parcelId,
        changes: {
          parcelIdentification: text(form, "parcelIdentification"),
          propertyAddress: text(form, "propertyAddress"),
        },
        reason: text(form, "reason"),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Saved." };
}

export async function removeParcelAction(
  associationId: string,
  parcelId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(removeParcel, actor, {
        associationId,
        parcelId,
        reason: text(form, "reason"),
        confirmLossOfAccess: confirmed(form),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  redirect(`/associations/${associationId}/roster?removed=${encodeURIComponent(text(form, "parcelLabel"))}`);
}

export async function addOwnerAction(
  associationId: string,
  parcelId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(addOwnerToParcel, actor, {
        associationId,
        parcelId,
        owner: ownerChoice(form),
        reason: text(form, "reason"),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Owner added." };
}

export async function removeOwnerAction(
  associationId: string,
  parcelId: string,
  ownerId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(removeOwnerFromParcel, actor, {
        associationId,
        parcelId,
        ownerId,
        reason: text(form, "reason"),
        confirmLossOfAccess: confirmed(form),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null };
}

export async function editOwnerAction(
  associationId: string,
  ownerId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(editOwner, actor, {
        associationId,
        ownerId,
        changes: {
          name: text(form, "name"),
          mailingAddress: text(form, "mailingAddress"),
          telephone: text(form, "telephone"),
        },
        reason: text(form, "reason"),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Saved." };
}

export async function recordConsentAction(
  associationId: string,
  ownerId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(recordEmailConsent, actor, {
        associationId,
        ownerId,
        address: text(form, "noticeEmail"),
        consentedOn: text(form, "consentedOn"),
        consentSource: text(form, "consentSource"),
        reason: text(form, "reason"),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  // The section changes shape once consent is on file; the page says what happened.
  redirect(`/associations/${associationId}/roster/owners/${ownerId}?consent=recorded`);
}

export async function revokeConsentAction(
  associationId: string,
  ownerId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(revokeEmailConsent, actor, {
        associationId,
        ownerId,
        revokedOn: text(form, "revokedOn"),
        source: text(form, "revocationSource"),
        reason: text(form, "reason"),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  redirect(`/associations/${associationId}/roster/owners/${ownerId}?consent=revoked`);
}

export async function addRepresentativeAction(
  associationId: string,
  ownerId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(addRepresentative, actor, {
        associationId,
        ownerId,
        name: text(form, "name"),
        basis: text(form, "basis"),
        reason: text(form, "reason"),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Representative added." };
}

export async function removeRepresentativeAction(
  associationId: string,
  ownerId: string,
  representativeId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(removeRepresentative, actor, {
        associationId,
        ownerId,
        representativeId,
        reason: text(form, "reason"),
        confirmLossOfAccess: confirmed(form),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null };
}

// ---------------------------------------------------------------------------
// Owner Area access
// ---------------------------------------------------------------------------

/** Invites an owner who is a person, or an entity's representative, to the Owner Area (D-057). */
export async function inviteOwnerAction(
  associationId: string,
  ownerId: string,
  representativeId: string | null,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(inviteOwner, actor, {
        associationId,
        person: representativeId ? { representativeId } : { ownerId },
        email: text(form, "email"),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  redirect(`/associations/${associationId}/roster/owners/${ownerId}?access=invited`);
}

/** What a Manager does to an owner's login: suspend it, lift the suspension, reset its second factor (D-060, D-126). */
const LOGIN_COMMANDS = {
  suspend: suspendOwnerLogin,
  lift: liftOwnerLoginSuspension,
  reset: resetOwnerSecondFactor,
} as const;

const LOGIN_DONE = { suspend: "suspended", lift: "lifted", reset: "reset" } as const;

export async function ownerLoginAction(
  associationId: string,
  ownerId: string,
  personId: string,
  what: keyof typeof LOGIN_COMMANDS,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () => peopleServices().run(LOGIN_COMMANDS[what], actor, { associationId, personId, reason: text(form, "reason") }),
    typedValues(form),
  );
  if (refused) return refused;
  redirect(`/associations/${associationId}/roster/owners/${ownerId}?access=${LOGIN_DONE[what]}`);
}

// ---------------------------------------------------------------------------
// Bulk invite: preview, then send (D-146)
// ---------------------------------------------------------------------------

export interface BulkInviteState {
  problem: string | null;
  preview?: BulkInvitePreview & { fileName: string; csv: string };
}

/** Reads the chosen file and previews who it would invite. Nothing is sent and the Roster is unchanged. */
export async function previewBulkInviteAction(
  associationId: string,
  _previous: BulkInviteState,
  form: FormData,
): Promise<BulkInviteState> {
  await requireManagerOf(associationId);
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { problem: "Choose the bulk-invite CSV to check." };
  if (file.size > MAX_CSV_BYTES) return { problem: "That file is too large. Use the bulk-invite template." };
  if (!/\.(csv|txt)$/i.test(file.name)) {
    return { problem: "Upload the file as a CSV. In a spreadsheet, use Save As and choose CSV." };
  }
  const csv = await file.text();
  const { database, clock } = peopleServices();
  const preview = await previewBulkInvite(database, associationId, csv, clock.now());
  return { problem: null, preview: { ...preview, fileName: file.name, csv } };
}

export async function sendBulkInviteAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  let invited = 0;
  const refused = await attempt(async () => {
    ({ invited } = await peopleServices().run(bulkInviteOwners, actor, {
      associationId,
      csv: text(form, "csv"),
      expected: Number(text(form, "expected")),
    }));
  });
  if (refused) return refused;
  redirect(`/associations/${associationId}/roster?invited=${invited}`);
}
