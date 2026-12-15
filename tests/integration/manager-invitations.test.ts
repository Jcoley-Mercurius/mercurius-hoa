import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { editAssociationRecord } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { listEmailCopies, NOT_SENT_DEMONSTRATION, ONE_TIME_LINK_PLACEHOLDER } from "@/server/mail/outbox";
import {
  acceptManagerInvitation,
  addFictionalManager,
  inviteManager,
  listManagerInvitations,
  managedAssociations,
  resendManagerInvitation,
  viewInvitation,
} from "@/server/people/invitations";
import { signIn } from "@/server/people/sign-in";
import {
  createTestAssociation,
  invitationToken,
  invitedManager,
  PASSWORD,
  STAFF,
  testServices,
  uniqueEmail,
} from "./support";

const database = createDatabase();
afterAll(() => database.close());

const NOW = new Date("2026-11-16T15:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

function setup() {
  const clock = new FakeClock(NOW);
  return { ...testServices({ database, clock }), clock };
}

const newLogin = (name = "Riley Manager") => ({ name, camLicenceNumber: "CAM 40721", password: PASSWORD });

describe("inviting a Manager", () => {
  it("e-mails a 7-day link, keeps a copy without the link, and audits the invitation", async () => {
    const { run, mailer } = setup();
    const { associationId } = await createTestAssociation(run);
    const email = uniqueEmail();

    const { invitationId } = await run(inviteManager, STAFF, { associationId, email: `  ${email.toUpperCase()} ` });

    const [sent] = mailer.to(email);
    expect(sent?.subject).toBe("You're invited to manage Test Lakes Homeowners' Association, Inc. on Mercurius HOA");
    const token = invitationToken(mailer, email);
    expect(sent?.text).toContain(`http://app.localhost:3000/invitation/${token}`);

    const copies = await listEmailCopies(database, associationId);
    expect(copies).toMatchObject([{ kind: "manager_invitation", recipients: [email], status: "Sent" }]);
    expect(copies[0]?.body).toContain(ONE_TIME_LINK_PLACEHOLDER);
    expect(copies[0]?.body).not.toContain(token);

    expect(await listManagerInvitations(database, associationId, NOW)).toEqual([
      { id: invitationId, email, invitedAt: NOW, expiresAt: new Date(NOW.getTime() + 7 * DAY), status: "open" },
    ]);
    expect((await listAuditEntries(database, associationId)).at(-1)).toMatchObject({
      actor: STAFF,
      command: "manager.invite",
      detail: { email, invitationId, expiresAt: "2026-11-23T15:00:00.000Z" },
    });
  });

  it("refuses an address that is already a Manager there", async () => {
    const { run, mailer } = setup();
    const { associationId } = await createTestAssociation(run);
    const manager = await invitedManager({ run, mailer }, associationId);
    await expect(run(inviteManager, STAFF, { associationId, email: manager.email })).rejects.toThrow(
      /is already a Manager/,
    );
  });

  it("is refused to a Manager of another Association", async () => {
    const { run, mailer } = setup();
    const mine = await createTestAssociation(run);
    const theirs = await createTestAssociation(run);
    const manager = await invitedManager({ run, mailer }, mine.associationId);
    await expect(
      run(inviteManager, manager, { associationId: theirs.associationId, email: uniqueEmail() }),
    ).rejects.toThrow(/is not a Manager of this Association/);
  });
});

describe("accepting an invitation", () => {
  it("creates one login with the Manager role, recording the name and CAM licence number", async () => {
    const { run, mailer, clock } = setup();
    const { associationId } = await createTestAssociation(run);
    const email = uniqueEmail();
    await run(inviteManager, STAFF, { associationId, email });
    const token = invitationToken(mailer, email);
    expect(await viewInvitation(database, token, clock.now())).toMatchObject({
      associationId,
      email,
      status: "open",
      existingLoginId: null,
    });

    clock.advance(6 * DAY);
    const personId = randomUUID();
    await run(acceptManagerInvitation, { kind: "person", id: personId, name: "Riley Manager" }, {
      associationId,
      token,
      newLogin: newLogin(),
    });

    expect(await managedAssociations(database, personId)).toEqual([
      { id: associationId, name: "Test Lakes Homeowners' Association, Inc.", demo: false },
    ]);
    expect((await listAuditEntries(database, associationId)).at(-1)).toMatchObject({
      actor: { kind: "person", id: personId, name: "Riley Manager" },
      command: "manager.accept_invitation",
      detail: { email, newLogin: true, name: "Riley Manager", camLicenceNumber: "CAM 40721" },
    });
    expect(await viewInvitation(database, token, clock.now())).toMatchObject({ status: "accepted" });

    // The new person is now a Manager and can act as one.
    await run(editAssociationRecord, { kind: "manager", id: personId, name: "Riley Manager" }, {
      associationId,
      changes: { displayName: "Test Lakes" },
    });
  });

  it("refuses the link once used", async () => {
    const { run, mailer } = setup();
    const { associationId } = await createTestAssociation(run);
    const email = uniqueEmail();
    await run(inviteManager, STAFF, { associationId, email });
    const token = invitationToken(mailer, email);
    await run(acceptManagerInvitation, { kind: "person", id: randomUUID(), name: "A" }, {
      associationId,
      token,
      newLogin: newLogin(),
    });
    await expect(
      run(acceptManagerInvitation, { kind: "person", id: randomUUID(), name: "B" }, {
        associationId,
        token,
        newLogin: newLogin(),
      }),
    ).rejects.toThrow(/already been accepted/);
  });

  it("refuses an expired invitation, and a resent one works while the old link stays refused", async () => {
    const { run, mailer, clock } = setup();
    const { associationId } = await createTestAssociation(run);
    const email = uniqueEmail();
    const { invitationId } = await run(inviteManager, STAFF, { associationId, email });
    const expiredToken = invitationToken(mailer, email);

    clock.advance(7 * DAY);
    expect(await viewInvitation(database, expiredToken, clock.now())).toMatchObject({ status: "expired" });
    await expect(
      run(acceptManagerInvitation, { kind: "person", id: randomUUID(), name: "Late" }, {
        associationId,
        token: expiredToken,
        newLogin: newLogin(),
      }),
    ).rejects.toThrow(/has expired/);

    const resent = await run(resendManagerInvitation, STAFF, { associationId, invitationId });
    const freshToken = invitationToken(mailer, email);
    expect(freshToken).not.toBe(expiredToken);
    expect((await listAuditEntries(database, associationId)).at(-1)).toMatchObject({
      command: "manager.resend_invitation",
      detail: { email, invitationId: resent.invitationId, replaces: invitationId },
    });
    expect(await viewInvitation(database, expiredToken, clock.now())).toMatchObject({ status: "replaced" });

    const personId = randomUUID();
    await run(acceptManagerInvitation, { kind: "person", id: personId, name: "On Time" }, {
      associationId,
      token: freshToken,
      newLogin: newLogin("On Time"),
    });
    expect(await managedAssociations(database, personId)).toHaveLength(1);
  });

  it("gives an existing login a second role, not a second account", async () => {
    const { run, mailer, clock } = setup();
    const first = await createTestAssociation(run);
    const second = await createTestAssociation(run);
    await run(editAssociationRecord, await invitedManager({ run, mailer }, second.associationId), {
      associationId: second.associationId,
      changes: { displayName: "Second Lakes" },
    });
    const manager = await invitedManager({ run, mailer }, first.associationId, "Sam Both");

    await run(inviteManager, STAFF, { associationId: second.associationId, email: manager.email });
    const token = invitationToken(mailer, manager.email);
    expect(await viewInvitation(database, token, clock.now())).toMatchObject({ existingLoginId: manager.id });
    expect(mailer.to(manager.email).at(-1)?.text).toContain("You already have a Mercurius HOA login");

    // A new account for the same address is refused, and so is another person.
    await expect(
      run(acceptManagerInvitation, { kind: "person", id: randomUUID(), name: "Sam Again" }, {
        associationId: second.associationId,
        token,
        newLogin: newLogin("Sam Again"),
      }),
    ).rejects.toThrow(/already has a login/);
    await expect(
      run(acceptManagerInvitation, { kind: "person", id: randomUUID(), name: "Someone Else" }, {
        associationId: second.associationId,
        token,
      }),
    ).rejects.toThrow(/Sign in with that login/);

    await run(acceptManagerInvitation, { kind: "person", id: manager.id, name: manager.name }, {
      associationId: second.associationId,
      token,
    });
    expect(await managedAssociations(database, manager.id)).toEqual(
      expect.arrayContaining([
        { id: first.associationId, name: "Test Lakes Homeowners' Association, Inc.", demo: false },
        { id: second.associationId, name: "Second Lakes", demo: false },
      ]),
    );
    expect((await listAuditEntries(database, second.associationId)).at(-1)).toMatchObject({
      command: "manager.accept_invitation",
      detail: { email: manager.email, newLogin: false },
    });
  });

  it("refuses a password shorter than 12 characters, and a blank name or CAM licence number", async () => {
    const { run, mailer } = setup();
    const { associationId } = await createTestAssociation(run);
    const email = uniqueEmail();
    await run(inviteManager, STAFF, { associationId, email });
    const token = invitationToken(mailer, email);
    const actor = { kind: "person" as const, id: randomUUID(), name: "X" };
    await expect(
      run(acceptManagerInvitation, actor, { associationId, token, newLogin: { ...newLogin(), password: "short" } }),
    ).rejects.toThrow(/at least 12 characters/);
    await expect(
      run(acceptManagerInvitation, actor, {
        associationId,
        token,
        newLogin: { name: " ", camLicenceNumber: "", password: PASSWORD },
      }),
    ).rejects.toThrow("Enter your name and your CAM licence number.");
  });
});

describe("Mercurius e-mail addresses (D-150, ADR-0001)", () => {
  it("are refused as Manager of a non-demo Association", async () => {
    const { run } = setup();
    const { associationId } = await createTestAssociation(run);
    await expect(
      run(inviteManager, STAFF, { associationId, email: "presenter@mercuriusmarketplace.com" }),
    ).rejects.toThrow(/only of a demo Association/);
    await expect(
      run(inviteManager, STAFF, { associationId, email: "presenter@sales.mercuriusmarketplace.com" }),
    ).rejects.toThrow(CommandRefused);
  });

  it("are allowed on a demo, and the invitation is really sent", async () => {
    const { run, mailer } = setup();
    const { associationId } = await createTestAssociation(run, { demo: true });
    const email = uniqueEmail("presenter", "mercuriusmarketplace.com");
    await run(inviteManager, STAFF, { associationId, email });
    const personId = randomUUID();
    await run(acceptManagerInvitation, { kind: "person", id: personId, name: "Presenter" }, {
      associationId,
      token: invitationToken(mailer, email),
      newLogin: newLogin("Presenter"),
    });
    expect(await managedAssociations(database, personId)).toMatchObject([{ id: associationId, demo: true }]);
    expect((await listEmailCopies(database, associationId)).at(-1)?.status).toBe("Sent");
  });
});

describe("shared Mercurius mailboxes (D-292)", () => {
  it("are refused as a Manager even of a demo, and nothing is sent", async () => {
    const { run, mailer } = setup();
    const { associationId } = await createTestAssociation(run, { demo: true });
    for (const email of ["referrals@mercuriusmarketplace.com", "help@mercuriusmarketplace.com"]) {
      await expect(run(inviteManager, STAFF, { associationId, email })).rejects.toThrow(/shared Mercurius mailbox.*D-292/);
      expect(mailer.to(email)).toEqual([]);
    }
  });
});

describe("demo e-mail (D-151)", () => {
  it("keeps messages to fictional people as not sent, and sends to real Managers", async () => {
    const { run, mailer, clock } = setup();
    const { associationId } = await createTestAssociation(run, { demo: true });
    const fictional = uniqueEmail("dana", "bayline.example.com");
    const real = uniqueEmail("presenter");

    await run(inviteManager, STAFF, { associationId, email: fictional });
    clock.advance(60_000);
    await run(inviteManager, STAFF, { associationId, email: real });

    expect(mailer.to(fictional)).toEqual([]);
    expect(mailer.to(real)).toHaveLength(1);
    expect((await listEmailCopies(database, associationId)).map((m) => [m.recipients[0], m.status])).toEqual([
      [fictional, NOT_SENT_DEMONSTRATION],
      [real, "Sent"],
    ]);
  });
});

describe("a fictional demo Manager (D-150)", () => {
  it("holds the Manager role on a demo but can never sign in", async () => {
    const { run, ...services } = setup();
    const { associationId } = await createTestAssociation(run, { demo: true });
    const personId = randomUUID();
    const email = uniqueEmail("dana", "bayline.example.com");
    await run(addFictionalManager, STAFF, { associationId, personId, name: "Dana Whitfield", email });

    expect(await managedAssociations(database, personId)).toMatchObject([{ id: associationId }]);
    await run(editAssociationRecord, { kind: "manager", id: personId, name: "Dana Whitfield" }, {
      associationId,
      changes: { displayName: "Demo Lakes" },
    });

    const outcome = await signIn(services, { headers: new Headers(), source: randomUUID() }, {
      email,
      password: PASSWORD,
    });
    expect(outcome.kind).toBe("refused");

    // An invitation can't turn her into a login either.
    const other = await createTestAssociation(run, { demo: true });
    await expect(run(inviteManager, STAFF, { associationId: other.associationId, email })).rejects.toThrow(
      /fictional demo person/,
    );
  });

  it("is refused on a non-demo Association", async () => {
    const { run } = setup();
    const { associationId } = await createTestAssociation(run);
    await expect(
      run(addFictionalManager, STAFF, {
        associationId,
        personId: randomUUID(),
        name: "Dana Whitfield",
        email: uniqueEmail("dana", "example.com"),
      }),
    ).rejects.toThrow(/Only a demo Association/);
  });
});
