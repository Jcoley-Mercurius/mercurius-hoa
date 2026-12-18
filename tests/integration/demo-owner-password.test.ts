import { randomUUID } from "node:crypto";

import { hashPassword } from "better-auth/crypto";
import pg from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";

import { createDatabase } from "@/server/db/database";
import {
  DemoOwnerRefused,
  preflightDemoOwner,
  setDemoOwnerPassword,
  type DemoOwnerLogin,
} from "@/server/demo/owner-password";
import { databaseUrl } from "@/server/env";
import { acceptOwnerInvitation, inviteOwner, viewOwnerInvitation } from "@/server/owner-area/invitations";
import { acceptAsNewOwnerLogin, ownerAreaVisitor, signInToOwnerArea } from "@/server/owner-area/sign-in";
import { browser, keep, launchedAssociation, type Setup } from "./owner-support";
import { PASSWORD, uniqueEmail } from "./support";

// Every sign-in checks a scrypt password hash, so these take longer than most.
vi.setConfig({ testTimeout: 60_000 });

const database = createDatabase();
const direct = new pg.Pool({ connectionString: databaseUrl() });
afterAll(async () => {
  await database.close();
  await direct.end();
});

const NEW_PASSWORD = "a new demo owner passphrase";
const OWNER = "Grace Hopper";

async function personIdFor(email: string): Promise<string> {
  const { rows } = await direct.query<{ id: string }>(`select id from people."user" where email = $1`, [email]);
  return rows[0]!.id;
}

/** When the login's password last changed: compared, never the password or its hash. */
async function passwordChangedAt(personId: string): Promise<string> {
  const { rows } = await direct.query<{ at: string }>(`select max(updated_at)::text as at from people.account where user_id = $1`, [personId]);
  return rows[0]!.at;
}

async function sessionCount(personId: string): Promise<number> {
  const { rows } = await direct.query<{ n: number }>(`select count(*)::int as n from people.session where user_id = $1`, [personId]);
  return rows[0]!.n;
}

/** A Pat-like login: a fictional address, accepted as an Owner of a demo with a password, like the seed's. */
async function demoOwner() {
  const setup = await launchedAssociation(database, { demo: true });
  const { services, associationId, manager, ownerId } = setup;
  const email = uniqueEmail("pat", "example.com");
  const { token } = await services.run(inviteOwner, manager, { associationId, person: { ownerId: ownerId(OWNER) }, email });
  const view = (await viewOwnerInvitation(database, associationId, token, services.clock.now()))!;
  expect(await acceptAsNewOwnerLogin(services, browser(), associationId, { token, statement: view.statement, password: PASSWORD })).toEqual({
    kind: "accepted",
    email,
  });
  const login: DemoOwnerLogin = { email, name: OWNER };
  return { setup, email, login, personId: await personIdFor(email) };
}

/** Gives the same login Owner Area access in another Association too, as the seed does in a further demo. */
async function alsoOwnerIn(other: Setup, email: string, personId: string) {
  const { services, associationId, manager, ownerId } = other;
  const { token } = await services.run(inviteOwner, manager, { associationId, person: { ownerId: ownerId(OWNER) }, email });
  const view = (await viewOwnerInvitation(database, associationId, token, services.clock.now()))!;
  await services.run(acceptOwnerInvitation, { kind: "person", id: personId, name: OWNER }, { associationId, token, statement: view.statement });
}

async function signsIn(setup: Setup, email: string, password: string): Promise<boolean> {
  return (await signInToOwnerArea(setup.services, browser(), setup.associationId, { email, password })).kind === "signed-in";
}

/** The write refuses with these reasons, and the login's password and sessions are as they were. */
async function refusesWithoutWriting(login: DemoOwnerLogin, personId: string | null, reason: RegExp) {
  const before = personId ? { changed: await passwordChangedAt(personId), sessions: await sessionCount(personId) } : null;
  const preflight = await preflightDemoOwner(login);
  expect(preflight.kind).toBe("refused");
  expect(preflight.kind === "refused" && preflight.reasons.join(" ")).toMatch(reason);

  const write = setDemoOwnerPassword(login, NEW_PASSWORD);
  await expect(write).rejects.toBeInstanceOf(DemoOwnerRefused);
  await expect(write).rejects.toThrow(reason);
  if (personId) {
    expect(await passwordChangedAt(personId)).toBe(before!.changed);
    expect(await sessionCount(personId)).toBe(before!.sessions);
  }
}

describe("setting the demo Owner login's password (#75, D-150)", () => {
  it("preflights without writing, then sets the password and ends the login's sessions, in every demo it opens", async () => {
    const { setup, email, login, personId } = await demoOwner();
    const second = await launchedAssociation(database, { demo: true });
    await alsoOwnerIn(second, email, personId);

    const first = browser();
    const signedIn = await signInToOwnerArea(setup.services, first, setup.associationId, { email, password: PASSWORD });
    expect(signedIn.kind).toBe("signed-in");
    const session = keep(first, signedIn);
    expect((await ownerAreaVisitor(setup.services, setup.associationId, session.headers)).kind).toBe("owner");
    const changed = await passwordChangedAt(personId);

    expect(await preflightDemoOwner(login)).toEqual({
      kind: "ready",
      facts: { personId, demoAssociations: 2, sessions: 1, twoFactorEnabled: false },
    });
    expect(await passwordChangedAt(personId)).toBe(changed);
    expect(await sessionCount(personId)).toBe(1);

    expect(await setDemoOwnerPassword(login, NEW_PASSWORD)).toEqual({ sessionsEnded: 1 });
    expect(await passwordChangedAt(personId)).not.toBe(changed);
    expect((await ownerAreaVisitor(setup.services, setup.associationId, session.headers)).kind).toBe("signed-out");
    expect(await signsIn(setup, email, PASSWORD)).toBe(false);
    expect(await signsIn(setup, email, NEW_PASSWORD)).toBe(true);
    expect(await signsIn(second, email, NEW_PASSWORD)).toBe(true);

    const { rows } = await direct.query<{ n: number }>(`select count(*)::int as n from public.owner_access where person_id = $1`, [personId]);
    expect(rows[0]!.n).toBe(2);
  });

  it("refuses a password of the wrong length before connecting", async () => {
    await expect(setDemoOwnerPassword({ email: "pat.alvarez@example.com", name: "Pat Alvarez" }, "short", {
      connectionString: "postgres://nobody@127.0.0.1:1/none",
    })).rejects.toThrow(/at least 12 characters/);
  });

  describe("refuses, writing nothing, when the login is missing or ambiguous", () => {
    it("has no login for the address", async () => {
      await refusesWithoutWriting({ email: uniqueEmail("pat", "example.com"), name: OWNER }, null, /There is no login for/);
    });

    it("has a login under another name", async () => {
      const { setup, email, personId } = await demoOwner();
      await refusesWithoutWriting({ email, name: "Pat Alvarez" }, personId, /is named "Grace Hopper", not "Pat Alvarez"/);
      expect(await signsIn(setup, email, PASSWORD)).toBe(true);
    });

    it("has more than one password record", async () => {
      const { setup, email, login, personId } = await demoOwner();
      await direct.query(
        `insert into people.account (account_id, provider_id, user_id, password) values ($1, 'credential', $2, $3)`,
        [randomUUID(), personId, await hashPassword("another synthetic passphrase")],
      );
      await refusesWithoutWriting(login, personId, /doesn't have exactly one password and nothing else \(2 account record/);
      expect(await signsIn(setup, email, NEW_PASSWORD)).toBe(false);
    });

    it("is a fictional person's login, which never signs in", async () => {
      const email = uniqueEmail("pat", "example.com");
      const personId = randomUUID();
      await direct.query(`select people.create_fictional_person($1, $2, $3, now())`, [personId, OWNER, email]);
      await refusesWithoutWriting({ email, name: OWNER }, personId, /a fictional person's login, which never signs in/);
    });
  });

  describe("refuses, writing nothing, when demo-only access can't be verified", () => {
    it("opens no demo's Owner Area", async () => {
      const email = uniqueEmail("pat", "example.com");
      const personId = randomUUID();
      await direct.query(`select people.create_login($1, $2, $3, null, $4, now())`, [
        personId,
        OWNER,
        email,
        await hashPassword("a synthetic passphrase"),
      ]);
      await refusesWithoutWriting({ email, name: OWNER }, personId, /opens no demo's Owner Area/);
    });

    it("has rows in a table that doesn't say which Association they belong to", async () => {
      const { login, personId } = await demoOwner();
      const schema = `demo_owner_test_${randomUUID().slice(0, 8)}`;
      await direct.query(`create schema ${schema}`);
      try {
        await direct.query(`create table ${schema}.unplaced (person_id uuid not null references people."user" (id))`);
        await direct.query(`insert into ${schema}.unplaced values ($1)`, [personId]);
        await refusesWithoutWriting(login, personId, new RegExp(`Can't tell whether .* row\\(s\\) in ${schema}\\.unplaced are only in demos`));
      } finally {
        await direct.query(`drop schema ${schema} cascade`);
      }
    });
  });

  describe("refuses, writing nothing, when the login reaches a real Association", () => {
    it("is an Owner of a real Association too, even when that came after a clean preflight", async () => {
      const { setup, email, login, personId } = await demoOwner();
      expect((await preflightDemoOwner(login)).kind).toBe("ready");

      const real = await launchedAssociation(database);
      await alsoOwnerIn(real, email, personId);
      await refusesWithoutWriting(login, personId, /row\(s\) in public\.owner_access outside a demo: it reaches a real Association/);
      expect(await signsIn(setup, email, PASSWORD)).toBe(true);
      expect(await signsIn(real, email, PASSWORD)).toBe(true);
    });

    it("is invited to a real Association", async () => {
      const { email, login, personId } = await demoOwner();
      const real = await launchedAssociation(database);
      await real.services.run(inviteOwner, real.manager, {
        associationId: real.associationId,
        person: { ownerId: real.ownerId(OWNER) },
        email,
      });
      await refusesWithoutWriting(login, personId, /is invited to a real Association \(public\.owner_invitation\)/);
    });
  });
});
