import { randomUUID } from "node:crypto";

import { sql } from "kysely";

import { CommandRefused } from "@/server/commands/command";
import { staffOrigin } from "@/server/env";
import { keptCopy, type PendingEmail } from "@/server/mail/outbox";
import { isMercuriusAddress, isSharedMailbox, normaliseEmail, SHARED_MAILBOX_REFUSAL } from "@/server/people/addresses";
import { invitationExpiry } from "@/server/people/invitation-status";
import { formatExpiry, hashInvitationToken, newInvitationToken } from "@/server/people/invitations";
import type { Refusal, Request } from "@/server/people/sign-in";
import { MERCURIUS_TIME_ZONE } from "@/server/referrals/terms";
import { deliverFromConsole } from "./associations";
import { isPostgresError } from "./database";
import { prepareStaffLogin, staffLoginProblem } from "./logins";
import type { SignedInStaff, StaffServices } from "./services";

/**
 * Inviting a colleague to the Staff Console (D-247). Any staff member may invite
 * someone at a Mercurius address. The invitee gets a one-time link to the Staff
 * Console's own address, valid for 7 days, sets a password there, and sets up an
 * authenticator app at their first sign-in, as every staff member does (D-126).
 * A new link replaces the old one; a withdrawn invitation opens nothing.
 *
 * An address whose login was removed can be invited again: accepting gives back
 * the same login, so their name stays on what they did (D-111).
 *
 * Tokens are kept only as hashes, and each e-mail's copy without its link
 * (D-128). Each step writes one log entry, never Mercurius activity.
 */

export type StaffInvitationStatus = "open" | "accepted" | "withdrawn" | "replaced" | "expired";

function staffInvitationStatus(
  invitation: { expiresAt: Date; accepted: boolean; withdrawn: boolean; replaced: boolean },
  now: Date,
): StaffInvitationStatus {
  if (invitation.accepted) return "accepted";
  if (invitation.withdrawn) return "withdrawn";
  if (invitation.replaced) return "replaced";
  if (now.getTime() >= invitation.expiresAt.getTime()) return "expired";
  return "open";
}

export function staffInvitationLink(token: string): string {
  return `${staffOrigin()}/invitation/${token}`;
}

/** The staff invitation e-mail, whether a first link or a new one. */
export function staffInvitationEmail({
  name,
  email,
  invitedBy,
  token,
  expiresAt,
}: {
  name: string;
  email: string;
  invitedBy: string;
  token: string;
  expiresAt: Date;
}) {
  const link = staffInvitationLink(token);
  return {
    to: email,
    subject: "You're invited to the Mercurius HOA Staff Console",
    text: [
      `Hello ${name},`,
      "",
      `${invitedBy} has invited you to the Mercurius HOA Staff Console.`,
      "",
      "Open this link to set your password:",
      link,
      "",
      "Then sign in and set up an authenticator app, which the Staff Console asks for at every sign-in.",
      "",
      `The link works once and expires on ${formatExpiry(expiresAt, MERCURIUS_TIME_ZONE)}. If it expires, ask for a new one.`,
      "",
      "If you weren't expecting this, you can ignore this e-mail.",
    ].join("\n"),
    oneTimeLinks: [link],
  };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export interface PendingStaffInvitation {
  id: string;
  name: string;
  email: string;
  invitedAt: Date;
  expiresAt: Date;
  invitedByName: string;
  /** Open, or expired and waiting for a new link. */
  status: "open" | "expired";
  /** Whether the address belongs to a removed staff member, whom accepting gives their login back. */
  restores: boolean;
}

/** Invitations not yet accepted or withdrawn, newest first: the newest to each address only. */
export async function listPendingStaffInvitations(
  services: Pick<StaffServices, "database" | "clock">,
): Promise<PendingStaffInvitation[]> {
  const now = services.clock.now();
  const rows = await services.database.transaction((tx) =>
    tx
      .selectFrom("staffConsole.staffInvitation")
      .select([
        "id",
        "name",
        "email",
        "invitedAt",
        "expiresAt",
        "invitedByName",
        "accepted",
        "withdrawn",
        "replaced",
        "restores",
      ])
      .where("accepted", "=", false)
      .where("withdrawn", "=", false)
      .where("replaced", "=", false)
      .orderBy("invitedAt", "desc")
      .orderBy("email")
      .execute(),
  );
  return rows.map((row) => {
    const expiresAt = new Date(row.expiresAt!);
    return {
      id: row.id!,
      name: row.name!,
      email: row.email!,
      invitedAt: new Date(row.invitedAt!),
      expiresAt,
      invitedByName: row.invitedByName!,
      status: now.getTime() >= expiresAt.getTime() ? "expired" : "open",
      restores: row.restores!,
    };
  });
}

// ---------------------------------------------------------------------------
// Invite, send a new link, withdraw
// ---------------------------------------------------------------------------

export interface NewStaffInvitation {
  name: string;
  email: string;
}

/** What is wrong with an invitation's details, field by field; empty when nothing is. */
export function checkNewStaffInvitation(input: NewStaffInvitation): Partial<Record<keyof NewStaffInvitation, string>> {
  const problems: Partial<Record<keyof NewStaffInvitation, string>> = {};
  if (!input.name.trim()) problems.name = "Enter your colleague's name.";
  const email = normaliseEmail(input.email);
  if (!input.email.trim()) problems.email = "Enter your colleague's Mercurius e-mail address.";
  else if (!email) problems.email = `"${input.email.trim()}" is not an e-mail address.`;
  else if (!isMercuriusAddress(email)) problems.email = "A staff member needs a Mercurius e-mail address (D-126).";
  else if (isSharedMailbox(email)) problems.email = SHARED_MAILBOX_REFUSAL;
  return problems;
}

const INVITE = "staff.invite";
const RESEND = "staff.resend_invitation";
const WITHDRAW = "staff.withdraw_invitation";

const CHANGED = "Someone has just changed this invitation. Reload the page and try again.";

function addressRefusal(command: string, email: string, error: unknown): CommandRefused | null {
  if (isPostgresError(error, "23505")) return new CommandRefused(command, `${email} already has a staff login.`);
  if (isPostgresError(error, "23514")) {
    return new CommandRefused(command, `${email} belongs to a fictional staff actor, who can't be invited.`);
  }
  return null;
}

/** Writes an invitation or a new link and its e-mail's copy in one transaction, then sends the e-mail. */
async function issue(
  services: Pick<StaffServices, "database" | "clock" | "mailer">,
  staff: SignedInStaff,
  name: string,
  email: string,
  write: (written: { tokenHash: string; expiresAt: Date; subject: string; keptBody: string }) => Promise<{
    invitationId: string;
    messageId: string;
  }>,
): Promise<{ invitationId: string }> {
  const now = services.clock.now();
  const { token, tokenHash } = newInvitationToken();
  const expiresAt = invitationExpiry(now);
  const message = staffInvitationEmail({ name, email, invitedBy: staff.name, token, expiresAt });
  const { invitationId, messageId } = await write({
    tokenHash,
    expiresAt,
    subject: message.subject,
    keptBody: keptCopy(message),
  });
  const pending: PendingEmail = {
    messageId,
    associationId: null,
    email: { to: [message.to], subject: message.subject, text: message.text },
  };
  await deliverFromConsole(services, pending);
  return { invitationId };
}

/**
 * Invites a colleague at a Mercurius address that has no staff login, or whose
 * login was removed. Inviting an address again replaces its earlier link.
 */
export async function inviteStaffMember(
  services: Pick<StaffServices, "database" | "clock" | "mailer">,
  staff: SignedInStaff,
  input: NewStaffInvitation,
): Promise<{ invitationId: string; email: string }> {
  const problems = Object.values(checkNewStaffInvitation(input));
  if (problems.length > 0) throw new CommandRefused(INVITE, problems.join(" "));
  const name = input.name.trim();
  const email = normaliseEmail(input.email)!;
  const now = services.clock.now();
  try {
    const { invitationId } = await issue(services, staff, name, email, (written) =>
      services.database.transaction(async (tx) => {
        const { rows } = await sql<{ invitationId: string; messageId: string }>`
          select invitation_id as "invitationId", message_id as "messageId"
          from staff_console.invite_staff_member(
            ${staff.id}::uuid, ${now}, ${name}, ${email}, ${written.tokenHash}, ${written.expiresAt},
            ${written.subject}, ${written.keptBody}
          )
        `.execute(tx);
        return rows[0]!;
      }),
    );
    return { invitationId, email };
  } catch (error) {
    throw addressRefusal(INVITE, email, error) ?? error;
  }
}

/** Sends a new link for a pending invitation; the old link stops working. */
export async function resendStaffInvitation(
  services: Pick<StaffServices, "database" | "clock" | "mailer">,
  staff: SignedInStaff,
  invitationId: string,
): Promise<{ invitationId: string; email: string }> {
  const previous = (await listPendingStaffInvitations(services)).find((i) => i.id === invitationId);
  if (!previous) throw new CommandRefused(RESEND, CHANGED);
  // An invitation made to a shared mailbox before D-292 is never sent again (#203).
  if (isSharedMailbox(previous.email)) throw new CommandRefused(RESEND, SHARED_MAILBOX_REFUSAL);
  const now = services.clock.now();
  try {
    const written = await issue(services, staff, previous.name, previous.email, (written) =>
      services.database.transaction(async (tx) => {
        const { rows } = await sql<{ invitationId: string; messageId: string }>`
          select invitation_id as "invitationId", message_id as "messageId"
          from staff_console.resend_staff_invitation(
            ${staff.id}::uuid, ${now}, ${invitationId}::uuid, ${written.tokenHash}, ${written.expiresAt},
            ${written.subject}, ${written.keptBody}
          )
        `.execute(tx);
        return rows[0]!;
      }),
    );
    return { invitationId: written.invitationId, email: previous.email };
  } catch (error) {
    if (isPostgresError(error, "P0002")) throw new CommandRefused(RESEND, CHANGED);
    if (isPostgresError(error, "23514")) throw new CommandRefused(RESEND, CHANGED);
    throw addressRefusal(RESEND, previous.email, error) ?? error;
  }
}

/** Withdraws a pending invitation, so its link opens nothing. */
export async function withdrawStaffInvitation(
  services: Pick<StaffServices, "database" | "clock">,
  staff: SignedInStaff,
  invitationId: string,
): Promise<{ email: string }> {
  const pending = (await listPendingStaffInvitations(services)).find((i) => i.id === invitationId);
  if (!pending) throw new CommandRefused(WITHDRAW, CHANGED);
  try {
    await services.database.transaction((tx) =>
      sql`
        select staff_console.withdraw_staff_invitation(${staff.id}::uuid, ${services.clock.now()}, ${invitationId}::uuid)
      `.execute(tx),
    );
  } catch (error) {
    if (isPostgresError(error, "P0002") || isPostgresError(error, "23514")) throw new CommandRefused(WITHDRAW, CHANGED);
    throw error;
  }
  return { email: pending.email };
}

// ---------------------------------------------------------------------------
// Accept (the invitee, on the Staff Console's own address)
// ---------------------------------------------------------------------------

/** What an invitation's link opens, before anyone acts on it. */
export interface StaffInvitationView {
  name: string;
  email: string;
  status: StaffInvitationStatus;
  /** Whether accepting gives back a removed staff member's login. */
  restores: boolean;
}

export async function viewStaffInvitation(
  services: Pick<StaffServices, "database" | "clock">,
  token: string,
): Promise<StaffInvitationView | null> {
  const { rows } = await services.database.transaction((tx) =>
    sql<{
      name: string;
      email: string;
      expiresAt: Date;
      accepted: boolean;
      withdrawn: boolean;
      replaced: boolean;
      restores: boolean;
    }>`
      select name, email, expires_at as "expiresAt", accepted, withdrawn, replaced, restores
      from staff_console.staff_invitation_for_token(${hashInvitationToken(token)})
    `.execute(tx),
  );
  const row = rows[0];
  if (!row) return null;
  return {
    name: row.name,
    email: row.email,
    status: staffInvitationStatus({ ...row, expiresAt: new Date(row.expiresAt) }, services.clock.now()),
    restores: row.restores,
  };
}

const INVALID_LINK: Refusal = { kind: "refused", message: "This invitation link isn't valid." };

/** Why an invitation in this state can't be accepted. */
export const NOT_OPEN: Record<Exclude<StaffInvitationStatus, "open">, string> = {
  accepted: "This invitation has already been accepted. Sign in instead.",
  withdrawn: "This invitation was withdrawn. Ask a staff member if you still need one.",
  replaced: "A newer invitation has been sent to this address. Use the link in the latest e-mail.",
  expired: "This invitation has expired. Ask the staff member who invited you to send a new link.",
};

/**
 * Accepts an invitation by setting a password. Makes the staff login, or gives a
 * removed one back with no authenticator; either way the staff member sets up an
 * authenticator at their first sign-in. Links that match nothing, and refusals of
 * links that aren't open, slow down as invalid sign-ins do.
 */
export async function acceptStaffInvitation(
  services: StaffServices,
  request: Request,
  input: { token: string; password: string },
): Promise<{ kind: "accepted"; email: string } | Refusal> {
  const seconds = await services.throttle.secondsToWait("invitation", request.source);
  if (seconds > 0) {
    return {
      kind: "slowed",
      seconds,
      message: "There have been several unsuccessful attempts from here. Try again shortly.",
    };
  }
  const view = await viewStaffInvitation(services, input.token);
  if (!view) {
    await services.throttle.record("invitation", request.source, "failed");
    return INVALID_LINK;
  }
  if (view.status !== "open") {
    await services.throttle.record("invitation", request.source, "failed");
    return { kind: "refused", message: NOT_OPEN[view.status] };
  }
  const problem = staffLoginProblem({ name: view.name, email: view.email, password: input.password });
  if (problem) return { kind: "refused", message: problem };

  const { passwordHash } = await prepareStaffLogin({ name: view.name, email: view.email, password: input.password });
  try {
    await services.database.transaction((tx) =>
      sql`
        select staff_console.accept_staff_invitation(
          ${services.clock.now()}, ${hashInvitationToken(input.token)}, ${randomUUID()}::uuid, ${passwordHash}
        )
      `.execute(tx),
    );
  } catch (error) {
    if (isPostgresError(error, "23505")) {
      return { kind: "refused", message: `${view.email} already has a staff login. Sign in instead.` };
    }
    if (isPostgresError(error, "P0002") || isPostgresError(error, "23514")) {
      return { kind: "refused", message: "This invitation has just changed. Open the link in your latest invitation e-mail." };
    }
    throw error;
  }
  await services.throttle.record("invitation", request.source, "succeeded");
  return { kind: "accepted", email: view.email };
}
