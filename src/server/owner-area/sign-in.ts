import { randomUUID } from "node:crypto";

import { CommandRefused } from "@/server/commands/command";
import { withCookies, type AcceptanceServices } from "@/server/people/accept";
import {
  signedInPerson,
  signIn,
  signOut,
  verifySecondFactor,
  type PeopleServices,
  type Refusal,
  type Request,
  type SignedInPerson,
} from "@/server/people/sign-in";
import { ownerAreaAccessOrSuspension, type OwnerAreaIdentity } from "./access";
import { acceptOwnerInvitation, viewOwnerInvitation } from "./invitations";

/**
 * Signing in to an Association's Owner Area on its own address (D-065, D-119),
 * with the People login (D-126). Two-factor is optional for Parcel Owners: a
 * login that has an authenticator is asked for its code, and one without signs
 * straight in. Access is checked on every request (D-060), not at sign-in only.
 *
 * `services.auth` is the People instance configured for site cookies.
 */

export type OwnerAreaVisitor =
  | { kind: "signed-out" }
  /**
   * Signed in, but without access here: the Roster gives it none (a tenant, a
   * non-owner, a former owner), or a Manager has suspended it (D-060).
   */
  | { kind: "no-access"; person: SignedInPerson; suspended: boolean }
  | { kind: "owner"; person: SignedInPerson; identities: OwnerAreaIdentity[] };

/** Who is visiting the Owner Area on this request, and whether they have access now. */
export async function ownerAreaVisitor(
  services: PeopleServices,
  associationId: string,
  headers: Headers,
): Promise<OwnerAreaVisitor> {
  const person = await signedInPerson(services, headers);
  if (!person) return { kind: "signed-out" };
  const { identities, suspended } = await ownerAreaAccessOrSuspension(services.database, associationId, person.id);
  return identities.length > 0 ? { kind: "owner", person, identities } : { kind: "no-access", person, suspended };
}

export type OwnerSignInResult =
  | { kind: "signed-in"; cookies: Headers }
  | { kind: "second-factor"; cookies: Headers }
  /** The password was right, but the login has no access here; it has been signed out again. */
  | { kind: "no-access"; suspended: boolean }
  | Refusal;

interface SessionOptions {
  /**
   * Keep the session even without access: for a login on its way to accept an
   * invitation, which is what gives it access.
   */
  keepWithoutAccess?: boolean;
}

export async function signInToOwnerArea(
  services: PeopleServices,
  request: Request,
  associationId: string,
  input: { email: string; password: string },
  options: SessionOptions = {},
): Promise<OwnerSignInResult> {
  const outcome = await signIn(services, request, input);
  if (outcome.kind === "second-factor") return outcome;
  // Signed in without a second factor: optional for owners, so nothing to enrol.
  if (outcome.kind !== "enrol") return outcome;
  return afterSession(services, request, associationId, outcome.cookies, options);
}

export async function verifyOwnerAreaSecondFactor(
  services: PeopleServices,
  request: Request,
  associationId: string,
  input: { code: string },
  options: SessionOptions = {},
): Promise<Exclude<OwnerSignInResult, { kind: "second-factor" }>> {
  const outcome = await verifySecondFactor(services, request, input);
  if (outcome.kind !== "signed-in") return outcome;
  return afterSession(services, request, associationId, outcome.cookies, options);
}

async function afterSession(
  services: PeopleServices,
  request: Request,
  associationId: string,
  cookies: Headers,
  { keepWithoutAccess = false }: SessionOptions,
): Promise<{ kind: "signed-in"; cookies: Headers } | { kind: "no-access"; suspended: boolean }> {
  const signedIn = withCookies(request, cookies);
  const visitor = await ownerAreaVisitor(services, associationId, signedIn.headers);
  if (visitor.kind === "owner") return { kind: "signed-in", cookies };
  // A suspended login is never kept signed in, not even to accept an invitation.
  const suspended = visitor.kind === "no-access" && visitor.suspended;
  if (keepWithoutAccess && !suspended) return { kind: "signed-in", cookies };
  await signOut(services, signedIn.headers);
  return { kind: "no-access", suspended };
}

// ---------------------------------------------------------------------------
// Accepting an invitation from its link
// ---------------------------------------------------------------------------

const INVALID_LINK: Refusal = { kind: "refused", message: "This invitation link isn't valid." };

async function invitationFor(services: AcceptanceServices, request: Request, associationId: string, token: string) {
  const seconds = await services.throttle.secondsToWait("invitation", request.source);
  if (seconds > 0) {
    return {
      refusal: {
        kind: "slowed",
        seconds,
        message: "There have been several unsuccessful attempts from here. Try again shortly.",
      } satisfies Refusal,
    };
  }
  const view = await viewOwnerInvitation(services.database, associationId, token, services.clock.now());
  if (!view) {
    await services.throttle.record("invitation", request.source, "failed");
    return { refusal: INVALID_LINK };
  }
  return { view };
}

async function accepting(
  services: AcceptanceServices,
  request: Request,
  status: string,
  work: () => Promise<unknown>,
): Promise<Refusal | null> {
  try {
    await work();
  } catch (error) {
    if (error instanceof CommandRefused) {
      if (status !== "open") await services.throttle.record("invitation", request.source, "failed");
      return { kind: "refused", message: error.message };
    }
    throw error;
  }
  await services.throttle.record("invitation", request.source, "succeeded");
  return null;
}

/** A new login: the statement ticked and a password chosen. They then sign in. */
export async function acceptAsNewOwnerLogin(
  services: AcceptanceServices,
  request: Request,
  associationId: string,
  input: { token: string; statement: string | null; password: string },
): Promise<{ kind: "accepted"; email: string } | Refusal> {
  const found = await invitationFor(services, request, associationId, input.token);
  if (found.refusal) return found.refusal;
  const { view } = found;
  const refused = await accepting(services, request, view.status, () =>
    services.run(
      acceptOwnerInvitation,
      { kind: "person", id: randomUUID(), name: view.name },
      {
        associationId,
        token: input.token,
        statement: input.statement,
        newLogin: { kind: "password", password: input.password },
      },
    ),
  );
  return refused ?? { kind: "accepted", email: view.email };
}

/** A login the address already has, signed in here: the statement ticked. */
export async function acceptAsExistingOwnerLogin(
  services: AcceptanceServices,
  request: Request,
  associationId: string,
  person: SignedInPerson,
  input: { token: string; statement: string | null },
): Promise<{ kind: "accepted" } | Refusal> {
  const found = await invitationFor(services, request, associationId, input.token);
  if (found.refusal) return found.refusal;
  const refused = await accepting(services, request, found.view.status, () =>
    services.run(
      acceptOwnerInvitation,
      { kind: "person", id: person.id, name: person.name },
      { associationId, token: input.token, statement: input.statement },
    ),
  );
  return refused ?? { kind: "accepted" };
}
