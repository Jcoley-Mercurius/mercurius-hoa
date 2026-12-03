import "server-only";

import { redirect } from "next/navigation";
import { cache } from "react";

import { ownerAreaVisitor, type OwnerAreaVisitor } from "@/server/owner-area/sign-in";
import { currentRequest, ownerAreaServices } from "@/server/people/runtime";
import type { PublicSite } from "@/server/site/public-site";

/**
 * Who is visiting this Association's Owner Area, read once per request. Access
 * is worked out from the Roster on every request (D-060), so a login that lost
 * its last Parcel is refused on its very next page.
 */
export const currentVisitor = cache(async (associationId: string): Promise<OwnerAreaVisitor> => {
  const request = await currentRequest();
  return ownerAreaVisitor(ownerAreaServices(), associationId, request.headers);
});

/** The visitor to an Owner Area page: anyone not signed in here is sent to sign in. */
export async function requireVisitor(site: PublicSite, path: string): Promise<Exclude<OwnerAreaVisitor, { kind: "signed-out" }>> {
  const visitor = await currentVisitor(site.associationId);
  if (visitor.kind === "signed-out") redirect(`/sign-in?next=${encodeURIComponent(path)}`);
  return visitor;
}
