import { createHash, randomBytes } from "node:crypto";

import { hashPassword } from "better-auth/crypto";
import { sql } from "kysely";

import { wordsFor, type Words } from "@/lib/words";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { CommandRefused, defineCommand, type CommandContext } from "@/server/commands/command";
import type { Database, Tx } from "@/server/db/database";
import type { EmailToSend } from "@/server/mail/outbox";
import { workspaceOrigin } from "@/server/env";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/server/logins/passwords";
import { isFictionalAddress, isMercuriusAddress, isSharedMailbox, normaliseEmail, SHARED_MAILBOX_REFUSAL } from "./addresses";
import { invitationExpiry, managerInvitationStatus, type ManagerInvitationStatus } from "./invitation-status";

/**
 * Manager invitations and roles (D-067, D-068, D-150).
 *
 * An invitation is a link e-mailed to one address for one Association. It lasts
 * 7 days; resending issues a fresh link and the old one stops working. Accepting
 * creates the person's one login, or, for an address that already has a login,
 * adds the Manager role to it.
 */

export { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/server/logins/passwords";

export function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function invitationLink(token: string): string {
  return `${workspaceOrigin()}/invitation/${token}`;
}

// ---------------------------------------------------------------------------
// Invite and resend (Mercurius Staff or a Manager)
// ---------------------------------------------------------------------------

export const inviteManager = defineCommand<{ associationId: string; email: string }, { invitationId: string }>({
  name: "manager.invite",
  actors: ["staff", "manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const email = normaliseEmail(input.email);
    if (!email) throw new CommandRefused(this.name, `"${input.email.trim()}" is not an e-mail address.`);
    const { invitationId, expiresAt } = await issueInvitation(this.name, context, email);
    return { output: { invitationId }, audit: { email, invitationId, expiresAt: expiresAt.toISOString() } };
  },
});

export const resendManagerInvitation = defineCommand<
  { associationId: string; invitationId: string },
  { invitationId: string }
>({
  name: "manager.resend_invitation",
  actors: ["staff", "manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const previous = await context.tx
      .selectFrom("managerInvitation")
      .select("email")
      .where("id", "=", input.invitationId)
      .where("associationId", "=", context.associationId)
      .executeTakeFirst();
    if (!previous) throw new CommandRefused(this.name, "There is no such invitation.");
    const { invitationId, expiresAt } = await issueInvitation(this.name, context, previous.email);
    return {
      output: { invitationId },
      audit: {
        email: previous.email,
        invitationId,
        replaces: input.invitationId,
        expiresAt: expiresAt.toISOString(),
      },
    };
  },
});

async function issueInvitation(command: string, { tx, now, associationId, sendEmail }: CommandContext, email: string) {
  const association = await associationFacts(tx, associationId);
  if (!association) throw new CommandRefused(command, "There is no such Association.");
  refuseMercuriusAddressOnLiveAssociation(command, email, association.demo);

  const login = await loginForEmail(tx, email);
  if (login && (await holdsRole(tx, associationId, login.id))) {
    throw new CommandRefused(command, `${email} is already a Manager of ${association.name}.`);
  }
  if (login?.signInDisabled) {
    throw new CommandRefused(command, `${email} belongs to a fictional demo person, who can't sign in.`);
  }

  const { token, tokenHash } = newInvitationToken();
  const expiresAt = invitationExpiry(now);
  const { id: invitationId } = await tx
    .insertInto("managerInvitation")
    .values({ associationId, email, tokenHash, invitedAt: now, expiresAt })
    .returning("id")
    .executeTakeFirstOrThrow();

  await sendEmail(
    managerInvitationEmail({
      email,
      associationName: association.name,
      timeZone: association.timeZone,
      hasLogin: login !== null,
      token,
      expiresAt,
    }),
  );
  return { invitationId, expiresAt };
}

/** A fresh invitation link's token, and the hash that is all the database keeps. */
export function newInvitationToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashInvitationToken(token) };
}

/**
 * The Manager invitation e-mail, whoever sends it: a Manager or Mercurius Staff
 * from the Workspace, or Mercurius Staff from the Staff Console.
 */
export function managerInvitationEmail({
  email,
  associationName,
  timeZone,
  hasLogin,
  token,
  expiresAt,
}: {
  email: string;
  associationName: string;
  timeZone: string;
  /** Whether the address already has a login, which accepting adds the role to. */
  hasLogin: boolean;
  token: string;
  expiresAt: Date;
}): EmailToSend {
  const link = invitationLink(token);
  return {
    kind: "manager_invitation",
    to: email,
    audience: "manager",
    subject: `You're invited to manage ${associationName} on Mercurius HOA`,
    text: [
      `You have been invited to be a Manager of ${associationName} on Mercurius HOA.`,
      "",
      hasLogin
        ? "You already have a Mercurius HOA login. Open this link and sign in to accept:"
        : "Open this link to accept. You'll set a password and an authenticator app:",
      link,
      "",
      `The link works once and expires on ${formatExpiry(expiresAt, timeZone)}. If it expires, ask for a new one.`,
      "",
      "If you weren't expecting this, you can ignore this e-mail.",
    ].join("\n"),
    oneTimeLinks: [link],
  };
}

/** "November 23, 2026 at 10:00 AM EST", in the Association's time zone (D-069). */
export function formatExpiry(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  }).format(date);
}

// ---------------------------------------------------------------------------
// Accept (the invited person, acting for themselves)
// ---------------------------------------------------------------------------

export interface NewLogin {
  name: string;
  camLicenceNumber: string;
  password: string;
}

export interface AcceptManagerInvitationInput {
  associationId: string;
  token: string;
  /** For an address with no login yet. Omitted when an existing login accepts. */
  newLogin?: NewLogin;
}

/**
 * The actor is the person accepting. For a new login, the caller chooses its id
 * and the command creates it; for an existing login, the actor is that login.
 */
export const acceptManagerInvitation = defineCommand<AcceptManagerInvitationInput, { personId: string }>({
  name: "manager.accept_invitation",
  actors: ["person"],
  associationId: (input) => input.associationId,
  async execute({ tx, actor, now, associationId }, input) {
    const invitation = await invitationByToken(tx, associationId, input.token, now);
    if (!invitation) throw new CommandRefused(this.name, "This invitation link isn't valid.");
    refuseUnlessOpen(this.name, invitation.status);

    const association = await associationFacts(tx, associationId);
    if (!association) throw new CommandRefused(this.name, "There is no such Association.");
    refuseMercuriusAddressOnLiveAssociation(this.name, invitation.email, association.demo);

    const login = await loginForEmail(tx, invitation.email);
    let newLogin = false;
    if (login) {
      if (input.newLogin) {
        throw new CommandRefused(this.name, `${invitation.email} already has a login. Sign in to accept.`);
      }
      if (login.id !== actor.id) {
        throw new CommandRefused(this.name, `This invitation is for ${invitation.email}. Sign in with that login to accept it.`);
      }
      if (await holdsRole(tx, associationId, login.id)) {
        throw new CommandRefused(this.name, `You are already a Manager of ${association.name}.`);
      }
    } else {
      if (!input.newLogin) throw new CommandRefused(this.name, `${invitation.email} has no login yet.`);
      const { name, camLicenceNumber, password } = checkNewLogin(this.name, input.newLogin);
      await sql`
        select people.create_login(
          ${actor.id}::uuid, ${name}, ${invitation.email}, ${camLicenceNumber},
          ${await hashPassword(password)}, ${now}
        )
      `.execute(tx);
      newLogin = true;
    }

    await tx
      .insertInto("managerRole")
      .values({ associationId, personId: actor.id, grantedAt: now, invitationId: invitation.id })
      .execute();

    return {
      output: { personId: actor.id },
      audit: {
        email: invitation.email,
        invitationId: invitation.id,
        newLogin,
        ...(input.newLogin && newLogin
          ? { name: input.newLogin.name.trim(), camLicenceNumber: input.newLogin.camLicenceNumber.trim() }
          : {}),
      },
    };
  },
});

function checkNewLogin(command: string, login: NewLogin): NewLogin {
  const name = login.name.trim();
  const camLicenceNumber = login.camLicenceNumber.trim();
  const problems = [
    !name && "your name",
    !camLicenceNumber && "your CAM licence number",
  ].filter(Boolean);
  if (problems.length > 0) throw new CommandRefused(command, `Enter ${problems.join(" and ")}.`);
  if (login.password.length < MIN_PASSWORD_LENGTH) {
    throw new CommandRefused(command, `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  if (login.password.length > MAX_PASSWORD_LENGTH) {
    throw new CommandRefused(command, `Choose a password of at most ${MAX_PASSWORD_LENGTH} characters.`);
  }
  return { name, camLicenceNumber, password: login.password };
}

function refuseUnlessOpen(command: string, status: ManagerInvitationStatus) {
  switch (status) {
    case "open":
      return;
    case "withdrawn":
      throw new CommandRefused(
        command,
        "This invitation was withdrawn when the Association changed its Management Firm. Ask a Manager of the Association for a new one.",
      );
    case "accepted":
      throw new CommandRefused(command, "This invitation has already been accepted. Sign in instead.");
    case "replaced":
      throw new CommandRefused(command, "A newer invitation has been sent to this address. Use the link in the latest e-mail.");
    case "expired":
      throw new CommandRefused(command, "This invitation has expired. Ask the person who invited you to send a new one.");
  }
}

export function refuseMercuriusAddressOnLiveAssociation(command: string, email: string, demo: boolean) {
  refuseSharedMailbox(command, email);
  if (!demo && isMercuriusAddress(email)) {
    throw new CommandRefused(
      command,
      "A Mercurius e-mail address can be a Manager only of a demo Association (ADR-0001).",
    );
  }
}

/** A shared Mercurius mailbox is never a login, on a demo or not (D-292). */
export function refuseSharedMailbox(command: string, email: string) {
  if (isSharedMailbox(email)) throw new CommandRefused(command, SHARED_MAILBOX_REFUSAL);
}

// ---------------------------------------------------------------------------
// A fictional demo Manager (Mercurius Staff, demo only)
// ---------------------------------------------------------------------------

/**
 * Records a fictional Manager on a demo, such as Dana Whitfield (D-150): a
 * person with the Manager role, an example.com address and no way to sign in.
 * The same person may be added to several demos.
 */
export const addFictionalManager = defineCommand<
  { associationId: string; personId: string; name: string; email: string },
  void
>({
  name: "demo.add_fictional_manager",
  actors: ["staff"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, associationId }, input) {
    const association = await associationFacts(tx, associationId);
    if (!association) throw new CommandRefused(this.name, "There is no such Association.");
    if (!association.demo) throw new CommandRefused(this.name, "Only a demo Association has fictional Managers.");
    const email = normaliseEmail(input.email);
    if (!email || !isFictionalAddress(email)) {
      throw new CommandRefused(this.name, "A fictional person's address is at example.com (D-151).");
    }
    const name = input.name.trim();
    if (!name) throw new CommandRefused(this.name, "The name is required.");

    const existing = await loginForEmail(tx, email);
    if (existing && (existing.id !== input.personId || !existing.signInDisabled)) {
      throw new CommandRefused(this.name, `${email} already belongs to someone else.`);
    }
    if (!existing) {
      await sql`select people.create_fictional_person(${input.personId}::uuid, ${name}, ${email}, ${now})`.execute(tx);
    }
    if (await holdsRole(tx, associationId, input.personId)) {
      throw new CommandRefused(this.name, `${name} is already a Manager of ${association.name}.`);
    }
    await tx.insertInto("managerRole").values({ associationId, personId: input.personId, grantedAt: now }).execute();
    return { output: undefined, audit: { personId: input.personId, name, email } };
  },
});

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export interface Login {
  id: string;
  name: string;
  email: string;
  signInDisabled: boolean;
}

/** The login an address belongs to, if any. Never its secrets. */
export async function loginForEmail(tx: Tx, email: string): Promise<Login | null> {
  const { rows } = await sql<Login>`
    select id, name, email, sign_in_disabled as "signInDisabled" from people.login_for_email(${email})
  `.execute(tx);
  return rows[0] ?? null;
}

/** Whether a person is a Manager of the Association now: a removed Manager isn't (D-067). */
async function holdsRole(tx: Tx, associationId: string, personId: string): Promise<boolean> {
  const row = await tx
    .selectFrom("currentManagerRole")
    .select("id")
    .where("associationId", "=", associationId)
    .where("personId", "=", personId)
    .executeTakeFirst();
  return row !== undefined;
}

async function associationFacts(tx: Tx, associationId: string) {
  const row = await tx
    .selectFrom("association")
    .select(["legalName", "displayName", "demo", "timeZone", "governingChapter"])
    .where("id", "=", associationId)
    .executeTakeFirst();
  return row
    ? {
        name: row.displayName ?? row.legalName,
        demo: row.demo,
        timeZone: row.timeZone,
        words: wordsFor(row.governingChapter as GoverningChapter),
      }
    : null;
}

interface InvitationFacts {
  id: string;
  email: string;
  expiresAt: Date;
  status: ManagerInvitationStatus;
}

/** An Association's invitations with whether each was accepted or replaced. */
function invitationsWithFacts(tx: Tx, associationId: string) {
  return tx
    .selectFrom("managerInvitation as i")
    .select((eb) => [
      "i.id",
      "i.email",
      "i.invitedAt",
      "i.expiresAt",
      eb
        .exists(eb.selectFrom("managerRole as r").select("r.id").whereRef("r.invitationId", "=", "i.id"))
        .$castTo<boolean>()
        .as("accepted"),
      eb
        .exists(
          eb
            .selectFrom("managerInvitation as later")
            .select("later.id")
            .whereRef("later.associationId", "=", "i.associationId")
            .whereRef("later.email", "=", "i.email")
            .whereRef("later.sequence", ">", "i.sequence"),
        )
        .$castTo<boolean>()
        .as("replaced"),
      sql<boolean>`public.manager_invitation_withdrawn(i.id)`.as("withdrawn"),
    ])
    .where("i.associationId", "=", associationId);
}

async function invitationByToken(tx: Tx, associationId: string, token: string, now: Date) {
  const row = await invitationsWithFacts(tx, associationId)
    .where("i.tokenHash", "=", hashInvitationToken(token))
    .executeTakeFirst();
  if (!row) return null;
  const facts: InvitationFacts = {
    id: row.id,
    email: row.email,
    expiresAt: row.expiresAt,
    status: managerInvitationStatus(row, now),
  };
  return facts;
}

/** What the invitation page shows before anyone acts on a link. */
export interface InvitationView {
  associationId: string;
  associationName: string;
  /** The Association's words for Parcel and Parcel Owner (D-257). */
  words: Words;
  demo: boolean;
  email: string;
  status: ManagerInvitationStatus;
  /** The login the address already has, if any: accepting then adds the role to it. */
  existingLoginId: string | null;
}

export async function viewInvitation(database: Database, token: string, now: Date): Promise<InvitationView | null> {
  const associationId = await database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string | null }>`
      select public.association_id_for_invitation(${hashInvitationToken(token)}) as id
    `.execute(tx);
    return rows[0]?.id ?? null;
  });
  if (!associationId) return null;

  return database.inAssociation(associationId, async (tx) => {
    const invitation = await invitationByToken(tx, associationId, token, now);
    const association = await associationFacts(tx, associationId);
    if (!invitation || !association) return null;
    const login = await loginForEmail(tx, invitation.email);
    return {
      associationId,
      associationName: association.name,
      words: association.words,
      demo: association.demo,
      email: invitation.email,
      status: invitation.status,
      existingLoginId: login?.id ?? null,
    };
  });
}

/** An Association's invitations, newest first, with their status now. */
export async function listManagerInvitations(database: Database, associationId: string, now: Date) {
  return database.inAssociation(associationId, async (tx) => {
    const rows = await invitationsWithFacts(tx, associationId)
      .orderBy("i.invitedAt", "desc")
      .orderBy("i.sequence", "desc")
      .execute();
    return rows.map((row) => ({
      id: row.id,
      email: row.email,
      invitedAt: row.invitedAt,
      expiresAt: row.expiresAt,
      status: managerInvitationStatus(row, now),
    }));
  });
}

export interface ManagedAssociation {
  id: string;
  name: string;
  demo: boolean;
}

/** The Associations a person is a Manager of, by name: the picker and the switcher (D-068). */
export async function managedAssociations(database: Database, personId: string): Promise<ManagedAssociation[]> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string; legalName: string; displayName: string | null; demo: boolean }>`
      select id, legal_name as "legalName", display_name as "displayName", demo
      from public.managed_associations(${personId}::uuid)
    `.execute(tx);
    return rows.map((row) => ({ id: row.id, name: row.displayName ?? row.legalName, demo: row.demo }));
  });
}
