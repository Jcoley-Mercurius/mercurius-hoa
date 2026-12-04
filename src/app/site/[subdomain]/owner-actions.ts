"use server";

import { refresh } from "next/cache";
import { notFound, redirect } from "next/navigation";

import { safeNext } from "@/lib/routing/next-path";
import { CommandRefused, type Actor } from "@/server/commands/command";
import { getDatabase } from "@/server/db/database";
import { acknowledgeBanner, revokeOwnEmailConsent } from "@/server/owner-area/commands";
import {
  acceptAsExistingOwnerLogin,
  acceptAsNewOwnerLogin,
  ownerAreaVisitor,
  signInToOwnerArea,
  verifyOwnerAreaSecondFactor,
} from "@/server/owner-area/sign-in";
import {
  changeOwnPassword,
  confirmLoginEmailChange,
  requestOwnEmailChange,
  viewLoginEmailChange,
} from "@/server/owner-area/your-login";
import { currentRequest, ownerAreaServices } from "@/server/people/runtime";
import { signOut } from "@/server/people/sign-in";
import { loadPublicSite, type PublicSite } from "@/server/site/public-site";
import { noAccessMessage, suspendedMessage } from "./owner-copy";

/** What an Owner Area form shows after its action. */
export interface OwnerFormState {
  problem: string | null;
  /** What was typed, to put back after a problem. Never a password. */
  values?: Record<string, string>;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

/** The live site an action is for; anything else is a 404, as its pages are. */
async function liveSite(subdomain: string): Promise<PublicSite> {
  const site = await loadPublicSite(getDatabase(), subdomain);
  if (!site) notFound();
  return site;
}

function withNext(path: string, next: string | null): string {
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}

/** A login on its way to accept an invitation stays signed in: accepting is what gives it access. */
function goingToAccept(next: string | null): boolean {
  return next?.startsWith("/invitation/") ?? false;
}

export async function ownerSignInAction(subdomain: string, _previous: OwnerFormState, form: FormData): Promise<OwnerFormState> {
  const site = await liveSite(subdomain);
  const email = text(form, "email");
  const next = safeNext(text(form, "next"));
  const outcome = await signInToOwnerArea(
    ownerAreaServices(),
    await currentRequest(),
    site.associationId,
    { email, password: text(form, "password") },
    { keepWithoutAccess: goingToAccept(next) },
  );
  switch (outcome.kind) {
    case "second-factor":
      redirect(withNext("/sign-in/code", next));
    case "signed-in":
      redirect(next ?? "/owner-area");
    case "no-access":
      return { problem: outcome.suspended ? suspendedMessage(site) : noAccessMessage(site), values: { email } };
    default:
      return { problem: outcome.message, values: { email } };
  }
}

export async function ownerSecondFactorAction(
  subdomain: string,
  _previous: OwnerFormState,
  form: FormData,
): Promise<OwnerFormState> {
  const site = await liveSite(subdomain);
  const next = safeNext(text(form, "next"));
  const outcome = await verifyOwnerAreaSecondFactor(
    ownerAreaServices(),
    await currentRequest(),
    site.associationId,
    { code: text(form, "code") },
    { keepWithoutAccess: goingToAccept(next) },
  );
  switch (outcome.kind) {
    case "signed-in":
      redirect(next ?? "/owner-area");
    case "no-access":
      redirect(outcome.suspended ? "/sign-in?refused=suspended" : "/sign-in?refused=1");
    case "start-again":
      redirect(withNext("/sign-in", next));
    default:
      return { problem: outcome.message };
  }
}

/** The ticked statement, as shown: the checkbox's value. Null when not ticked. */
function tickedStatement(form: FormData): string | null {
  const value = form.get("statement");
  return typeof value === "string" ? value : null;
}

export async function acceptAsNewOwnerAction(
  subdomain: string,
  token: string,
  _previous: OwnerFormState,
  form: FormData,
): Promise<OwnerFormState> {
  const site = await liveSite(subdomain);
  const outcome = await acceptAsNewOwnerLogin(ownerAreaServices(), await currentRequest(), site.associationId, {
    token,
    statement: tickedStatement(form),
    password: text(form, "password"),
  });
  if (outcome.kind === "accepted") redirect("/sign-in?accepted=1");
  return { problem: outcome.message };
}

export async function acceptAsExistingOwnerAction(
  subdomain: string,
  token: string,
  _previous: OwnerFormState,
  form: FormData,
): Promise<OwnerFormState> {
  const site = await liveSite(subdomain);
  const services = ownerAreaServices();
  const request = await currentRequest();
  const visitor = await ownerAreaVisitor(services, site.associationId, request.headers);
  if (visitor.kind === "signed-out") redirect(withNext("/sign-in", `/invitation/${token}`));
  const outcome = await acceptAsExistingOwnerLogin(services, request, site.associationId, visitor.person, {
    token,
    statement: tickedStatement(form),
  });
  if (outcome.kind === "accepted") redirect("/owner-area");
  return { problem: outcome.message };
}

export async function ownerSignOutAction(): Promise<void> {
  const request = await currentRequest();
  await signOut(ownerAreaServices(), request.headers);
  redirect("/");
}

/** The signed-in owner of this site, as a command actor; anyone else is sent to sign in. */
async function ownerActor(site: PublicSite): Promise<Actor> {
  const visitor = await ownerAreaVisitor(ownerAreaServices(), site.associationId, (await currentRequest()).headers);
  if (visitor.kind !== "owner") redirect("/sign-in");
  return { kind: "person", id: visitor.person.id, name: visitor.person.name };
}

async function attempt(work: () => Promise<unknown>): Promise<OwnerFormState | null> {
  try {
    await work();
    return null;
  } catch (error) {
    if (error instanceof CommandRefused) return { problem: error.message };
    throw error;
  }
}

export async function acknowledgeBannerAction(subdomain: string): Promise<OwnerFormState> {
  const site = await liveSite(subdomain);
  const actor = await ownerActor(site);
  const refused = await attempt(() =>
    ownerAreaServices().run(acknowledgeBanner, actor, { associationId: site.associationId }),
  );
  if (refused) return refused;
  refresh();
  return { problem: null };
}

export async function revokeOwnConsentAction(subdomain: string, ownerId: string): Promise<OwnerFormState> {
  const site = await liveSite(subdomain);
  const actor = await ownerActor(site);
  const refused = await attempt(() =>
    ownerAreaServices().run(revokeOwnEmailConsent, actor, { associationId: site.associationId, ownerId }),
  );
  if (refused) return refused;
  redirect("/owner-area/your-details?consent=revoked");
}

// ---------------------------------------------------------------------------
// Your login: the owner's own e-mail and password (D-062)
// ---------------------------------------------------------------------------

/** The signed-in owner of this site; anyone else is sent to sign in. */
async function signedInOwner(site: PublicSite) {
  const request = await currentRequest();
  const visitor = await ownerAreaVisitor(ownerAreaServices(), site.associationId, request.headers);
  if (visitor.kind !== "owner") redirect("/sign-in?next=%2Fowner-area%2Fyour-login");
  return { request, person: visitor.person };
}

export async function changeOwnPasswordAction(subdomain: string, _previous: OwnerFormState, form: FormData): Promise<OwnerFormState> {
  const site = await liveSite(subdomain);
  const { request, person } = await signedInOwner(site);
  const outcome = await changeOwnPassword(ownerAreaServices(), request, site.associationId, person, {
    currentPassword: text(form, "currentPassword"),
    newPassword: text(form, "newPassword"),
  });
  if (outcome.kind === "changed") redirect("/owner-area/your-login?changed=password");
  return { problem: outcome.message };
}

export async function requestEmailChangeAction(
  subdomain: string,
  _previous: OwnerFormState,
  form: FormData,
): Promise<OwnerFormState> {
  const site = await liveSite(subdomain);
  const { request, person } = await signedInOwner(site);
  const newEmail = text(form, "newEmail");
  const outcome = await requestOwnEmailChange(ownerAreaServices(), request, site.associationId, person, {
    newEmail,
    password: text(form, "password"),
  });
  if (outcome.kind === "requested") redirect("/owner-area/your-login?changed=email-requested");
  return { problem: outcome.message, values: { newEmail } };
}

/** From the link sent to the new address. The link is the credential; the owner need not be signed in. */
export async function confirmEmailChangeAction(subdomain: string, token: string): Promise<OwnerFormState> {
  const site = await liveSite(subdomain);
  const services = ownerAreaServices();
  const request = await currentRequest();
  const seconds = await services.throttle.secondsToWait("invitation", request.source);
  if (seconds > 0) return { problem: "There have been several unsuccessful attempts from here. Try again shortly." };
  const view = await viewLoginEmailChange(services.database, site.associationId, token, services.clock.now());
  if (!view) {
    await services.throttle.record("invitation", request.source, "failed");
    return { problem: "This link isn't valid." };
  }
  const refused = await attempt(() =>
    services.run(
      confirmLoginEmailChange,
      { kind: "person", id: view.personId, name: view.name },
      { associationId: site.associationId, token },
    ),
  );
  if (refused) return refused;
  redirect("/owner-area/your-login?changed=email");
}
