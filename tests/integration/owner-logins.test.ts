import { afterAll, describe, expect, it, vi } from "vitest";

import { listAuditEntries } from "@/server/associations/queries";
import { createDatabase } from "@/server/db/database";
import { BULK_INVITE_TEMPLATE } from "@/server/owner-area/bulk-invite-csv";
import {
  acceptOwnerInvitation,
  bulkInviteOwners,
  inviteOwner,
  ownerAreaAccessForOwner,
  previewBulkInvite,
  viewOwnerInvitation,
} from "@/server/owner-area/invitations";
import { liftOwnerLoginSuspension, resetOwnerSecondFactor, suspendOwnerLogin } from "@/server/owner-area/logins";
import { ownerAreaVisitor, signInToOwnerArea } from "@/server/owner-area/sign-in";
import {
  changeOwnPassword,
  confirmLoginEmailChange,
  DEMO_LOGIN_UNCHANGED,
  requestOwnEmailChange,
  viewLoginEmailChange,
} from "@/server/owner-area/your-login";
import { beginEnrolment, completeEnrolment, signedInPerson } from "@/server/people/sign-in";
import { getRoster, getRosterOwner } from "@/server/roster/queries";
import { setupKeyFromUri, totpCode } from "../support/totp";
import { ADA_NOTICE_EMAIL, browser, keep, launchedAssociation, P1, P2, P3, P4, signedInOwner } from "./owner-support";
import { invitationToken, invitedManager, PASSWORD, uniqueEmail } from "./support";

// Every sign-in checks a scrypt password hash, so these take longer than most.
vi.setConfig({ testTimeout: 60_000 });

const database = createDatabase();
afterAll(() => database.close());

const NEW_PASSWORD = "a different long passphrase";

function bulkCsv(rows: string[][]): string {
  return [BULK_INVITE_TEMPLATE.trim(), ...rows.map((cells) => cells.join(","))].join("\r\n");
}

describe("suspending an Owner Area login (D-060)", () => {
  it("refuses a suspended login on its next request, and lifting the suspension restores it", async () => {
    const setup = await launchedAssociation(database);
    const { services, associationId, manager, ownerId } = setup;
    const { email, request } = await signedInOwner(database, setup, { ownerId: ownerId("Grace Hopper") });
    const visitor = await ownerAreaVisitor(services, associationId, request.headers);
    if (visitor.kind !== "owner") throw new Error("Grace has access before the suspension.");
    const personId = visitor.person.id;

    await expect(services.run(suspendOwnerLogin, manager, { associationId, personId, reason: "  " })).rejects.toThrow(
      "A reason for the suspension is required.",
    );
    await services.run(suspendOwnerLogin, manager, { associationId, personId, reason: "Login shared with a tenant" });

    // The same session, on its very next request: refused, and told why.
    expect(await ownerAreaVisitor(services, associationId, request.headers)).toMatchObject({
      kind: "no-access",
      suspended: true,
      person: { email },
    });
    // Signing in again is refused too, and leaves no session; even on the way to an invitation.
    const again = browser();
    expect(await signInToOwnerArea(services, again, associationId, { email, password: PASSWORD })).toEqual({
      kind: "no-access",
      suspended: true,
    });
    expect(
      await signInToOwnerArea(services, again, associationId, { email, password: PASSWORD }, { keepWithoutAccess: true }),
    ).toEqual({ kind: "no-access", suspended: true });

    // The Manager sees it beside the Roster.
    expect(await ownerAreaAccessForOwner(database, associationId, ownerId("Grace Hopper"), services.clock.now())).toMatchObject([
      { login: { personId, email, active: false, suspension: { reason: "Login shared with a tenant" } } },
    ]);
    await expect(
      services.run(suspendOwnerLogin, manager, { associationId, personId, reason: "Again" }),
    ).rejects.toThrow("Grace Hopper's login is already suspended.");

    await services.run(liftOwnerLoginSuspension, manager, { associationId, personId, reason: "Spoke to Grace" });
    expect((await ownerAreaVisitor(services, associationId, request.headers)).kind).toBe("owner");
    await expect(
      services.run(liftOwnerLoginSuspension, manager, { associationId, personId, reason: "Again" }),
    ).rejects.toThrow("Grace Hopper's login isn't suspended.");

    const audit = await listAuditEntries(database, associationId);
    expect(audit.filter((e) => e.command === "owner_area.suspend_login")).toMatchObject([
      { actor: { name: manager.name }, detail: { person: "Grace Hopper", reason: "Login shared with a tenant" } },
    ]);
    expect(audit.filter((e) => e.command === "owner_area.lift_suspension")).toMatchObject([
      { detail: { person: "Grace Hopper", reason: "Spoke to Grace" } },
    ]);
  });

  it("acts only on a login with Owner Area access in this Association", async () => {
    const setup = await launchedAssociation(database);
    const other = await launchedAssociation(database);
    const { request } = await signedInOwner(database, other, { ownerId: other.ownerId("Grace Hopper") });
    const visitor = await ownerAreaVisitor(other.services, other.associationId, request.headers);
    if (visitor.kind !== "owner") throw new Error("Grace has access in the other Association.");

    await expect(
      setup.services.run(suspendOwnerLogin, setup.manager, {
        associationId: setup.associationId,
        personId: visitor.person.id,
        reason: "Not ours",
      }),
    ).rejects.toThrow("There is no such Owner Area login here.");
  });
});

describe("resetting an owner's second factor (D-126)", () => {
  async function ownerWithAuthenticator(setup: Awaited<ReturnType<typeof launchedAssociation>>) {
    const { services, associationId, ownerId } = setup;
    const { email, request } = await signedInOwner(database, setup, { ownerId: ownerId("Lin Existing") });
    const visitor = await ownerAreaVisitor(services, associationId, request.headers);
    if (visitor.kind !== "owner") throw new Error("Lin has access.");
    // Two-factor is optional for owners (D-126); Lin sets it up.
    const enrolling = await beginEnrolment(services, request, { password: PASSWORD });
    if (enrolling.kind !== "enrolling") throw new Error(`Enrolment refused: ${JSON.stringify(enrolling)}`);
    const setupKey = setupKeyFromUri(enrolling.enrolment.totpUri);
    expect((await completeEnrolment(services, keep(request, enrolling), { code: totpCode(setupKey) })).kind).toBe("enrolled");
    return { email, personId: visitor.person.id };
  }

  it("needs a reason, is audited, e-mails the owner and lets them sign in with their password alone", async () => {
    const setup = await launchedAssociation(database);
    const { services, associationId, manager, ownerId } = setup;
    const { email, personId } = await ownerWithAuthenticator(setup);
    expect(
      (await signInToOwnerArea(services, browser(), associationId, { email, password: PASSWORD })).kind,
    ).toBe("second-factor");
    expect(await ownerAreaAccessForOwner(database, associationId, ownerId("Lin Existing"), services.clock.now())).toMatchObject([
      { login: { twoFactorEnabled: true } },
    ]);

    await expect(services.run(resetOwnerSecondFactor, manager, { associationId, personId, reason: "" })).rejects.toThrow(
      "A reason for the reset is required.",
    );
    await services.run(resetOwnerSecondFactor, manager, {
      associationId,
      personId,
      reason: "Lost phone; identity checked by phone call",
    });

    expect((await signInToOwnerArea(services, browser(), associationId, { email, password: PASSWORD })).kind).toBe("signed-in");
    expect(await ownerAreaAccessForOwner(database, associationId, ownerId("Lin Existing"), services.clock.now())).toMatchObject([
      { login: { twoFactorEnabled: false } },
    ]);
    expect(services.mailer.to(email).at(-1)?.subject).toBe("Your Test Lakes Owner Area sign-in was reset");
    expect(
      (await listAuditEntries(database, associationId)).filter((e) => e.command === "owner_area.reset_second_factor"),
    ).toMatchObject([
      { actor: { name: manager.name }, detail: { person: "Lin Existing", reason: "Lost phone; identity checked by phone call" } },
    ]);

    // With nothing set up, there is nothing to reset.
    await expect(
      services.run(resetOwnerSecondFactor, manager, { associationId, personId, reason: "Again" }),
    ).rejects.toThrow("Lin Existing has no authenticator app set up, so there is nothing to reset.");

    // The owner may set one up again afterwards.
    const request = browser();
    const signedIn = await signInToOwnerArea(services, request, associationId, { email, password: PASSWORD });
    const enrolling = await beginEnrolment(services, keep(request, signedIn), { password: PASSWORD });
    expect(enrolling.kind).toBe("enrolling");
  });

  it("never resets a Manager's login, and nobody resets their own", async () => {
    const setup = await launchedAssociation(database);
    const { services, associationId, manager, ownerId } = setup;
    // A Manager here who also owns a Parcel, invited as an owner at their own address.
    const managerOwner = await invitedManager(services, associationId, "Lin Existing");
    await services.run(inviteOwner, manager, {
      associationId,
      person: { ownerId: ownerId("Lin Existing") },
      email: managerOwner.email,
    });
    const token = invitationToken(services.mailer, managerOwner.email);
    const view = (await viewOwnerInvitation(database, associationId, token, services.clock.now()))!;
    await services.run(acceptOwnerInvitation, { kind: "person", id: managerOwner.id, name: managerOwner.name }, {
      associationId,
      token,
      statement: view.statement,
    });

    await expect(
      services.run(resetOwnerSecondFactor, manager, { associationId, personId: managerOwner.id, reason: "Lost phone" }),
    ).rejects.toThrow("Lin Existing is also a Manager, so only Mercurius Staff can reset their second factor.");
    await expect(
      services.run(resetOwnerSecondFactor, managerOwner, { associationId, personId: managerOwner.id, reason: "Mine" }),
    ).rejects.toThrow("Nobody resets their own second factor. Ask Mercurius Staff.");
  });
});

describe("inviting owners in bulk from a CSV (D-146)", () => {
  it("previews every problem without sending anything or touching the Roster", async () => {
    const setup = await launchedAssociation(database);
    const { services, associationId } = setup;
    const before = await getRoster(database, associationId);
    const sentBefore = services.mailer.sent.length;
    const preview = await previewBulkInvite(
      database,
      associationId,
      bulkCsv([
        ["99-00-00-00-00000.0000", "Nobody", "nobody@test.invalid"],
        [P4, "Ada Lovelace", "ada@test.invalid"],
        [P3, "Sandpiper Holdings LLC", ""],
        [P3, "Daniel Price", ""],
        [P4, "Grace Hopper", "not-an-address"],
      ]),
      services.clock.now(),
    );
    expect(preview.problems).toEqual([
      { row: 2, message: "Parcel 99-00-00-00-00000.0000 isn't on the Roster." },
      { row: 3, message: `Ada Lovelace isn't an owner of Parcel ${P4} on the Roster (Grace Hopper).` },
      {
        row: 4,
        message:
          "Sandpiper Holdings LLC is an entity. Name one of its representatives instead (Daniel Price); each has their own login.",
      },
      { row: 5, message: "Daniel Price needs an e-mail: a representative is never invited at the entity's notice e-mail." },
      { row: 6, message: `"not-an-address" isn't an e-mail address.` },
    ]);
    expect(preview.blocked).toBeNull();
    await expect(
      services.run(bulkInviteOwners, setup.manager, { associationId, csv: bulkCsv([[P4, "Grace Hopper", "x"]]), expected: 0 }),
    ).rejects.toThrow("The file has 1 problem. Fix it and check it again.");
    expect(services.mailer.sent).toHaveLength(sentBefore);
    expect(await getRoster(database, associationId)).toEqual(before);
  });

  it("invites each person once, falls back to the notice e-mail, skips logins and leaves the Roster unchanged", async () => {
    const setup = await launchedAssociation(database);
    const { services, associationId, manager, ownerId } = setup;
    await signedInOwner(database, setup, { ownerId: ownerId("Lin Existing") });
    const adaBefore = await getRosterOwner(database, associationId, ownerId("Ada Lovelace"));
    const daniel = uniqueEmail("daniel");
    const grace = uniqueEmail("grace");
    const csv = bulkCsv([
      [P1, "Ada Lovelace", ""],
      [P2, "ada lovelace", ""],
      [P3, "Daniel Price", daniel],
      [P4, "Grace Hopper", grace.toUpperCase()],
      ["99-45-24-01-00001.0050", "Lin Existing", uniqueEmail("lin")],
    ]);

    const preview = await previewBulkInvite(database, associationId, csv, services.clock.now());
    expect(preview.problems).toEqual([]);
    expect(preview.invitations).toMatchObject([
      { name: "Ada Lovelace", email: ADA_NOTICE_EMAIL, emailFrom: "notice_email", rows: [2, 3] },
      { name: "Daniel Price", onBehalfOf: "Sandpiper Holdings LLC", email: daniel, emailFrom: "file" },
      { name: "Grace Hopper", email: grace, emailFrom: "file" },
    ]);
    expect(preview.alreadyHaveLogin).toMatchObject([{ name: "Lin Existing", rows: [6] }]);

    await expect(services.run(bulkInviteOwners, manager, { associationId, csv, expected: 2 })).rejects.toThrow(
      "The Roster or the logins have changed since this preview.",
    );
    expect(await services.run(bulkInviteOwners, manager, { associationId, csv, expected: 3 })).toEqual({ invited: 3 });

    for (const address of [ADA_NOTICE_EMAIL, daniel, grace]) {
      expect(services.mailer.to(address).at(-1)?.subject).toBe("Your invitation to the Test Lakes Owner Area");
    }
    expect(await ownerAreaAccessForOwner(database, associationId, ownerId("Ada Lovelace"), services.clock.now())).toMatchObject([
      { invitation: { email: ADA_NOTICE_EMAIL, status: "open" } },
    ]);
    // The addresses stay on the invitations: the Roster, its notice e-mails included, is as it was.
    expect(await getRosterOwner(database, associationId, ownerId("Ada Lovelace"))).toEqual(adaBefore);
    expect(await getRosterOwner(database, associationId, ownerId("Grace Hopper"))).toMatchObject({
      emailConsent: { state: "none" },
    });

    const [entry] = (await listAuditEntries(database, associationId)).filter((e) => e.command === "owner_area.bulk_invite");
    expect(entry?.detail).toMatchObject({ rows: 5, alreadyHaveLogin: ["Lin Existing"] });
    expect(JSON.stringify(entry)).not.toContain(ADA_NOTICE_EMAIL);
    expect(JSON.stringify(entry)).not.toContain(grace);

    // A re-run replaces the open invitations, as a single resend does.
    const rerun = await previewBulkInvite(database, associationId, csv, services.clock.now());
    expect(rerun.invitations.map((i) => i.replacesOpenInvitation)).toEqual([true, true, true]);
  });

  it("refuses one address for two people, and an unlaunched website", async () => {
    const setup = await launchedAssociation(database);
    const shared = uniqueEmail("shared");
    const preview = await previewBulkInvite(
      database,
      setup.associationId,
      bulkCsv([
        [P4, "Grace Hopper", shared],
        ["99-45-24-01-00001.0050", "Lin Existing", shared],
      ]),
      setup.services.clock.now(),
    );
    expect(preview.problems).toEqual([
      { row: 3, message: `${shared} is also Grace Hopper's, on row 2. Each person needs their own login e-mail.` },
    ]);

    const notLive = await launchedAssociation(database, { launch: false });
    const blocked = await previewBulkInvite(
      database,
      notLive.associationId,
      bulkCsv([[P4, "Grace Hopper", uniqueEmail()]]),
      notLive.services.clock.now(),
    );
    expect(blocked.blocked).toMatch(/^The website isn't live/);
  });
});

describe("an owner's own login e-mail and password (D-062)", () => {
  it("changes the password with the current one, signing out other sessions", async () => {
    const setup = await launchedAssociation(database);
    const { services, associationId, ownerId } = setup;
    const { email, request } = await signedInOwner(database, setup, { ownerId: ownerId("Grace Hopper") });
    const elsewhere = await signedInOwnerSession(setup, email, PASSWORD);
    const person = (await signedInPerson(services, request.headers))!;

    expect(
      await changeOwnPassword(services, request, associationId, person, { currentPassword: "wrong", newPassword: NEW_PASSWORD }),
    ).toEqual({ kind: "refused", message: "That isn't your current password." });
    expect(
      await changeOwnPassword(services, request, associationId, person, { currentPassword: PASSWORD, newPassword: "short" }),
    ).toMatchObject({ kind: "refused", message: "Choose a new password of at least 12 characters." });

    const changed = await changeOwnPassword(services, request, associationId, person, {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(changed.kind).toBe("changed");
    // This browser stays signed in with the new session; the other is signed out.
    expect((await ownerAreaVisitor(services, associationId, keep(request, changed).headers)).kind).toBe("owner");
    expect((await ownerAreaVisitor(services, associationId, elsewhere.headers)).kind).toBe("signed-out");

    expect((await signInToOwnerArea(services, browser(), associationId, { email, password: PASSWORD })).kind).toBe("refused");
    expect((await signInToOwnerArea(services, browser(), associationId, { email, password: NEW_PASSWORD })).kind).toBe(
      "signed-in",
    );
    expect(
      (await listAuditEntries(database, associationId)).filter((e) => e.command === "owner_area.change_password"),
    ).toHaveLength(1);
  });

  it("changes the login e-mail once the new address confirms it, leaving the Roster's notice e-mail alone", async () => {
    const setup = await launchedAssociation(database);
    const { services, associationId, ownerId, clock } = setup;
    const { email, request } = await signedInOwner(database, setup, { ownerId: ownerId("Ada Lovelace") });
    const person = (await signedInPerson(services, request.headers))!;
    const next = uniqueEmail("ada-new");

    expect(
      await requestOwnEmailChange(services, request, associationId, person, { newEmail: next, password: "wrong" }),
    ).toEqual({ kind: "refused", message: "That isn't your current password." });
    expect(
      await requestOwnEmailChange(services, request, associationId, person, { newEmail: email, password: PASSWORD }),
    ).toEqual({ kind: "refused", message: `${email} is already your login e-mail.` });
    const manager = setup.manager;
    expect(
      await requestOwnEmailChange(services, request, associationId, person, { newEmail: manager.email, password: PASSWORD }),
    ).toEqual({ kind: "refused", message: `${manager.email} already belongs to another login. Each person has their own (D-059).` });

    expect(
      await requestOwnEmailChange(services, request, associationId, person, { newEmail: next.toUpperCase(), password: PASSWORD }),
    ).toEqual({ kind: "requested", email: next });
    // Nothing changes until the new address confirms.
    expect((await signedInPerson(services, request.headers))?.email).toBe(email);
    const link = services.mailer.linksTo(next).find((url) => url.includes("/confirm-email/"))!;
    const token = link.slice(link.lastIndexOf("/") + 1);
    const view = (await viewLoginEmailChange(database, associationId, token, clock.now()))!;
    expect(view).toMatchObject({ newEmail: next, status: "open", name: "Ada Lovelace" });

    await services.run(
      confirmLoginEmailChange,
      { kind: "person", id: view.personId, name: view.name },
      { associationId, token },
    );
    expect((await signedInPerson(services, request.headers))?.email).toBe(next);
    expect(services.mailer.to(email).at(-1)?.subject).toBe("Your Test Lakes Owner Area login e-mail was changed");
    expect((await signInToOwnerArea(services, browser(), associationId, { email: next, password: PASSWORD })).kind).toBe(
      "signed-in",
    );
    expect((await viewLoginEmailChange(database, associationId, token, clock.now()))?.status).toBe("confirmed");
    await expect(
      services.run(confirmLoginEmailChange, { kind: "person", id: view.personId, name: view.name }, { associationId, token }),
    ).rejects.toThrow("This change is already confirmed. Sign in with your new address.");

    // The login is not the Roster: the notice e-mail is as it was (D-059).
    expect(await getRosterOwner(database, associationId, ownerId("Ada Lovelace"))).toMatchObject({
      emailConsent: { state: "given", address: ADA_NOTICE_EMAIL },
    });
  });

  it("accepts only the newest link, before it expires, from a login still with access", async () => {
    const setup = await launchedAssociation(database);
    const { services, associationId, ownerId, clock, manager } = setup;
    const { request } = await signedInOwner(database, setup, { ownerId: ownerId("Grace Hopper") });
    const person = (await signedInPerson(services, request.headers))!;
    const tokenFor = (address: string) => {
      const link = services.mailer.linksTo(address).find((url) => url.includes("/confirm-email/"))!;
      return link.slice(link.lastIndexOf("/") + 1);
    };
    const actor = { kind: "person" as const, id: person.id, name: person.name };

    const first = uniqueEmail("first");
    const second = uniqueEmail("second");
    await requestOwnEmailChange(services, request, associationId, person, { newEmail: first, password: PASSWORD });
    await requestOwnEmailChange(services, request, associationId, person, { newEmail: second, password: PASSWORD });
    await expect(
      services.run(confirmLoginEmailChange, actor, { associationId, token: tokenFor(first) }),
    ).rejects.toThrow("You asked for a newer change since. Use the link in the latest e-mail.");

    await services.run(suspendOwnerLogin, manager, { associationId, personId: person.id, reason: "Checking ownership" });
    await expect(
      services.run(confirmLoginEmailChange, actor, { associationId, token: tokenFor(second) }),
    ).rejects.toThrow("This login has no Owner Area access here.");
    await services.run(liftOwnerLoginSuspension, manager, { associationId, personId: person.id, reason: "Checked" });

    clock.set(new Date(clock.now().getTime() + 25 * 60 * 60 * 1000));
    await expect(
      services.run(confirmLoginEmailChange, actor, { associationId, token: tokenFor(second) }),
    ).rejects.toThrow("This link has expired. Ask for the change again from Your login.");
  });
});

describe("an owner's login in a demo (D-150)", () => {
  it("stays as it is: the demo's owner login is shared by every demo", async () => {
    const setup = await launchedAssociation(database, { demo: true });
    const { services, associationId, ownerId } = setup;
    const { request } = await signedInOwner(database, setup, { ownerId: ownerId("Grace Hopper") });
    const person = (await signedInPerson(services, request.headers))!;
    expect(
      await changeOwnPassword(services, request, associationId, person, { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }),
    ).toEqual({ kind: "refused", message: DEMO_LOGIN_UNCHANGED });
    expect(
      await requestOwnEmailChange(services, request, associationId, person, { newEmail: uniqueEmail(), password: PASSWORD }),
    ).toEqual({ kind: "refused", message: DEMO_LOGIN_UNCHANGED });
  });
});

/** Another browser signed in to the same login. */
async function signedInOwnerSession(setup: Awaited<ReturnType<typeof launchedAssociation>>, email: string, password: string) {
  const request = browser();
  const outcome = await signInToOwnerArea(setup.services, request, setup.associationId, { email, password });
  expect(outcome.kind).toBe("signed-in");
  return keep(request, outcome);
}
