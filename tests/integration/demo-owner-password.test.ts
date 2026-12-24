import { randomUUID } from "node:crypto";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";

import { hashPassword } from "better-auth/crypto";
import pg from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";

import { takeSiteOffline } from "@/server/associations/commands";
import { createDatabase } from "@/server/db/database";
import {
  DemoOwnerOutcomeUnknown,
  DemoOwnerRefused,
  preflightDemoOwner,
  setDemoOwnerPassword,
  type DemoOwnerLogin,
} from "@/server/demo/owner-password";
import { databaseUrl } from "@/server/env";
import { acceptOwnerInvitation, inviteOwner, viewOwnerInvitation } from "@/server/owner-area/invitations";
import { suspendOwnerLogin } from "@/server/owner-area/logins";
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

/** The local and CI database, which has no TLS. The script itself connects only through supabaseConnection. */
const LOCAL = { connection: { connectionString: databaseUrl() } };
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
  const preflight = await preflightDemoOwner(login, LOCAL);
  expect(preflight.kind).toBe("refused");
  expect(preflight.kind === "refused" && preflight.reasons.join(" ")).toMatch(reason);

  const write = setDemoOwnerPassword(login, NEW_PASSWORD, LOCAL);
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

    expect(await preflightDemoOwner(login, LOCAL)).toEqual({
      kind: "ready",
      facts: { personId, demoAssociations: 2, sessions: 1 },
    });
    expect(await passwordChangedAt(personId)).toBe(changed);
    expect(await sessionCount(personId)).toBe(1);

    expect(await setDemoOwnerPassword(login, NEW_PASSWORD, LOCAL)).toEqual({ sessionsEnded: 1 });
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
      connection: { connectionString: "postgres://nobody@127.0.0.1:1/none" },
    })).rejects.toThrow(/at least 12 characters/);
  });

  describe("when the connection fails during the change", () => {
    /** What happens to the change's commit: saved with the answer lost, lost on the way, refused by the server, or saved and answered before the server goes quiet. */
    type Failure = "answer lost" | "never arrived" | "refused" | "lost before the commit" | "quiet after the answer";

    /** Runs the change through a proxy that fails the connection; counts the commits and connections it saw. */
    async function throughFailing(failure: Failure, login: DemoOwnerLogin) {
      const { hostname, port } = new URL(databaseUrl());
      const seen = { commits: 0, connections: 0 };
      const sockets: Socket[] = [];
      const proxy = createServer({ allowHalfOpen: failure === "quiet after the answer" }, (client) => {
        sockets.push(client);
        seen.connections += 1;
        const server = connect(Number(port), hostname);
        for (const socket of [client, server]) socket.on("error", () => undefined);
        client.on("close", () => server.destroy());
        let answerLost = false;
        client.on("data", (sent) => {
          if (failure === "lost before the commit" && sent.includes("update people.account")) return void client.destroy();
          if (!sent.includes("commit")) return void server.write(sent);
          seen.commits += 1;
          if (failure === "quiet after the answer") {
            client.removeAllListeners("data").resume();
            server.write(sent);
          } else if (failure === "answer lost") {
            answerLost = true;
            server.write(sent);
          } else if (failure === "never arrived") client.destroy();
          else {
            // The real server never sees this commit; the rollback after it goes through.
            const fields = Buffer.from("SERROR\0VERROR\0C40001\0Mcould not serialize access\0\0");
            const length = Buffer.alloc(4);
            length.writeInt32BE(fields.length + 4);
            client.write(Buffer.concat([Buffer.from("E"), length, fields, Buffer.from("Z\0\0\0\x05I", "latin1")]));
          }
        });
        // The answer arrives here only once the server has committed.
        server.on("data", (answer) => void (answerLost ? client.destroy() : client.write(answer)));
      });
      await new Promise<void>((ready) => proxy.listen(0, "127.0.0.1", ready));
      try {
        const url = new URL(databaseUrl());
        url.hostname = "127.0.0.1";
        url.port = String((proxy.address() as AddressInfo).port);
        let result: { sessionsEnded: number } | null = null;
        const error = await setDemoOwnerPassword(login, NEW_PASSWORD, { connection: { connectionString: url.href } }).then(
          (done) => {
            result = done;
            return null;
          },
          (thrown: unknown) => thrown,
        );
        return { error, result, seen };
      } finally {
        for (const socket of sockets) socket.destroy();
        proxy.close();
      }
    }

    it("says the outcome is unknown when the change was saved but the answer was lost, and doesn't try again", async () => {
      const { setup, email, login } = await demoOwner();
      const { error, seen } = await throughFailing("answer lost", login);
      expect(error).toBeInstanceOf(DemoOwnerOutcomeUnknown);
      expect(seen).toEqual({ commits: 1, connections: 1 });
      expect(await signsIn(setup, email, NEW_PASSWORD)).toBe(true);
    });

    it("says the outcome is unknown when the commit never arrived, since it can't tell", async () => {
      const { setup, email, login } = await demoOwner();
      const { error, seen } = await throughFailing("never arrived", login);
      expect(error).toBeInstanceOf(DemoOwnerOutcomeUnknown);
      expect(seen).toEqual({ commits: 1, connections: 1 });
      expect(await signsIn(setup, email, PASSWORD)).toBe(true);
    });

    it("reports the change as saved when the server goes quiet after saying so, instead of waiting for it", async () => {
      const { setup, email, login } = await demoOwner();
      const { error, result } = await throughFailing("quiet after the answer", login);
      expect(error).toBeNull();
      expect(result).toEqual({ sessionsEnded: 0 });
      expect(await signsIn(setup, email, NEW_PASSWORD)).toBe(true);
    }, 20_000);

    it.each(["refused", "lost before the commit"] as const)("reports an ordinary failure, with nothing written, when the change was %s", async (failure) => {
      const { setup, email, login } = await demoOwner();
      const { error, seen } = await throughFailing(failure, login);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(DemoOwnerOutcomeUnknown);
      expect(seen.connections).toBe(1);
      expect(await signsIn(setup, email, PASSWORD)).toBe(true);
    });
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

  it("refuses, writing nothing, when two-factor sign-in is on: a password alone wouldn't sign in (D-150)", async () => {
    const { login, personId } = await demoOwner();
    await direct.query(`update people."user" set two_factor_enabled = true where id = $1`, [personId]);
    await refusesWithoutWriting(login, personId, /has two-factor sign-in on/);
  });

  describe("counts only the demos whose Owner Area the login opens now", () => {
    /** Each way a login's grant stops giving access, as the app itself decides it. */
    const ENDINGS: Record<string, (setup: Setup, personId: string) => Promise<unknown>> = {
      "the login is suspended": ({ services, manager, associationId }, personId) =>
        services.run(suspendOwnerLogin, manager, { associationId, personId, reason: "A test suspension" }),
      "its person holds no Parcel": ({ associationId, ownerId }) =>
        direct.query(`update public.roster_holding set ended_at = now() where association_id = $1 and owner_id = $2`, [associationId, ownerId(OWNER)]),
      "the site is offline": ({ services, manager, associationId }) =>
        services.run(takeSiteOffline, manager, { associationId, authorisingDirector: "A Director", reason: "A test" }),
      "the demo is archived": ({ associationId, subdomain }) =>
        direct.query(
          `insert into public.demo_archive (association_id, archived_at, subdomain, actor_kind, actor_id, actor_name)
           values ($1, now(), $2, 'staff', $3, 'Test Staff')`,
          [associationId, subdomain, randomUUID()],
        ),
    };

    it.each(Object.keys(ENDINGS))("refuses when the only one is closed to it: %s", async (ending) => {
      const { setup, login, personId } = await demoOwner();
      expect((await preflightDemoOwner(login, LOCAL)).kind).toBe("ready");
      await ENDINGS[ending]!(setup, personId);
      await refusesWithoutWriting(login, personId, /opens no demo's Owner Area/);
    });

    it("is ready when another demo is still open, and counts that one alone", async () => {
      const { setup, email, login, personId } = await demoOwner();
      await alsoOwnerIn(await launchedAssociation(database, { demo: true }), email, personId);
      await ENDINGS["the login is suspended"]!(setup, personId);
      expect(await preflightDemoOwner(login, LOCAL)).toMatchObject({ kind: "ready", facts: { demoAssociations: 1 } });
    });
  });

  describe("refuses, writing nothing, when the login reaches a real Association", () => {
    it("is an Owner of a real Association too, even when that came after a clean preflight", async () => {
      const { setup, email, login, personId } = await demoOwner();
      expect((await preflightDemoOwner(login, LOCAL)).kind).toBe("ready");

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
