import "server-only";

import { notFound, redirect } from "next/navigation";
import { cache } from "react";

import { wordsFor, type Words } from "@/lib/words";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { getGoverningChapter } from "@/server/associations/queries";
import { currentReplacement } from "@/server/demo/reset";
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

/**
 * The Association a Workspace screen covers; a 404 for anyone who doesn't
 * manage it. A demo that was reset sends its Managers on to the fresh copy (D-157).
 */
export async function requireManagerOf(
  associationId: string,
): Promise<{ person: SignedInPerson; association: ManagedAssociation; associations: ManagedAssociation[] }> {
  const { person, associations } = await currentManager();
  const association = associations.find((a) => a.id === associationId);
  if (!association) {
    const replacement = await currentReplacement(peopleServices().database, associationId);
    if (replacement && associations.some((a) => a.id === replacement)) redirect(`/associations/${replacement}`);
    notFound();
  }
  return { person, association, associations };
}

/**
 * The words a Workspace screen uses for Parcel, Parcel Owner and Members'
 * Meeting, from the governing chapter of the Association it covers (D-257).
 * Read once per request.
 */
/** The Association's governing chapter (D-258), read once per request. */
export const chapterOf = cache(async (associationId: string): Promise<GoverningChapter> => {
  const chapter = await getGoverningChapter(peopleServices().database, associationId);
  if (!chapter) notFound();
  return chapter;
});

export const wordsOf = cache(async (associationId: string): Promise<Words> => wordsFor(await chapterOf(associationId)));
