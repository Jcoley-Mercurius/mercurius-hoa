"use server";

import { refresh } from "next/cache";

import { peopleServices } from "@/server/people/runtime";
import { makeReferralRequest, withdrawReferralRequest } from "@/server/referrals/referral-requests";
import { attempt, managerActor, typedValues, type FormState } from "../act";

/**
 * Asking Mercurius to refer Marketplace Vendors to a Bid Request, and withdrawing
 * the request (D-102, D-103, D-109). Each scope document is its own checkbox,
 * named share-<id>, so what was ticked comes back after a problem.
 */

const SHARE = "share-";

export async function makeReferralRequestAction(
  associationId: string,
  bidRequestId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const sharedDocumentIds = [...form.keys()].filter((key) => key.startsWith(SHARE)).map((key) => key.slice(SHARE.length));
  const refused = await attempt(
    () =>
      peopleServices().run(makeReferralRequest, actor, {
        associationId,
        bidRequestId,
        communityZip: String(form.get("communityZip") ?? ""),
        sharedDocumentIds,
      }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Mercurius has been asked to refer Vendors." };
}

export async function withdrawReferralRequestAction(
  associationId: string,
  bidRequestId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const actor = await managerActor(associationId);
  const refused = await attempt(
    () =>
      peopleServices().run(withdrawReferralRequest, actor, {
        associationId,
        bidRequestId,
        reason: String(form.get("reason") ?? ""),
      }),
    typedValues(form),
  );
  if (refused) return refused;
  refresh();
  return { problem: null, saved: "Referral Request withdrawn." };
}
