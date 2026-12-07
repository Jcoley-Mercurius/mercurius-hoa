import { randomUUID } from "node:crypto";

import { hashPassword } from "better-auth/crypto";
import { sql } from "kysely";
import pg from "pg";

import type { Database } from "@/server/db/database";
import { databaseUrl } from "@/server/env";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/server/logins/passwords";
import { isFictionalAddress, isMercuriusAddress, normaliseEmail } from "@/server/people/addresses";

/**
 * Making staff logins. No app role may: a real one is made by the operator's
 * script, connected as the database owner, and enrols an authenticator at its
 * first sign-in (D-126). A fictional staff actor (D-152) is made by the demo seed.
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
  if (login.password.length < MIN_PASSWORD_LENGTH) return `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (login.password.length > MAX_PASSWORD_LENGTH) return `Choose a password of at most ${MAX_PASSWORD_LENGTH} characters.`;
  return null;
}

/** Makes a staff login as the database owner. Returns its id. */
export async function addStaffLogin(
  login: NewStaffLogin,
  { connectionString = databaseUrl(), now = new Date() }: { connectionString?: string; now?: Date } = {},
): Promise<string> {
  const problem = staffLoginProblem(login);
  if (problem) throw new Error(problem);
  const id = randomUUID();
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query("select staff.create_login($1, $2, $3, $4, $5)", [
      id,
      login.name.trim(),
      normaliseEmail(login.email),
      await hashPassword(login.password),
      now,
    ]);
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
