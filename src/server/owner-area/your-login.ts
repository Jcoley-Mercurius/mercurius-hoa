import { createHash, randomBytes } from "node:crypto";

import { APIError } from "better-auth/api";
import { sql } from "kysely";

import { CommandRefused, defineCommand, type CommandContext } from "@/server/commands/command";
import type { Database, Tx } from "@/server/db/database";
import { siteOrigin } from "@/server/env";
import type { AcceptanceServices } from "@/server/people/accept";
import { isMercuriusAddress, isSharedMailbox, normaliseEmail, SHARED_MAILBOX_REFUSAL } from "@/server/people/addresses";
import { formatExpiry, loginForEmail, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/server/people/invitations";
import type { Refusal, Request, SignedInPerson } from "@/server/people/sign-in";
import { describeWait } from "@/server/people/throttle";
import { activeAccess } from "./access";

/**
 * A Parcel Owner changing their own login e-mail and password from the Owner
 * Area (D-062). The login is theirs alone and is not the Roster: neither change
 * touches the notice e-mail, and neither is consent (D-059).
 *
 * Both start with the current password. A new e-mail takes effect only once the
 * owner opens a link sent to it, so a typing mistake can't lock them out; the
 * old address is then told. A new password signs out every other session.
 *
 * Not in a demo: its one real owner login, Pat Alvarez's, is shared by every
 * demo and its password is held by Mercurius (D-150).
 */

export const DEMO_LOGIN_UNCHANGED =
  "This is a demonstration. Its owner login is shared by every demo, so its e-mail and password stay as they are.";

async function refuseInDemo(command: string, tx: Tx, associationId: string) {
  const { demo } = await tx.selectFrom("association").select("demo").where("id", "=", associationId).executeTakeFirstOrThrow();
  if (demo) throw new CommandRefused(command, DEMO_LOGIN_UNCHANGED);
}

/** How long a link to confirm a new login e-mail works. */
export const EMAIL_CHANGE_LIFETIME_MS = 24 * 60 * 60 * 1000;

export function hashEmailChangeToken(token: string): string {
  return createHash("sha256").update(`login-email-change\n${token}`).digest("hex");
}

/** Where the confirmation link opens: the Association's own address, like the Owner Area. */
export function emailChangeLink(subdomain: string, token: string): string {
  return `${siteOrigin(subdomain)}/confirm-email/${token}`;
}

async function requireAccess(context: CommandContext, command: string) {
  const identities = await activeAccess(context.tx, context.associationId, context.actor.id);
  if (identities.length === 0) throw new CommandRefused(command, "This login has no Owner Area access here.");
  return identities;
}

async function associationFacts(tx: Tx, associationId: string) {
  const row = await tx
    .selectFrom("association")
    .select(["legalName", "displayName", "subdomain", "timeZone", "firmName"])
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  return { ...row, name: row.displayName ?? row.legalName };
}

async function currentEmail(tx: Tx, personId: string): Promise<string> {
  const { rows } = await sql<{ email: string }>`select email from people.person(${personId}::uuid)`.execute(tx);
  return rows[0]!.email;
}

/** Why an address can't become this login's e-mail, or null. */
async function newEmailProblem(tx: Tx, personId: string, email: string): Promise<string | null> {
  const login = await loginForEmail(tx, email);
  if (login?.id === personId) return `${email} is already your login e-mail.`;
  if (login) return `${email} already belongs to another login. Each person has their own (D-059).`;
  if (isSharedMailbox(email)) return SHARED_MAILBOX_REFUSAL;
  // A Mercurius address may be a Manager only of a demo (ADR-0001); the login may be one.
  if (isMercuriusAddress(email)) {
    const { rows } = await sql<{ demo: boolean }>`select demo from public.managed_associations(${personId}::uuid)`.execute(tx);
    if (rows.some((row) => !row.demo)) {
      return "This login is a Manager of an Association, so it can't use a Mercurius e-mail address (ADR-0001).";
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Login e-mail: ask, then confirm from the link
// ---------------------------------------------------------------------------

/** Records the request and e-mails a link to the new address. The password was checked first. */
export const requestLoginEmailChange = defineCommand<{ associationId: string; newEmail: string }, { token: string }>({
  name: "owner_area.request_login_email_change",
  actors: ["person"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, actor, associationId, sendEmail } = context;
    await requireAccess(context, this.name);
    await refuseInDemo(this.name, tx, associationId);
    const email = normaliseEmail(input.newEmail);
    if (!email) throw new CommandRefused(this.name, `"${input.newEmail.trim()}" is not an e-mail address.`);
    const problem = await newEmailProblem(tx, actor.id, email);
    if (problem) throw new CommandRefused(this.name, problem);

    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(now.getTime() + EMAIL_CHANGE_LIFETIME_MS);
    const { id } = await tx
      .insertInto("loginEmailChange")
      .values({
        associationId,
        personId: actor.id,
        newEmail: email,
        tokenHash: hashEmailChangeToken(token),
        requestedAt: now,
        expiresAt,
      })
      .returning("id")
      .executeTakeFirstOrThrow();

    const association = await associationFacts(tx, associationId);
    const link = emailChangeLink(association.subdomain, token);
    await sendEmail({
      kind: "login_email_change",
      to: email,
      audience: "other",
      subject: `Confirm your new ${association.name} Owner Area login e-mail`,
      text: [
        `${actor.name},`,
        "",
        `You asked to sign in to the ${association.name} Owner Area with this address. Open this link to confirm it:`,
        link,
        "",
        `The link works once and expires on ${formatExpiry(expiresAt, association.timeZone)}. Until then you sign in with your current address.`,
        "",
        "This changes only your login. It doesn't change how the Association sends you notices.",
        "",
        "If you didn't ask for this, you can ignore this e-mail.",
      ].join("\n"),
      oneTimeLinks: [link],
    });

    // The token is returned for tests; the Owner Area never shows it.
    return { output: { token }, audit: { requestId: id, expiresAt: expiresAt.toISOString() } };
  },
});

export type EmailChangeStatus = "open" | "confirmed" | "replaced" | "expired";

export interface EmailChangeView {
  requestId: string;
  personId: string;
  name: string;
  newEmail: string;
  status: EmailChangeStatus;
}

async function emailChangeByToken(tx: Tx, associationId: string, token: string, now: Date): Promise<EmailChangeView | null> {
  const row = await tx
    .selectFrom("loginEmailChange as c")
    .select((eb) => [
      "c.id",
      "c.personId",
      "c.newEmail",
      "c.expiresAt",
      "c.confirmedAt",
      eb
        .exists(
          eb
            .selectFrom("loginEmailChange as later")
            .select("later.id")
            .whereRef("later.associationId", "=", "c.associationId")
            .whereRef("later.personId", "=", "c.personId")
            .whereRef("later.sequence", ">", "c.sequence"),
        )
        .$castTo<boolean>()
        .as("replaced"),
    ])
    .where("c.associationId", "=", associationId)
    .where("c.tokenHash", "=", hashEmailChangeToken(token))
    .executeTakeFirst();
  if (!row) return null;
  const { rows } = await sql<{ name: string }>`select name from people.person(${row.personId}::uuid)`.execute(tx);
  const status: EmailChangeStatus = row.confirmedAt
    ? "confirmed"
    : row.replaced
      ? "replaced"
      : now.getTime() >= row.expiresAt.getTime()
        ? "expired"
        : "open";
  return { requestId: row.id, personId: row.personId, name: rows[0]?.name ?? "", newEmail: row.newEmail, status };
}

/** What the confirmation page shows before anyone acts on a link. */
export function viewLoginEmailChange(database: Database, associationId: string, token: string, now: Date) {
  return database.inAssociation(associationId, (tx) => emailChangeByToken(tx, associationId, token, now));
}

/**
 * Applies the change from the link sent to the new address. The actor is the
 * login the request was made by. The old address is told.
 */
export const confirmLoginEmailChange = defineCommand<{ associationId: string; token: string }, { email: string }>({
  name: "owner_area.confirm_login_email_change",
  actors: ["person"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, actor, associationId, sendEmail } = context;
    const change = await emailChangeByToken(tx, associationId, input.token, now);
    if (!change || change.personId !== actor.id) throw new CommandRefused(this.name, "This link isn't valid.");
    switch (change.status) {
      case "confirmed":
        throw new CommandRefused(this.name, "This change is already confirmed. Sign in with your new address.");
      case "replaced":
        throw new CommandRefused(this.name, "You asked for a newer change since. Use the link in the latest e-mail.");
      case "expired":
        throw new CommandRefused(this.name, "This link has expired. Ask for the change again from Your login.");
    }
    await requireAccess(context, this.name);
    await refuseInDemo(this.name, tx, associationId);
    const problem = await newEmailProblem(tx, actor.id, change.newEmail);
    if (problem) throw new CommandRefused(this.name, problem);

    const previous = await currentEmail(tx, actor.id);
    await sql`select people.confirm_login_email_change(${change.requestId}::uuid, ${now})`.execute(tx);

    const association = await associationFacts(tx, associationId);
    await sendEmail({
      kind: "login_email_changed",
      to: previous,
      audience: "other",
      subject: `Your ${association.name} Owner Area login e-mail was changed`,
      text: [
        `${actor.name},`,
        "",
        `Your Mercurius HOA login now uses ${change.newEmail}. You'll sign in with that address from now on, here and anywhere else you use this login.`,
        "",
        `If you didn't make this change, contact ${association.firmName ?? "the management office"} straight away.`,
      ].join("\n"),
    });

    return { output: { email: change.newEmail }, audit: { requestId: change.requestId } };
  },
});

// ---------------------------------------------------------------------------
// Password
// ---------------------------------------------------------------------------

/** Logs that the owner changed their password. The change itself is Better Auth's. */
export const recordPasswordChange = defineCommand<{ associationId: string }, void>({
  name: "owner_area.change_password",
  actors: ["person"],
  associationId: (input) => input.associationId,
  async execute() {
    return { output: undefined, audit: {} };
  },
});

// ---------------------------------------------------------------------------
// From the Owner Area's forms: the current password first, slowed like sign-in
// ---------------------------------------------------------------------------

const WRONG_PASSWORD: Refusal = { kind: "refused", message: "That isn't your current password." };

async function withPasswordCheck<T>(
  services: AcceptanceServices,
  request: Request,
  check: () => Promise<boolean>,
  then: () => Promise<T>,
): Promise<T | Refusal> {
  const seconds = await services.throttle.secondsToWait("sign_in", request.source);
  if (seconds > 0) {
    return {
      kind: "slowed",
      seconds,
      message: `There have been several unsuccessful attempts from here. Try again in ${describeWait(seconds)}.`,
    };
  }
  if (!(await check())) {
    await services.throttle.record("sign_in", request.source, "failed");
    return WRONG_PASSWORD;
  }
  await services.throttle.record("sign_in", request.source, "succeeded");
  return then();
}

function isWrongPassword(error: unknown): boolean {
  return error instanceof APIError && (error.body as { code?: string } | undefined)?.code === "INVALID_PASSWORD";
}

function refusal(error: unknown): Refusal {
  if (error instanceof CommandRefused) return { kind: "refused", message: error.message };
  throw error;
}

export async function requestOwnEmailChange(
  services: AcceptanceServices,
  request: Request,
  associationId: string,
  person: SignedInPerson,
  input: { newEmail: string; password: string },
): Promise<{ kind: "requested"; email: string } | Refusal> {
  if (!normaliseEmail(input.newEmail)) return { kind: "refused", message: "Enter your new e-mail address." };
  if (!input.password) return { kind: "refused", message: "Enter your current password." };
  return withPasswordCheck(
    services,
    request,
    async () => {
      try {
        await services.auth.api.verifyPassword({ body: { password: input.password }, headers: request.headers });
        return true;
      } catch (error) {
        if (isWrongPassword(error)) return false;
        throw error;
      }
    },
    async () => {
      try {
        await services.run(
          requestLoginEmailChange,
          { kind: "person", id: person.id, name: person.name },
          { associationId, newEmail: input.newEmail },
        );
        return { kind: "requested", email: normaliseEmail(input.newEmail)! } as const;
      } catch (error) {
        return refusal(error);
      }
    },
  );
}

export async function changeOwnPassword(
  services: AcceptanceServices,
  request: Request,
  associationId: string,
  person: SignedInPerson,
  input: { currentPassword: string; newPassword: string },
): Promise<{ kind: "changed"; cookies: Headers } | Refusal> {
  if (!input.currentPassword) return { kind: "refused", message: "Enter your current password." };
  if (input.newPassword.length < MIN_PASSWORD_LENGTH) {
    return { kind: "refused", message: `Choose a new password of at least ${MIN_PASSWORD_LENGTH} characters.` };
  }
  if (input.newPassword.length > MAX_PASSWORD_LENGTH) {
    return { kind: "refused", message: `Choose a new password of at most ${MAX_PASSWORD_LENGTH} characters.` };
  }
  // Still an owner here: a suspended login, or one the Roster has ended, can't.
  const { identities, demo } = await services.database.inAssociation(associationId, async (tx) => ({
    identities: await activeAccess(tx, associationId, person.id),
    demo: (await tx.selectFrom("association").select("demo").where("id", "=", associationId).executeTakeFirstOrThrow()).demo,
  }));
  if (identities.length === 0) return { kind: "refused", message: "This login has no Owner Area access here." };
  if (demo) return { kind: "refused", message: DEMO_LOGIN_UNCHANGED };

  let cookies: Headers | null = null;
  return withPasswordCheck(
    services,
    request,
    async () => {
      try {
        const { headers } = await services.auth.api.changePassword({
          body: { currentPassword: input.currentPassword, newPassword: input.newPassword, revokeOtherSessions: true },
          headers: request.headers,
          returnHeaders: true,
        });
        cookies = headers;
        return true;
      } catch (error) {
        if (isWrongPassword(error)) return false;
        throw error;
      }
    },
    async () => {
      await services.run(recordPasswordChange, { kind: "person", id: person.id, name: person.name }, { associationId });
      return { kind: "changed", cookies: cookies! } as const;
    },
  );
}
