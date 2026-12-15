import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";

import { FakeClock } from "@/server/clock/clock";
import { createDatabase } from "@/server/db/database";
import { databaseUrl } from "@/server/env";
import { listEmailCopies, ONE_TIME_LINK_PLACEHOLDER } from "@/server/mail/outbox";
import { acceptAsExistingLogin, acceptAsNewLogin, withCookies } from "@/server/people/accept";
import { inviteManager, managedAssociations } from "@/server/people/invitations";
import {
  completeEnrolment,
  requestPasswordReset,
  resetPassword,
  signedInPerson,
  signIn,
  signOut,
  verifySecondFactor,
  type Request,
} from "@/server/people/sign-in";
import { LONGEST_WAIT_SECONDS } from "@/server/people/throttle";
import { setupKeyFromUri, totpCode } from "../support/totp";
import { createTestAssociation, invitationToken, PASSWORD, STAFF, testServices, uniqueEmail } from "./support";

// Every sign-in checks a scrypt password hash, so these take longer than most.
vi.setConfig({ testTimeout: 60_000 });

const database = createDatabase();
afterAll(() => database.close());

/** A browser: one place on the network, holding the cookies it has been given. */
function browser(): Request {
  return { headers: new Headers(), source: `198.51.100.${Math.floor(Math.random() * 250)}-${randomUUID()}` };
}

function keep(request: Request, outcome: object): Request {
  return "cookies" in outcome && outcome.cookies instanceof Headers ? withCookies(request, outcome.cookies) : request;
}

/** Invites a new Manager and walks them through acceptance and enrolment. */
async function enrolledManager(services: ReturnType<typeof testServices>, associationId: string) {
  const email = uniqueEmail();
  await services.run(inviteManager, STAFF, { associationId, email });
  let request = browser();

  const accepted = await acceptAsNewLogin(services, request, {
    token: invitationToken(services.mailer, email),
    name: "Jordan Enrolled",
    camLicenceNumber: "CAM 55555",
    password: PASSWORD,
  });
  if (accepted.kind !== "enrolling") throw new Error(`Not enrolling: ${JSON.stringify(accepted)}`);
  request = keep(request, accepted);

  // Signed in, but not yet enrolled: the Workspace shows only enrolment.
  expect(await signedInPerson(services, request.headers)).toMatchObject({ email, twoFactorEnabled: false });

  const setupKey = setupKeyFromUri(accepted.enrolment.totpUri);
  expect(accepted.enrolment.setupKey).toBe(setupKey);
  expect(accepted.enrolment.qrSvg).toMatch(/^<svg/);
  expect(accepted.enrolment.backupCodes).toHaveLength(10);

  const enrolled = await completeEnrolment(services, request, { code: totpCode(setupKey) });
  expect(enrolled.kind).toBe("enrolled");
  request = keep(request, enrolled);
  expect(await signedInPerson(services, request.headers)).toMatchObject({ email, twoFactorEnabled: true });

  return { email, setupKey, backupCodes: accepted.enrolment.backupCodes, request };
}

describe("accepting, enrolling and signing in", () => {
  it("accepts with a new login, requires an authenticator, then signs in with password and code", async () => {
    const clock = new FakeClock(new Date());
    const services = testServices({ database, clock });
    const { associationId } = await createTestAssociation(services.run);
    const { email, setupKey, request } = await enrolledManager(services, associationId);

    await signOut(services, request.headers);
    expect(await signedInPerson(services, request.headers)).toBeNull();

    let fresh = browser();
    const first = await signIn(services, fresh, { email, password: PASSWORD });
    expect(first.kind).toBe("second-factor");
    fresh = keep(fresh, first as { cookies: Headers });
    // The password alone gives no session.
    expect(await signedInPerson(services, fresh.headers)).toBeNull();

    // Pasted with a space, as some apps show it.
    const code = totpCode(setupKey);
    const second = await verifySecondFactor(services, fresh, { code: ` ${code.slice(0, 3)} ${code.slice(3)} ` });
    expect(second.kind).toBe("signed-in");
    fresh = keep(fresh, second as { cookies: Headers });
    const person = await signedInPerson(services, fresh.headers);
    expect(person).toMatchObject({ email, twoFactorEnabled: true });
    expect(await managedAssociations(database, person!.id)).toMatchObject([{ id: associationId }]);
  });

  it("accepts the previous 30-second code, and a pasted backup code once", async () => {
    const clock = new FakeClock(new Date());
    const services = testServices({ database, clock });
    const { associationId } = await createTestAssociation(services.run);
    const { email, setupKey, backupCodes } = await enrolledManager(services, associationId);

    let one = browser();
    one = keep(one, (await signIn(services, one, { email, password: PASSWORD })) as { cookies: Headers });
    expect((await verifySecondFactor(services, one, { code: totpCode(setupKey, new Date(), -1) })).kind).toBe(
      "signed-in",
    );

    const backup = backupCodes[0]!;
    let two = browser();
    two = keep(two, (await signIn(services, two, { email, password: PASSWORD })) as { cookies: Headers });
    expect((await verifySecondFactor(services, two, { code: backup.replace("-", "") })).kind).toBe("signed-in");

    let three = browser();
    three = keep(three, (await signIn(services, three, { email, password: PASSWORD })) as { cookies: Headers });
    expect((await verifySecondFactor(services, three, { code: backup })).kind).toBe("refused");
  });

  it("lets a signed-in login accept a second Association's invitation", async () => {
    const clock = new FakeClock(new Date());
    const services = testServices({ database, clock });
    const first = await createTestAssociation(services.run);
    const second = await createTestAssociation(services.run);
    const { email, request } = await enrolledManager(services, first.associationId);
    const person = (await signedInPerson(services, request.headers))!;

    await services.run(inviteManager, STAFF, { associationId: second.associationId, email });
    const outcome = await acceptAsExistingLogin(services, request, person, {
      token: invitationToken(services.mailer, email),
    });
    expect(outcome).toEqual({ kind: "accepted", associationId: second.associationId });
    expect((await managedAssociations(database, person.id)).map((a) => a.id).sort()).toEqual(
      [first.associationId, second.associationId].sort(),
    );
  });
});

describe("repeated failures slow down and never lock (D-126)", () => {
  it("slows sign-in from one place, and the right password still works after the wait or from elsewhere", async () => {
    const clock = new FakeClock(new Date());
    const services = testServices({ database, clock });
    const { associationId } = await createTestAssociation(services.run);
    const { email } = await enrolledManager(services, associationId);

    const attacker = browser();
    for (let i = 0; i < 5; i += 1) {
      expect((await signIn(services, attacker, { email, password: "wrong password!" })).kind).toBe("refused");
    }
    // After five failures the next attempt waits 15 seconds, even with the right password.
    expect(await signIn(services, attacker, { email, password: PASSWORD })).toMatchObject({ kind: "slowed", seconds: 15 });

    // Each further failure doubles the wait.
    clock.advance(15_000);
    expect((await signIn(services, attacker, { email, password: "wrong password!" })).kind).toBe("refused");
    const slowed = await signIn(services, attacker, { email, password: PASSWORD });
    expect(slowed).toMatchObject({ kind: "slowed", seconds: 30 });
    expect(slowed.kind === "slowed" && slowed.message).toMatch(/Try again in 30 seconds/);

    // Not locked: another place signs in at once.
    expect((await signIn(services, browser(), { email, password: PASSWORD })).kind).toBe("second-factor");

    // Many more failures never make the wait longer than five minutes.
    for (let i = 0; i < 12; i += 1) {
      clock.advance(LONGEST_WAIT_SECONDS * 1000);
      await signIn(services, attacker, { email, password: "wrong password!" });
    }
    const longest = await signIn(services, attacker, { email, password: PASSWORD });
    expect(longest).toMatchObject({ kind: "slowed", seconds: LONGEST_WAIT_SECONDS });

    // And once the wait has passed, the right password works from the same place.
    clock.advance(LONGEST_WAIT_SECONDS * 1000);
    expect((await signIn(services, attacker, { email, password: PASSWORD })).kind).toBe("second-factor");
  });

  it("slows repeated wrong codes without locking the login", async () => {
    const clock = new FakeClock(new Date());
    const services = testServices({ database, clock });
    const { associationId } = await createTestAssociation(services.run);
    const { email, setupKey } = await enrolledManager(services, associationId);

    const place = browser();
    let outcome;
    for (let attempt = 0; attempt < 7; attempt += 1) {
      let request = place;
      request = keep(request, (await signIn(services, request, { email, password: PASSWORD })) as { cookies: Headers });
      outcome = await verifySecondFactor(services, request, { code: "000000" });
    }
    expect(outcome?.kind).toBe("slowed");

    clock.advance(LONGEST_WAIT_SECONDS * 1000);
    let request = place;
    request = keep(request, (await signIn(services, request, { email, password: PASSWORD })) as { cookies: Headers });
    expect((await verifySecondFactor(services, request, { code: totpCode(setupKey) })).kind).toBe("signed-in");
  });

  it("slows repeated invalid invitation links", async () => {
    const clock = new FakeClock(new Date());
    const services = testServices({ database, clock });
    const place = browser();
    const accept = () =>
      acceptAsNewLogin(services, place, { token: randomUUID(), name: "X", camLicenceNumber: "Y", password: PASSWORD });
    for (let i = 0; i < 5; i += 1) expect((await accept()).kind).toBe("refused");
    await accept();
    expect((await accept()).kind).toBe("slowed");
  });
});

describe("password reset", () => {
  it("e-mails a one-time link that sets a new password, keeping the copy without the link", async () => {
    const clock = new FakeClock(new Date());
    const services = testServices({ database, clock });
    const { associationId } = await createTestAssociation(services.run);
    const { email, setupKey } = await enrolledManager(services, associationId);

    expect(await requestPasswordReset(services, browser(), { email })).toEqual({ kind: "requested" });
    // An unknown address gets the same answer and no e-mail.
    const nobody = uniqueEmail("nobody");
    expect(await requestPasswordReset(services, browser(), { email: nobody })).toEqual({ kind: "requested" });
    expect(services.mailer.to(nobody)).toEqual([]);

    const link = services.mailer.linksTo(email).find((url) => url.includes("/reset-password/"));
    expect(link).toBeDefined();
    const token = link!.slice(link!.lastIndexOf("/") + 1);

    const copy = (await listEmailCopies(database, null)).find((m) => m.recipients[0] === email);
    expect(copy).toMatchObject({ kind: "password_reset", status: "Sent" });
    expect(copy?.body).toContain(ONE_TIME_LINK_PLACEHOLDER);
    expect(copy?.body).not.toContain(token);

    const newPassword = "a brand new passphrase";
    expect(await resetPassword(services, browser(), { token, newPassword })).toEqual({ kind: "reset" });
    expect((await resetPassword(services, browser(), { token, newPassword })).kind).toBe("refused");

    expect((await signIn(services, browser(), { email, password: PASSWORD })).kind).toBe("refused");
    let request = browser();
    request = keep(request, (await signIn(services, request, { email, password: newPassword })) as { cookies: Headers });
    // The authenticator still guards the login.
    expect((await verifySecondFactor(services, request, { code: totpCode(setupKey) })).kind).toBe("signed-in");
  });
});

describe("a People login at a shared Mercurius mailbox, made before D-292 (#203)", () => {
  it("signs in nowhere, keeps no session and is sent no reset link", async () => {
    const clock = new FakeClock(new Date());
    const services = testServices({ database, clock });
    const { associationId } = await createTestAssociation(services.run);
    const { email, request } = await enrolledManager(services, associationId);
    expect(await signedInPerson(services, request.headers)).toMatchObject({ email });

    // As it would be had it been made before the rule: no path makes one now.
    const shared = `help@legacy-${randomUUID().slice(0, 8)}.mercuriusmarketplace.com`;
    const client = new pg.Client({ connectionString: databaseUrl() });
    await client.connect();
    try {
      await client.query(`update people."user" set email = $1 where email = $2`, [shared, email]);
    } finally {
      await client.end();
    }

    expect(await signedInPerson(services, request.headers)).toBeNull();
    expect(await signIn(services, browser(), { email: shared, password: PASSWORD })).toMatchObject({
      kind: "refused",
      message: "That e-mail address and password don't match a login.",
    });
    expect(await requestPasswordReset(services, browser(), { email: shared })).toEqual({ kind: "requested" });
    expect(services.mailer.to(shared)).toEqual([]);
  });
});
