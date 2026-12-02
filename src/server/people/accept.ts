import { randomUUID } from "node:crypto";

import type { Clock } from "@/server/clock/clock";
import { CommandRefused, type RunCommand } from "@/server/commands/command";
import { acceptManagerInvitation, viewInvitation } from "./invitations";
import {
  beginEnrolment,
  signIn,
  type Enrolment,
  type PeopleServices,
  type Refusal,
  type Request,
  type SignedInPerson,
} from "./sign-in";

/**
 * Accepting a Manager invitation from its link (D-068): a new person sets up
 * their login and goes straight on to enrol an authenticator; a person who
 * already has a login, signed in, gains the role.
 */

export interface AcceptanceServices extends PeopleServices {
  run: RunCommand;
  clock: Clock;
}

const INVALID_LINK: Refusal = { kind: "refused", message: "This invitation link isn't valid." };

async function invitationFor(services: AcceptanceServices, request: Request, token: string) {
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
  const view = await viewInvitation(services.database, token, services.clock.now());
  if (!view) {
    await services.throttle.record("invitation", request.source, "failed");
    return { refusal: INVALID_LINK };
  }
  return { view };
}

export async function acceptAsNewLogin(
  services: AcceptanceServices,
  request: Request,
  input: { token: string; name: string; camLicenceNumber: string; password: string },
): Promise<{ kind: "enrolling"; enrolment: Enrolment; cookies: Headers } | Refusal> {
  const found = await invitationFor(services, request, input.token);
  if (found.refusal) return found.refusal;
  const { view } = found;

  try {
    await services.run(
      acceptManagerInvitation,
      { kind: "person", id: randomUUID(), name: input.name.trim() || view.email },
      {
        associationId: view.associationId,
        token: input.token,
        newLogin: { name: input.name, camLicenceNumber: input.camLicenceNumber, password: input.password },
      },
    );
  } catch (error) {
    if (error instanceof CommandRefused) {
      if (view.status !== "open") await services.throttle.record("invitation", request.source, "failed");
      return { kind: "refused", message: error.message };
    }
    throw error;
  }
  await services.throttle.record("invitation", request.source, "succeeded");

  // Sign straight in, then begin the required enrolment with the password just set.
  const signedIn = await signIn(services, request, { email: view.email, password: input.password });
  if (signedIn.kind !== "enrol") {
    return signedIn.kind === "second-factor"
      ? { kind: "refused", message: "Your login is ready. Sign in to continue." }
      : signedIn;
  }
  const withSession = withCookies(request, signedIn.cookies);
  const enrolling = await beginEnrolment(services, withSession, { password: input.password });
  if (enrolling.kind !== "enrolling") return enrolling;
  return { ...enrolling, cookies: mergeSetCookies(signedIn.cookies, enrolling.cookies) };
}

export async function acceptAsExistingLogin(
  services: AcceptanceServices,
  request: Request,
  person: SignedInPerson,
  input: { token: string },
): Promise<{ kind: "accepted"; associationId: string } | Refusal> {
  const found = await invitationFor(services, request, input.token);
  if (found.refusal) return found.refusal;
  const { view } = found;
  try {
    await services.run(
      acceptManagerInvitation,
      { kind: "person", id: person.id, name: person.name },
      { associationId: view.associationId, token: input.token },
    );
  } catch (error) {
    if (error instanceof CommandRefused) {
      if (view.status !== "open") await services.throttle.record("invitation", request.source, "failed");
      return { kind: "refused", message: error.message };
    }
    throw error;
  }
  await services.throttle.record("invitation", request.source, "succeeded");
  return { kind: "accepted", associationId: view.associationId };
}

/** The request's headers with the cookies a Set-Cookie response would leave the browser holding. */
export function withCookies(request: Request, setCookies: Headers): Request {
  const jar = new Map<string, string>();
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name) jar.set(name, value.join("="));
  }
  for (const line of setCookies.getSetCookie()) {
    const [pair = "", ...attributes] = line.split(";");
    const [name = "", ...value] = pair.trim().split("=");
    const expired = attributes.some((a) => /^\s*max-age=0\s*$/i.test(a));
    if (expired) jar.delete(name);
    else jar.set(name, value.join("="));
  }
  const headers = new Headers(request.headers);
  headers.set(
    "cookie",
    [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
  );
  return { ...request, headers };
}

function mergeSetCookies(...all: Headers[]): Headers {
  const merged = new Headers();
  for (const headers of all) for (const line of headers.getSetCookie()) merged.append("set-cookie", line);
  return merged;
}
