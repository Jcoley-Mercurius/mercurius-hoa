import { APIError } from "better-auth/api";
import { sql } from "kysely";
import QRCode from "qrcode";

import type { Database } from "@/server/db/database";
import { isSharedMailbox, normaliseEmail } from "./addresses";
import type { LoginAuth } from "@/server/logins/login-auth";
import { MIN_PASSWORD_LENGTH } from "@/server/logins/passwords";
import { describeWait, type Throttle, type ThrottledAction } from "./throttle";

/**
 * Signing in with a password and a required second factor (D-126, D-164), and
 * resetting a password. Every step that checks a secret goes through the
 * throttle first: failures slow the next attempt from the same place, and
 * nothing ever locks a login.
 *
 * The steps work for either login instance: People (the Workspace and the Owner
 * Area) and Staff (the Staff Console). Each function takes the request's headers
 * (with its cookies) and returns the Set-Cookie headers Better Auth produced. In
 * a server action the nextCookies plugin has already written those; tests carry
 * them forward themselves.
 */

/** One login instance and its throttle. */
export interface LoginServices {
  auth: LoginAuth;
  throttle: Throttle;
}

export interface PeopleServices extends LoginServices {
  database: Database;
}

export interface Request {
  headers: Headers;
  /** Where the request comes from (the client's IP address), for the throttle. */
  source: string;
}

export type Refusal =
  | { kind: "refused"; message: string }
  | { kind: "slowed"; message: string; seconds: number }
  /** A sign-in that has to start again: its second-factor challenge expired or ran out of tries. */
  | { kind: "start-again"; message: string };

type Outcome<T> = (T & { cookies: Headers }) | Refusal;

const WRONG_PASSWORD = "That e-mail address and password don't match a login.";

async function throttled<T>(
  { throttle }: LoginServices,
  action: ThrottledAction,
  source: string,
  attempt: () => Promise<{ ok: true; value: T } | { ok: false; refusal: Refusal; counts: boolean }>,
): Promise<T | Refusal> {
  const seconds = await throttle.secondsToWait(action, source);
  if (seconds > 0) {
    return {
      kind: "slowed",
      seconds,
      message: `There have been several unsuccessful attempts from here. Try again in ${describeWait(seconds)}.`,
    };
  }
  const result = await attempt();
  if (result.ok) {
    await throttle.record(action, source, "succeeded");
    return result.value;
  }
  if (result.counts) await throttle.record(action, source, "failed");
  return result.refusal;
}

function apiCode(error: unknown): string | null {
  if (error instanceof APIError) return (error.body as { code?: string } | undefined)?.code ?? null;
  return null;
}

// ---------------------------------------------------------------------------
// Sign in
// ---------------------------------------------------------------------------

export type SignInResult = Outcome<
  | { kind: "second-factor" }
  /** Signed in without a second factor yet: enrolment comes next, and is required. */
  | { kind: "enrol" }
>;

export async function signIn(
  services: PeopleServices,
  request: Request,
  input: { email: string; password: string },
): Promise<SignInResult> {
  return signInWithPassword(services, request, input, (email) => mayNotSignIn(services.database, email));
}

/**
 * Signs in to either login instance. `refused` names addresses that may never
 * sign in there, which are answered exactly as a wrong password is.
 */
export async function signInWithPassword(
  services: LoginServices,
  request: Request,
  input: { email: string; password: string },
  refused: (email: string) => Promise<boolean>,
): Promise<SignInResult> {
  const email = normaliseEmail(input.email);
  if (!email || !input.password) return { kind: "refused", message: "Enter your e-mail address and password." };

  return throttled(services, "sign_in", request.source, async () => {
    if (await refused(email)) {
      return { ok: false, refusal: { kind: "refused", message: WRONG_PASSWORD }, counts: true };
    }
    try {
      const { headers, response } = await services.auth.api.signInEmail({
        body: { email, password: input.password, rememberMe: true },
        headers: request.headers,
        returnHeaders: true,
      });
      const needsCode = (response as { twoFactorRedirect?: boolean }).twoFactorRedirect === true;
      return { ok: true, value: { kind: needsCode ? "second-factor" : "enrol", cookies: headers } as const };
    } catch (error) {
      if (error instanceof APIError && error.statusCode < 500) {
        return { ok: false, refusal: { kind: "refused", message: WRONG_PASSWORD }, counts: true };
      }
      throw error;
    }
  });
}

/**
 * A disabled login, or one at a shared Mercurius mailbox (D-292), which several
 * people read: a login made at one before that rule never signs in (#203).
 */
async function mayNotSignIn(database: Database, email: string): Promise<boolean> {
  return isSharedMailbox(email) || (await signInDisabled(database, email));
}

async function signInDisabled(database: Database, email: string): Promise<boolean> {
  const { rows } = await database.outsideAssociation((tx) =>
    sql<{ signInDisabled: boolean }>`
      select sign_in_disabled as "signInDisabled" from people.login_for_email(${email})
    `.execute(tx),
  );
  return rows[0]?.signInDisabled === true;
}

// ---------------------------------------------------------------------------
// The second factor at sign-in
// ---------------------------------------------------------------------------

/**
 * What was typed or pasted into the one code box: an authenticator code (six
 * digits, spaces allowed) or a backup code (ten letters and digits, with or
 * without its hyphen).
 */
export function readCode(raw: string): { kind: "totp" | "backup"; code: string } | null {
  const compact = raw.replace(/[\s-]/g, "");
  if (/^\d{6}$/.test(compact)) return { kind: "totp", code: compact };
  if (/^[A-Za-z0-9]{10}$/.test(compact)) return { kind: "backup", code: `${compact.slice(0, 5)}-${compact.slice(5)}` };
  return null;
}

export type SecondFactorResult = Outcome<{ kind: "signed-in" }>;

export async function verifySecondFactor(
  services: LoginServices,
  request: Request,
  input: { code: string },
): Promise<SecondFactorResult> {
  const code = readCode(input.code);
  if (!code) {
    return {
      kind: "refused",
      message: "Enter the 6-digit code from your authenticator app, or one of your backup codes.",
    };
  }
  return throttled(services, "second_factor", request.source, async () => {
    try {
      const call = { body: { code: code.code }, headers: request.headers, returnHeaders: true } as const;
      const { headers } =
        code.kind === "totp"
          ? await services.auth.api.verifyTOTP(call)
          : await services.auth.api.verifyBackupCode(call);
      return { ok: true, value: { kind: "signed-in", cookies: headers } as const };
    } catch (error) {
      const failure = apiCode(error);
      if (failure === "INVALID_TWO_FACTOR_COOKIE" || failure === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE") {
        return {
          ok: false,
          counts: failure === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE",
          refusal: { kind: "start-again", message: "Your sign-in has expired. Sign in again." },
        };
      }
      if (failure === "INVALID_CODE" || failure === "INVALID_BACKUP_CODE" || failure === "TOTP_NOT_ENABLED") {
        return {
          ok: false,
          counts: true,
          refusal: { kind: "refused", message: "That code isn't right. Check your authenticator app and try again." },
        };
      }
      throw error;
    }
  });
}

// ---------------------------------------------------------------------------
// Enrolling an authenticator (required for Managers)
// ---------------------------------------------------------------------------

export interface Enrolment {
  /** The otpauth:// address an authenticator app or password manager reads. */
  totpUri: string;
  /** The key, for typing in by hand. */
  setupKey: string;
  /** The same address as an SVG QR code. */
  qrSvg: string;
  backupCodes: string[];
}

/** Starts enrolment for the signed-in person. Their password confirms it is them. */
export async function beginEnrolment(
  services: LoginServices,
  request: Request,
  input: { password: string },
): Promise<Outcome<{ kind: "enrolling"; enrolment: Enrolment }>> {
  return throttled(services, "sign_in", request.source, async () => {
    try {
      const { headers, response } = await services.auth.api.enableTwoFactor({
        body: { password: input.password },
        headers: request.headers,
        returnHeaders: true,
      });
      const totpUri = (response as { totpURI: string }).totpURI;
      const backupCodes = (response as { backupCodes: string[] }).backupCodes;
      return {
        ok: true,
        value: { kind: "enrolling", cookies: headers, enrolment: await describeEnrolment(totpUri, backupCodes) } as const,
      };
    } catch (error) {
      if (apiCode(error) === "INVALID_PASSWORD") {
        return { ok: false, counts: true, refusal: { kind: "refused", message: "That password isn't right." } };
      }
      if (apiCode(error) === "TOTP_ALREADY_ENABLED") {
        return { ok: false, counts: false, refusal: { kind: "refused", message: "Your authenticator app is already set up." } };
      }
      throw error;
    }
  });
}

async function describeEnrolment(totpUri: string, backupCodes: string[]): Promise<Enrolment> {
  const setupKey = new URL(totpUri).searchParams.get("secret") ?? "";
  const qrSvg = await QRCode.toString(totpUri, { type: "svg", margin: 2, errorCorrectionLevel: "M" });
  return { totpUri, setupKey, qrSvg, backupCodes };
}

/** Confirms enrolment with a first code from the authenticator app. */
export async function completeEnrolment(
  services: LoginServices,
  request: Request,
  input: { code: string },
): Promise<Outcome<{ kind: "enrolled" }>> {
  const code = readCode(input.code);
  if (!code || code.kind !== "totp") {
    return { kind: "refused", message: "Enter the 6-digit code your authenticator app shows for Mercurius HOA." };
  }
  return throttled(services, "second_factor", request.source, async () => {
    try {
      const { headers } = await services.auth.api.verifyTOTP({
        body: { code: code.code },
        headers: request.headers,
        returnHeaders: true,
      });
      return { ok: true, value: { kind: "enrolled", cookies: headers } as const };
    } catch (error) {
      if (apiCode(error) === "INVALID_CODE") {
        return {
          ok: false,
          counts: true,
          refusal: { kind: "refused", message: "That code isn't right. Check the app's clock and try the newest code." },
        };
      }
      throw error;
    }
  });
}

// ---------------------------------------------------------------------------
// Who is signed in, and signing out
// ---------------------------------------------------------------------------

export interface SignedInPerson {
  id: string;
  name: string;
  email: string;
  /** False until an authenticator is enrolled; the Workspace then shows only enrolment. */
  twoFactorEnabled: boolean;
}

export async function signedInPerson(services: Pick<LoginServices, "auth">, headers: Headers): Promise<SignedInPerson | null> {
  const session = await services.auth.api.getSession({ headers });
  if (!session) return null;
  const user = session.user as typeof session.user & { twoFactorEnabled?: boolean | null; signInDisabled?: boolean };
  if (user.signInDisabled || isSharedMailbox(user.email)) return null;
  return { id: user.id, name: user.name, email: user.email, twoFactorEnabled: user.twoFactorEnabled === true };
}

export async function signOut(services: Pick<LoginServices, "auth">, headers: Headers): Promise<Headers> {
  const { headers: cookies } = await services.auth.api.signOut({ headers, returnHeaders: true });
  return cookies;
}

// ---------------------------------------------------------------------------
// Password reset
// ---------------------------------------------------------------------------

export type ResetRequestResult = { kind: "requested" } | Refusal;

/** Always answers the same way, whether or not the address has a login. */
export async function requestPasswordReset(
  services: PeopleServices,
  request: Request,
  input: { email: string },
): Promise<ResetRequestResult> {
  return requestPasswordResetLink(services, request, input, (email) => mayNotSignIn(services.database, email));
}

/**
 * Asks either login instance to e-mail a reset link. `refused` names addresses
 * that are sent nothing; the answer is the same for them, for an unknown
 * address, and for a login's own.
 */
export async function requestPasswordResetLink(
  services: LoginServices,
  request: Request,
  input: { email: string },
  refused: (email: string) => Promise<boolean>,
): Promise<ResetRequestResult> {
  const email = normaliseEmail(input.email);
  if (!email) return { kind: "refused", message: "Enter your e-mail address." };
  // Every request counts, so nobody can fill an inbox with reset e-mails.
  const seconds = await services.throttle.secondsToWait("password_reset_request", request.source);
  if (seconds > 0) {
    return { kind: "slowed", seconds, message: `Too many requests from here. Try again in ${describeWait(seconds)}.` };
  }
  await services.throttle.record("password_reset_request", request.source, "failed");
  if (!(await refused(email))) {
    await services.auth.api.requestPasswordReset({ body: { email }, headers: request.headers });
  }
  return { kind: "requested" };
}

/** Sets a new password from a reset link, on the instance that sent it. */
export async function resetPassword(
  services: LoginServices,
  request: Request,
  input: { token: string; newPassword: string },
): Promise<{ kind: "reset" } | Refusal> {
  if (input.newPassword.length < MIN_PASSWORD_LENGTH) {
    return { kind: "refused", message: `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.` };
  }
  return throttled(services, "password_reset", request.source, async () => {
    try {
      await services.auth.api.resetPassword({
        body: { token: input.token, newPassword: input.newPassword },
        headers: request.headers,
      });
      return { ok: true, value: { kind: "reset" } as const };
    } catch (error) {
      if (apiCode(error) === "INVALID_TOKEN") {
        return {
          ok: false,
          counts: true,
          refusal: { kind: "refused", message: "This reset link has expired or been used. Ask for a new one." },
        };
      }
      if (error instanceof APIError && error.statusCode < 500) {
        return { ok: false, counts: false, refusal: { kind: "refused", message: error.message } };
      }
      throw error;
    }
  });
}
