import "server-only";

import { notFound, redirect } from "next/navigation";
import { cache } from "react";

import { managedAssociations, type ManagedAssociation } from "@/server/people/invitations";
import { currentRequest, peopleServices } from "@/server/people/runtime";
import { signedInPerson, type SignedInPerson } from "@/server/people/sign-in";

/** Who is signed in to the Workspace on this request, if anyone. Read once per request. */
export const currentPerson = cache(async (): Promise<SignedInPerson | null> => {
  const request = await currentRequest();
  return signedInPerson(peopleServices(), request.headers);
});

/**
 * A signed-in Manager who has enrolled their authenticator. Anyone else is sent
 * to sign in, or to enrol: the Workspace shows nothing else until they do (D-126).
 */
export async function requireSignedIn(): Promise<SignedInPerson> {
  const person = await currentPerson();
  if (!person) redirect("/sign-in");
  if (!person.twoFactorEnabled) redirect("/two-factor/set-up");
  return person;
}

/** The person and the Associations they manage, by name. */
export const currentManager = cache(async () => {
  const person = await requireSignedIn();
  const associations = await managedAssociations(peopleServices().database, person.id);
  return { person, associations };
});

/** The Association a Workspace screen covers; a 404 for anyone who doesn't manage it. */
export async function requireManagerOf(
  associationId: string,
): Promise<{ person: SignedInPerson; association: ManagedAssociation; associations: ManagedAssociation[] }> {
  const { person, associations } = await currentManager();
  const association = associations.find((a) => a.id === associationId);
  if (!association) notFound();
  return { person, association, associations };
}
