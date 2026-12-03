"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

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
import type { CandidateSource, CompetitiveBidsAnswer } from "@/server/db/schema.generated";
import { peopleServices } from "@/server/people/runtime";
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
