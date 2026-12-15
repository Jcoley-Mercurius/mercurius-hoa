import { randomUUID } from "node:crypto";

import { hashPassword } from "better-auth/crypto";
import { sql } from "kysely";
import pg from "pg";

import type { Database } from "@/server/db/database";
import { databaseUrl } from "@/server/env";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/server/logins/passwords";
import { isFictionalAddress, isMercuriusAddress, isSharedMailbox, normaliseEmail, SHARED_MAILBOX_REFUSAL } from "@/server/people/addresses";

/**
 * Making staff logins. The operator's script makes the first one, connected as
 * the database owner (D-126); every later one is made by accepting a colleague's
 * invitation from the Staff Console (D-247). Both check and hash its details
 * here and write it through staff.create_login, and either way it enrols an
 * authenticator at its first sign-in. A fictional staff actor (D-152) is made by
 * the demo seed.
 */

export interface NewStaffLogin {
  name: string;
  email: string;
  password: string;
}

/** Why these details can't make a staff login, or null when they can. */
export function staffLoginProblem(login: NewStaffLogin): string | null {
  if (!login.name.trim()) return "Enter the staff member's name.";
  const email = normaliseEmail(login.email);
  if (!email) return `"${login.email.trim()}" is not an e-mail address.`;
  if (!isMercuriusAddress(email)) return "A staff login needs a Mercurius e-mail address (D-126).";
  if (isSharedMailbox(email)) return SHARED_MAILBOX_REFUSAL;
  if (login.password.length < MIN_PASSWORD_LENGTH) return `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (login.password.length > MAX_PASSWORD_LENGTH) return `Choose a password of at most ${MAX_PASSWORD_LENGTH} characters.`;
  return null;
}

/** A staff login's details as staff.create_login takes them, checked, with the password hashed. */
export interface PreparedStaffLogin {
  name: string;
  email: string;
  passwordHash: string;
}

/** Checks a staff login's details and hashes its password with Better Auth's own hasher. */
export async function prepareStaffLogin(login: NewStaffLogin): Promise<PreparedStaffLogin> {
  const problem = staffLoginProblem(login);
  if (problem) throw new Error(problem);
  return {
    name: login.name.trim(),
    email: normaliseEmail(login.email)!,
    passwordHash: await hashPassword(login.password),
  };
}

/** Why the operator's script refuses: someone can already sign in to the Staff Console (D-247). */
export const NOT_FIRST_STAFF_LOGIN =
  "A staff member can already sign in, so invite this one from the Staff Console's Staff page (D-247).";

/**
 * Whether a staff login `u` can sign in: not disabled (a fictional actor,
 * D-152, never can) and not removed (D-247). The bootstrap policy is "no usable
 * staff login", not "no staff login ever". The launch wizard (#75) runs this exact
 * text through Supabase's read-only query endpoint, whose role may not call
 * staff.is_removed, so the removal test is spelt out as the staff_invitation view
 * spells it. A login at a shared mailbox (D-292) counts: it must be disabled, not
 * worked around, before a bootstrap.
 */
export const USABLE_STAFF_LOGIN = `not u.sign_in_disabled and coalesce((select c.change from staff.membership_change c where c.staff_id = u.id order by c.sequence desc limit 1), '') <> 'removed'`;

/** The count of usable staff logins, over `staff."user" u`. */
export const USABLE_STAFF_LOGINS_SQL = `select count(*)::int as n from staff."user" u where ${USABLE_STAFF_LOGIN}`;

/**
 * Makes a staff login as the database owner. Returns its id. The operator's
 * script passes onlyFirst, as D-247 allows it only the first staff member: it
 * then refuses once USABLE_STAFF_LOGINS_SQL counts any. Tests make staff logins
 * freely.
 */
export async function addStaffLogin(
  login: NewStaffLogin,
  {
    connectionString = databaseUrl(),
    now = new Date(),
    onlyFirst = false,
  }: { connectionString?: string; now?: Date; onlyFirst?: boolean } = {},
): Promise<string> {
  const { name, email, passwordHash } = await prepareStaffLogin(login);
  const id = randomUUID();
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query("begin");
    // Two runs at once can't both see no staff member.
    if (onlyFirst) await client.query('lock table staff."user" in share row exclusive mode');
    if (onlyFirst) {
      const { rows } = await client.query<{ n: number }>(USABLE_STAFF_LOGINS_SQL);
      if (rows[0]!.n > 0) throw new Error(NOT_FIRST_STAFF_LOGIN);
    }
    await client.query("select staff.create_login($1, $2, $3, $4, $5)", [id, name, email, passwordHash, now]);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
  return id;
}

/** Records a fictional staff actor who can never sign in, such as Morgan Reyes (D-152). */
export async function addFictionalStaffMember(
  database: Database,
  actor: { id: string; name: string; email: string },
  now: Date,
): Promise<void> {
  if (!isFictionalAddress(actor.email)) throw new Error("A fictional person's address is at example.com (D-151).");
  await database.outsideAssociation((tx) =>
    sql`select staff.create_fictional_member(${actor.id}::uuid, ${actor.name}, ${actor.email}, ${now})`.execute(tx),
  );
}
