"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { parseDollars } from "@/lib/money";
import { rebidContract } from "@/server/bid-requests/commands";
import { attachSignedContract } from "@/server/bid-requests/selection";
import {
  correctContract,
  enterContract,
  publishContractDocument,
  renewContract,
  type ContractDetails,
} from "@/server/contracts/commands";
import type { CompetitiveBidsAnswer } from "@/server/db/schema.generated";
import { getFileStore } from "@/server/files/runtime";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../session";
import { attempt, managerActor, typedValues, type FormState } from "../act";

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

/** A one-time address for the browser to upload a signed contract or a redacted copy to, before a command keeps it. */
export async function beginContractUploadAction(associationId: string): Promise<{ uploadId: string; url: string }> {
  await requireManagerOf(associationId);
  return getFileStore().beginUpload(associationId);
}

/** "yes" or "no" from a radio group; anything else is unanswered, which the command refuses. */
function yesNo(form: FormData, name: string): boolean {
  const value = text(form, name);
  return (value === "yes" ? true : value === "no" ? false : undefined) as boolean;
}

/** The first-year value typed in dollars: empty is none; anything that isn't an amount is a problem. */
function firstYearValue(form: FormData): { cents: number | null } | { problem: string } {
  const typed = text(form, "firstYearValue").trim();
  if (!typed) return { cents: null };
  const cents = parseDollars(typed);
  return cents === null ? { problem: "The first-year value must be an amount such as 58,800." } : { cents };
}

/** What was typed, to put back after a problem. A file is chosen again. */
function typedWithoutFiles(form: FormData): Record<string, string> {
  const values = typedValues(form);
  for (const field of ["signedUploadId", "signedUploadIdName", "redactedUploadId", "redactedUploadIdName"]) delete values[field];
  return values;
}

function contractDetails(form: FormData, cents: number | null): ContractDetails {
  return {
    party: text(form, "party"),
    subject: text(form, "subject"),
    signedOn: text(form, "signedOn"),
    startsOn: text(form, "startsOn"),
    endsOn: text(form, "endsOn") || null,
    firstYearValueCents: cents,
    thirtyDayCancellation: yesNo(form, "thirtyDayCancellation"),
    directorOfficerInterest: form.get("directorOfficerInterest") === "on",
    conflictOfInterest: form.get("conflictOfInterest") === "on",
  };
}

/**
 * Enters a Contract (D-048, D-099). Save opens it; Save and add another keeps
 * the form, emptied, for the next one (D-143).
 */
export async function enterContractAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  const value = firstYearValue(form);
  if ("problem" in value) return { problem: value.problem, values: typedWithoutFiles(form) };
  let contractId = "";
  const refused = await attempt(async () => {
    ({ contractId } = await peopleServices().run(enterContract, actor, {
      associationId,
      ...contractDetails(form, value.cents),
      signedFile: { uploadId: text(form, "signedUploadId"), fileName: text(form, "signedUploadIdName") },
    }));
  }, typedWithoutFiles(form));
  if (refused) return refused;
  if (text(form, "then") === "another") {
    refresh();
    return { problem: null, saved: `Saved ${text(form, "party").trim()}'s contract. Enter the next one.` };
  }
  redirect(`/associations/${associationId}/contracts/${contractId}`);
}

export async function correctContractAction(
  associationId: string,
  contractId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const value = firstYearValue(form);
  if ("problem" in value) return { problem: value.problem, values: typedValues(form) };
  const refused = await attempt(
    () =>
      peopleServices().run(correctContract, actor, {
        associationId,
        contractId,
        changes: contractDetails(form, value.cents),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Saved." };
}

/** Records a renewal without re-bidding (D-049). A missing 30-day cancellation right is warned about, never refused. */
export async function renewContractAction(
  associationId: string,
  contractId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const value = firstYearValue(form);
  if ("problem" in value) return { problem: value.problem, values: typedWithoutFiles(form) };
  let warning: string | null = null;
  const refused = await attempt(async () => {
    ({ warning } = await peopleServices().run(renewContract, actor, {
      associationId,
      contractId,
      endsOn: text(form, "endsOn"),
      signedOn: text(form, "signedOn"),
      firstYearValueCents: value.cents,
      thirtyDayCancellation: yesNo(form, "thirtyDayCancellation"),
      authorisingDirector: text(form, "authorisingDirector"),
      signedFile: { uploadId: text(form, "signedUploadId"), fileName: text(form, "signedUploadIdName") },
    }));
  }, typedWithoutFiles(form));
  if (refused) return refused;
  refresh();
  return { problem: null, saved: warning ? `Renewal recorded. ${warning}` : "Renewal recorded." };
}

export async function publishContractAction(
  associationId: string,
  contractId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const ticked = form.getAll("redactionConfirmed").map(String);
  const redacted = text(form, "redactedUploadId");
  const refused = await attempt(
    () =>
      peopleServices().run(publishContractDocument, actor, {
        associationId,
        contractId,
        redactedCopy: redacted ? { uploadId: redacted, fileName: text(form, "redactedUploadIdName") } : null,
        authorisingDirector: text(form, "authorisingDirector"),
        redactionConfirmed: ticked,
      }),
    // Every ticked item, one per line, to tick again after a problem.
    { ...typedWithoutFiles(form), redactionConfirmed: ticked.join("\n") },
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Published to the Owner Area." };
}

/** Re-bids the Contract as a new linked Bid Request, then opens it (D-049). */
export async function rebidContractAction(
  associationId: string,
  contractId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  let bidRequestId = "";
  const refused = await attempt(async () => {
    ({ bidRequestId } = await peopleServices().run(rebidContract, actor, {
      associationId,
      contractId,
      title: text(form, "title"),
      scope: text(form, "scope"),
      bidDueOn: text(form, "bidDueOn"),
      desiredStartOn: text(form, "desiredStartOn"),
      incumbentContractEndsOn: text(form, "incumbentContractEndsOn"),
      competitiveBidsRequired: text(form, "competitiveBidsRequired") as CompetitiveBidsAnswer,
      // One Scope Line per line of the box.
      scopeLines: text(form, "scopeLines").split(/\r?\n/),
      incumbent: { contactName: text(form, "contactName"), email: text(form, "email"), phone: text(form, "phone") },
    }));
  }, typedValues(form));
  if (refused) return refused;
  redirect(`/associations/${associationId}/bid-requests/${bidRequestId}`);
}

/**
 * Attaches the signed Contract to a Bid Request's Selection (D-047): the
 * Contract is created and the Bid Request becomes Contracted. The page then
 * shows it Contracted, with a link to the Contract.
 */
export async function attachSignedContractAction(
  associationId: string,
  bidRequestId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const value = firstYearValue(form);
  if ("problem" in value) return { problem: value.problem, values: typedWithoutFiles(form) };
  const refused = await attempt(
    () =>
      peopleServices().run(attachSignedContract, actor, {
        associationId,
        bidRequestId,
        ...contractDetails(form, value.cents),
        signedFile: { uploadId: text(form, "signedUploadId"), fileName: text(form, "signedUploadIdName") },
      }),
    typedWithoutFiles(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Signed Contract attached. This Bid Request is Contracted." };
}
