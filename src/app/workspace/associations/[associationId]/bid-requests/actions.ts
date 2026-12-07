"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { parseDollars } from "@/lib/money";
import { attachScopeDocument, recordBid, type BidForm } from "@/server/bid-requests/bids";
import { writeComparisonNote } from "@/server/bid-requests/notes";
import { cancelBidRequest, closeBidding, reopenBidding } from "@/server/bid-requests/closing";
import { publishBidList } from "@/server/bid-requests/publish-bid-list";
import { recordSelection, undoSelection } from "@/server/bid-requests/selection";
import {
  addCandidate,
  addScopeLine,
  editBidRequest,
  editScopeLine,
  markNotConsidered,
  moveScopeLine,
  openBidRequest,
  removeScopeLine,
  setCandidateOutcome,
  type BidRequestDetails,
  type ManualOutcome,
} from "@/server/bid-requests/commands";
import type {
  BidChannel,
  BidStatement,
  CandidateSource,
  CompetitiveBidsAnswer,
  GeneralLiabilityCover,
  PriceBasis,
  ScopeLineMark,
  WorkersCompCover,
} from "@/server/db/schema.generated";
import { getFileStore } from "@/server/files/runtime";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../session";
import { attempt, managerActor, typedValues, type FormState } from "../act";

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

/** A Bid Request's details from its form. An unanswered question arrives empty; the command refuses it. */
function bidRequestDetails(form: FormData): BidRequestDetails {
  return {
    title: text(form, "title"),
    scope: text(form, "scope"),
    bidDueOn: text(form, "bidDueOn"),
    desiredStartOn: text(form, "desiredStartOn"),
    incumbentContractEndsOn: text(form, "incumbentContractEndsOn"),
    competitiveBidsRequired: text(form, "competitiveBidsRequired") as CompetitiveBidsAnswer,
  };
}

export async function openBidRequestAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const actor = await managerActor(associationId);
  let bidRequestId = "";
  const refused = await attempt(async () => {
    ({ bidRequestId } = await peopleServices().run(openBidRequest, actor, {
      associationId,
      ...bidRequestDetails(form),
      // One Scope Line per line of the box.
      scopeLines: text(form, "scopeLines").split(/\r?\n/),
    }));
  }, typedValues(form));
  if (refused) return refused;
  redirect(`/associations/${associationId}/bid-requests/${bidRequestId}`);
}

export async function editBidRequestAction(
  associationId: string,
  bidRequestId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () => peopleServices().run(editBidRequest, actor, { associationId, bidRequestId, changes: bidRequestDetails(form) }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Saved." };
}

export async function addScopeLineAction(
  associationId: string,
  bidRequestId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () => peopleServices().run(addScopeLine, actor, { associationId, bidRequestId, description: text(form, "description") }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Scope Line added." };
}

export async function editScopeLineAction(
  associationId: string,
  bidRequestId: string,
  scopeLineId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(editScopeLine, actor, {
        associationId,
        bidRequestId,
        scopeLineId,
        description: text(form, "description"),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Scope Line saved." };
}

/** Moves a line up or down, or takes it off, as the button pressed says. */
export async function arrangeScopeLineAction(
  associationId: string,
  bidRequestId: string,
  scopeLineId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const { run } = peopleServices();
  const operation = text(form, "operation");
  const refused = await attempt(() =>
    operation === "remove"
      ? run(removeScopeLine, actor, { associationId, bidRequestId, scopeLineId })
      : run(moveScopeLine, actor, {
          associationId,
          bidRequestId,
          scopeLineId,
          direction: operation === "up" ? "up" : "down",
        }),
  );
  if (refused) return refused;
  refresh();
  return { problem: null };
}

export async function addCandidateAction(
  associationId: string,
  bidRequestId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(addCandidate, actor, {
        associationId,
        bidRequestId,
        source: text(form, "source") as CandidateSource,
        businessName: text(form, "businessName"),
        contactName: text(form, "contactName"),
        email: text(form, "email"),
        phone: text(form, "phone"),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Candidate added." };
}

export async function setCandidateOutcomeAction(
  associationId: string,
  bidRequestId: string,
  candidateId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(setCandidateOutcome, actor, {
        associationId,
        bidRequestId,
        candidateId,
        outcome: text(form, "outcome") as ManualOutcome,
      }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Outcome saved." };
}

export async function markNotConsideredAction(
  associationId: string,
  bidRequestId: string,
  candidateId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(markNotConsidered, actor, { associationId, bidRequestId, candidateId, reason: text(form, "reason") }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Marked Not considered." };
}

// ---------------------------------------------------------------------------
// Files: scope documents and Bids (D-042, D-052, D-123)
// ---------------------------------------------------------------------------

/** A one-time address for the browser to upload a Bid or scope document to, before a command keeps it. */
export async function beginBidRequestUploadAction(associationId: string): Promise<{ uploadId: string; url: string }> {
  await requireManagerOf(associationId);
  return getFileStore().beginUpload(associationId);
}

/** What was typed, without the upload the browser made for it: a file is chosen again after a problem. */
function typedWithoutUpload(form: FormData, field: string) {
  const values = typedValues(form);
  delete values[field];
  return values;
}

export async function attachScopeDocumentAction(
  associationId: string,
  bidRequestId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(attachScopeDocument, actor, {
        associationId,
        bidRequestId,
        uploadId: text(form, "documentUploadId"),
        title: text(form, "documentTitle"),
      }),
    typedWithoutUpload(form, "documentUploadId"),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Scope document attached." };
}

/**
 * Records a Bid, or its next version, from the D-052 form. Each Scope Line's
 * mark and note arrive as mark:<id> and note:<id>.
 */
export async function recordBidAction(
  associationId: string,
  bidRequestId: string,
  candidateId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const values = typedWithoutUpload(form, "bidUploadId");

  const amount = text(form, "amount").trim();
  const amountCents = amount === "" ? null : parseDollars(amount);
  if (amount !== "" && amountCents === null) return { problem: "Enter the amount in dollars, such as 58,800.", values };
  const term = text(form, "termMonths").trim();
  const termMonths = term === "" ? null : /^\d+$/.test(term) ? Number(term) : NaN;
  if (Number.isNaN(termMonths)) return { problem: "The term must be a whole number of months, such as 12.", values };

  const scopeLines = [...form.keys()]
    .filter((key) => key.startsWith("mark:"))
    .map((key) => {
      const scopeLineId = key.slice("mark:".length);
      return { scopeLineId, mark: text(form, key) as ScopeLineMark, note: text(form, `note:${scopeLineId}`) };
    });

  const bid: BidForm = {
    uploadId: text(form, "bidUploadId"),
    receivedOn: text(form, "receivedOn"),
    channel: text(form, "channel") as BidChannel,
    amountCents,
    priceBasis: text(form, "priceBasis") as PriceBasis,
    termMonths,
    startOn: text(form, "startOn"),
    thirtyDayCancellation: text(form, "thirtyDayCancellation") as BidStatement,
    generalLiability: text(form, "generalLiability") as GeneralLiabilityCover,
    generalLiabilityExpiresOn: text(form, "generalLiabilityExpiresOn"),
    workersComp: text(form, "workersComp") as WorkersCompCover,
    workersCompExpiresOn: text(form, "workersCompExpiresOn"),
    scopeLines,
    priceTerms: text(form, "priceTerms"),
    beyondScope: text(form, "beyondScope"),
    otherExclusions: text(form, "otherExclusions"),
    licencesStated: text(form, "licencesStated"),
    reason: text(form, "reason"),
  };
  let version = 0;
  const refused = await attempt(async () => {
    ({ version } = await peopleServices().run(recordBid, actor, { associationId, bidRequestId, candidateId, ...bid }));
  }, values);
  if (refused) return refused;
  refresh();
  return { problem: null, saved: version > 1 ? `Version ${version} recorded. Every earlier version is kept.` : "Bid recorded." };
}

// ---------------------------------------------------------------------------
// The Manager's notes on the Bid Comparison (D-053)
// ---------------------------------------------------------------------------

/** Writes, changes or clears the note on one Candidate's Bid, or the overall note when candidateId is null. */
export async function writeComparisonNoteAction(
  associationId: string,
  bidRequestId: string,
  candidateId: string | null,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const note = text(form, "note");
  const refused = await attempt(
    () => peopleServices().run(writeComparisonNote, actor, { associationId, bidRequestId, candidateId, note }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: note.trim() ? "Note saved." : "Note cleared." };
}

// ---------------------------------------------------------------------------
// Closing, reopening and cancelling (D-044, D-046)
// ---------------------------------------------------------------------------

export async function closeBiddingAction(
  associationId: string,
  bidRequestId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  let bidListVersion: number | null = null;
  const refused = await attempt(async () => {
    ({ bidListVersion } = await peopleServices().run(closeBidding, actor, {
      associationId,
      bidRequestId,
      closedOn: text(form, "closedOn"),
      authorisingDirector: text(form, "authorisingDirector"),
    }));
  }, typedValues(form));
  if (refused) return refused;
  refresh();
  return {
    problem: null,
    saved: bidListVersion === null ? "Bidding closed." : "Bidding closed. The Bid List is ready for you to check.",
  };
}

export async function reopenBiddingAction(
  associationId: string,
  bidRequestId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () => peopleServices().run(reopenBidding, actor, { associationId, bidRequestId, reason: text(form, "reason") }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Bidding reopened." };
}

export async function cancelBidRequestAction(
  associationId: string,
  bidRequestId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () => peopleServices().run(cancelBidRequest, actor, { associationId, bidRequestId, reason: text(form, "reason") }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Bid Request cancelled." };
}

// ---------------------------------------------------------------------------
// Publishing the Bid List (D-046)
// ---------------------------------------------------------------------------

export async function publishBidListAction(
  associationId: string,
  bidRequestId: string,
  bidListVersionId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  let version = 0;
  const refused = await attempt(async () => {
    ({ version } = await peopleServices().run(publishBidList, actor, {
      associationId,
      bidRequestId,
      bidListVersionId,
      authorisingDirector: text(form, "authorisingDirector"),
    }));
  }, typedValues(form));
  if (refused) return refused;
  refresh();
  return { problem: null, saved: `Version ${version} of the Bid List is published to the Owner Area.` };
}

// ---------------------------------------------------------------------------
// The Selection (D-012, D-045, D-082, D-149)
// ---------------------------------------------------------------------------

/**
 * Records the Board's Selection. The meeting arrives as "notice:<id>" for a
 * Notice the picker offered, or "typed" with the date in meetingOn. On an Open
 * Bid Request, closeBidding ticked closes bidding in the same step.
 */
export async function recordSelectionAction(
  associationId: string,
  bidRequestId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const values = typedValues(form);
  const typedValue = text(form, "firstYearValue").trim();
  const firstYearValueCents = typedValue === "" ? null : parseDollars(typedValue);
  if (typedValue !== "" && firstYearValueCents === null) {
    return { problem: "Enter the first-year Contract value in dollars, such as 58,800.", values };
  }
  const meeting = text(form, "meeting");
  let warnings: string[] = [];
  const refused = await attempt(async () => {
    ({ warnings } = await peopleServices().run(recordSelection, actor, {
      associationId,
      bidRequestId,
      candidateId: text(form, "candidateId"),
      noticeId: meeting.startsWith("notice:") ? meeting.slice("notice:".length) : null,
      meetingOn: meeting === "typed" ? text(form, "meetingOn") : null,
      firstYearValueCents,
      closeBidding: form.get("closeBidding") === "on" ? { authorisingDirector: text(form, "authorisingDirector") } : null,
    }));
  }, values);
  if (refused) return refused;
  refresh();
  return {
    problem: null,
    saved:
      warnings.length > 0
        ? `Selection recorded, with ${warnings.length === 1 ? "the warning" : "the warnings"}: ${warnings.join(". ")}.`
        : "Selection recorded.",
  };
}

export async function undoSelectionAction(
  associationId: string,
  bidRequestId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () => peopleServices().run(undoSelection, actor, { associationId, bidRequestId, reason: text(form, "reason") }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Selection undone. Bidding is closed, and the Board's next Selection can be recorded." };
}
