import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it, vi } from "vitest";

import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { siteOrigin } from "@/server/env";
import { yourDetails } from "@/server/owner-area/access";
import { acknowledgeBanner, revokeOwnEmailConsent } from "@/server/owner-area/commands";
import { acceptOwnerInvitation, inviteOwner, ownerAreaAccessForOwner, viewOwnerInvitation } from "@/server/owner-area/invitations";
import {
  acceptAsExistingOwnerLogin,
  acceptAsNewOwnerLogin,
  ownerAreaVisitor,
  signInToOwnerArea,
  verifyOwnerAreaSecondFactor,
} from "@/server/owner-area/sign-in";
import { acceptAsNewLogin, withCookies } from "@/server/people/accept";
import { createPeopleAuth } from "@/server/people/auth";
import { inviteManager } from "@/server/people/invitations";
import { completeEnrolment, signedInPerson, type Request } from "@/server/people/sign-in";
import { addOwnerToParcel, applyRosterUpload, removeOwnerFromParcel } from "@/server/roster/commands";
import { getRoster, getRosterOwner } from "@/server/roster/queries";
import { ROSTER_TEMPLATE } from "@/server/roster/roster-csv";
import { setupKeyFromUri, totpCode } from "../support/totp";
import {
  createTestAssociation,
  invitationToken,
  invitedManager,
  PASSWORD,
  STAFF,
  testServices,
  uniqueEmail,
} from "./support";

// Every sign-in checks a scrypt password hash, so these take longer than most.
vi.setConfig({ testTimeout: 60_000 });

const database = createDatabase();
afterAll(() => database.close());

/** A browser: one place on the network, holding the cookies it has been given. */
function browser(): Request {
  return { headers: new Headers(), source: `203.0.113.${Math.floor(Math.random() * 250)}-${randomUUID()}` };
}

function keep(request: Request, outcome: object): Request {
  return "cookies" in outcome && outcome.cookies instanceof Headers ? withCookies(request, outcome.cookies) : request;
}

const ADA_NOTICE_EMAIL = "ada.notice@test.invalid";
const ADA_TELEPHONE = "(239) 555-0111";
const P1 = "99-45-24-01-00001.0010";
const P2 = "99-45-24-01-00001.0020";
const P3 = "99-45-24-01-00001.0030";
const P4 = "99-45-24-01-00001.0040";

/** Ada owns two Parcels; Sandpiper is an LLC with a representative; Grace and Lin own one each. */
function rosterCsv(): string {
  const quote = (cell: string) => (/[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
  const rows = [
    [P1, "1 Egret Run", "Ada Lovelace", "1 Egret Run", "", "", ADA_NOTICE_EMAIL, "2026-01-22", "Signed consent form", ADA_TELEPHONE],
    [P2, "5 Egret Run", "Ada Lovelace", "1 Egret Run"],
    [P3, "9 Egret Run", "Sandpiper Holdings LLC", "PO Box 9, Fort Myers", "Daniel Price", "Managing member"],
    [P4, "13 Egret Run", "Grace Hopper", "13 Egret Run"],
    ["99-45-24-01-00001.0050", "17 Egret Run", "Lin Existing", "17 Egret Run"],
  ];
  const lines = rows.map((cells) => [...cells, ...Array(10 - cells.length).fill("")].map(quote).join(","));
  return [ROSTER_TEMPLATE.trim(), ...lines].join("\r\n");
}

/** A launched Association with the Roster above, its Manager, and Owner Area services. */
async function launchedAssociation({ launch = true } = {}) {
  const clock = new FakeClock(new Date());
  const services = testServices({ database, clock, surface: "site" });
  const { associationId, subdomain } = await createTestAssociation(services.run);
  const manager = await invitedManager(services, associationId);
  await services.run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Lakeside Management", firmPhone: "(239) 555-0199" },
  });
  await services.run(applyRosterUpload, manager, { associationId, csv: rosterCsv() });
  if (launch) await services.run(launchSite, manager, { associationId, authorisingDirector: "A Director" });

  const roster = await getRoster(database, associationId);
  const ownerId = (name: string) => roster.owners.find((o) => o.name === name)!.id;
  const parcelId = (id: string) => roster.parcels.find((p) => p.parcelId === id)!.id;
  return { clock, services, associationId, subdomain, manager, ownerId, parcelId };
}

type Setup = Awaited<ReturnType<typeof launchedAssociation>>;

/** Invites a person on the Roster, accepts with a new login and signs in on the Association's address. */
async function signedInOwner(setup: Setup, person: { ownerId: string } | { representativeId: string }) {
  const { services, associationId, manager } = setup;
  const email = uniqueEmail("owner");
  await services.run(inviteOwner, manager, { associationId, person, email });
  const token = invitationToken(services.mailer, email);
  const view = (await viewOwnerInvitation(database, associationId, token, services.clock.now()))!;
  expect(await acceptAsNewOwnerLogin(services, browser(), associationId, { token, statement: view.statement, password: PASSWORD })).toEqual({
    kind: "accepted",
    email,
  });
  const request = browser();
  const signedIn = await signInToOwnerArea(services, request, associationId, { email, password: PASSWORD });
  expect(signedIn.kind).toBe("signed-in");
  return { email, token, view, request: keep(request, signedIn) };
}

describe("inviting a Parcel Owner and signing in to the Owner Area", () => {
  it("records the written request on acceptance, then signs in on the Association's own address", async () => {
    const setup = await launchedAssociation();
    const { services, associationId, subdomain, manager, ownerId } = setup;
    const email = uniqueEmail("ada");

    await services.run(inviteOwner, manager, { associationId, person: { ownerId: ownerId("Ada Lovelace") }, email });
    const [message] = services.mailer.to(email);
    expect(message?.subject).toBe("Your invitation to the Test Lakes Owner Area");
    const token = invitationToken(services.mailer, email);
    expect(services.mailer.linksTo(email)).toContain(`${siteOrigin(subdomain)}/invitation/${token}`);

    // The Manager sees the invitation beside the Roster; no login yet.
    expect(await ownerAreaAccessForOwner(database, associationId, ownerId("Ada Lovelace"), services.clock.now())).toMatchObject([
      { name: "Ada Lovelace", login: null, invitation: { email, status: "open" }, ineligible: null },
    ]);

    const view = (await viewOwnerInvitation(database, associationId, token, services.clock.now()))!;
    expect(view).toMatchObject({ email, status: "open", name: "Ada Lovelace", onBehalfOf: null, existingLoginId: null });
    expect(view.statement).toBe(`I own Parcels ${P1} and ${P2} and request access to the Test Lakes Owner Area.`);

    // Not ticked, or ticked against a statement the Roster no longer matches: refused.
    const request = browser();
    expect(await acceptAsNewOwnerLogin(services, request, associationId, { token, statement: null, password: PASSWORD })).toMatchObject({
      kind: "refused",
      message: "Tick the statement to confirm that you own the Parcel and request access.",
    });
    expect(
      await acceptAsNewOwnerLogin(services, request, associationId, { token, statement: "I own it.", password: PASSWORD }),
    ).toMatchObject({ kind: "refused", message: expect.stringContaining("The Roster changed") });

    expect(
      await acceptAsNewOwnerLogin(services, request, associationId, { token, statement: view.statement, password: PASSWORD }),
    ).toEqual({ kind: "accepted", email });

    // The grant keeps the statement as shown, with the invitation it came from (D-057).
    const grant = await database.inAssociation(associationId, (tx) =>
      tx.selectFrom("ownerAccess").selectAll().where("rosterOwnerId", "=", ownerId("Ada Lovelace")).executeTakeFirstOrThrow(),
    );
    expect(grant.ownershipStatement).toBe(view.statement);
    expect(grant.invitationId).not.toBeNull();

    // The link works once.
    expect(
      await acceptAsNewOwnerLogin(services, browser(), associationId, { token, statement: view.statement, password: PASSWORD }),
    ).toMatchObject({ kind: "refused", message: "This invitation has already been accepted. Sign in instead." });

    // Two-factor is optional for owners: password alone signs in (D-126).
    let owner = browser();
    const signedIn = await signInToOwnerArea(services, owner, associationId, { email, password: PASSWORD });
    expect(signedIn.kind).toBe("signed-in");
    owner = keep(owner, signedIn);
    const visitor = await ownerAreaVisitor(services, associationId, owner.headers);
    expect(visitor).toMatchObject({
      kind: "owner",
      person: { email, twoFactorEnabled: false },
      identities: [{ name: "Ada Lovelace", onBehalfOf: null, bannerAcknowledged: false }],
    });

    // The session cookie is the site's: the Workspace doesn't accept it (D-119).
    expect(signedIn.kind === "signed-in" && signedIn.cookies.getSetCookie().join("\n")).toMatch(/^hoa-site-session=/m);
    const workspaceAuth = createPeopleAuth({ database, mailer: services.mailer, clock: services.clock });
    expect(await signedInPerson({ ...services, auth: workspaceAuth }, owner.headers)).toBeNull();

    // The one-time banner, until acknowledged (D-062).
    const actor = { kind: "person" as const, id: visitor.kind === "owner" ? visitor.person.id : "", name: "Ada Lovelace" };
    await services.run(acknowledgeBanner, actor, { associationId });
    expect(await ownerAreaVisitor(services, associationId, owner.headers)).toMatchObject({
      identities: [{ bannerAcknowledged: true }],
    });

    // The Manager now sees the login's e-mail beside the Roster's.
    expect(await ownerAreaAccessForOwner(database, associationId, ownerId("Ada Lovelace"), services.clock.now())).toMatchObject([
      { login: { email, active: true }, invitation: { status: "accepted" } },
    ]);

    // The audit log names the person, never the invitation address or a Roster contact (D-061).
    const audit = (await listAuditEntries(database, associationId)).filter((e) => e.command.startsWith("owner_area."));
    expect(audit.map((e) => e.command).sort()).toEqual([
      "owner_area.accept_invitation",
      "owner_area.acknowledge_banner",
      "owner_area.invite",
    ]);
    expect(JSON.stringify(audit)).not.toContain(email);
    expect(JSON.stringify(audit)).not.toContain(ADA_NOTICE_EMAIL);
  });

  it("ends access on the next request once the owner holds no Parcel, and follows the Roster back", async () => {
    const setup = await launchedAssociation();
    const { services, associationId, manager, ownerId, parcelId } = setup;
    const { email, request } = await signedInOwner(setup, { ownerId: ownerId("Grace Hopper") });
    expect((await ownerAreaVisitor(services, associationId, request.headers)).kind).toBe("owner");

    await services.run(removeOwnerFromParcel, manager, {
      associationId,
      parcelId: parcelId(P4),
      ownerId: ownerId("Grace Hopper"),
      confirmLossOfAccess: true,
    });

    // The same session, on its next request: no access. Nothing was stored to say so.
    expect(await ownerAreaVisitor(services, associationId, request.headers)).toMatchObject({
      kind: "no-access",
      person: { email },
    });
    expect(await signInToOwnerArea(services, browser(), associationId, { email, password: PASSWORD })).toEqual({
      kind: "no-access",
    });
    expect(await ownerAreaAccessForOwner(database, associationId, ownerId("Grace Hopper"), services.clock.now())).toMatchObject([
      { login: { email, active: false }, ineligible: "no_parcel" },
    ]);

    // Access follows the Roster: put back on the Parcel, the same login works again.
    await services.run(addOwnerToParcel, manager, {
      associationId,
      parcelId: parcelId(P4),
      owner: { ownerId: ownerId("Grace Hopper") },
    });
    expect((await ownerAreaVisitor(services, associationId, request.headers)).kind).toBe("owner");
  });

  it("refuses Owner Area access to a login with no recorded request, even one named on the Roster", async () => {
    const setup = await launchedAssociation();
    const { services, associationId } = setup;
    // A Manager whose name matches an owner, but who never made a request.
    const grace = await invitedManager(services, associationId, "Grace Hopper");

    const request = browser();
    expect(await signInToOwnerArea(services, request, associationId, { email: grace.email, password: PASSWORD })).toEqual({
      kind: "no-access",
    });
    // Signed out again: the refusal leaves no session behind.
    expect(await ownerAreaVisitor(services, associationId, request.headers)).toEqual({ kind: "signed-out" });

    // Kept signed in on the way to an invitation, they still have no access.
    const kept = await signInToOwnerArea(
      services,
      request,
      associationId,
      { email: grace.email, password: PASSWORD },
      { keepWithoutAccess: true },
    );
    expect(kept.kind).toBe("signed-in");
    expect(await ownerAreaVisitor(services, associationId, keep(request, kept).headers)).toMatchObject({ kind: "no-access" });

    // Nor can a grant be written without its request: the database refuses it.
    await expect(
      database.inAssociation(associationId, (tx) =>
        tx
          .insertInto("ownerAccess")
          .values({ associationId, personId: grace.id, rosterOwnerId: setup.ownerId("Grace Hopper"), grantedAt: new Date() })
          .execute(),
      ),
    ).rejects.toThrow(/owner_access_has_recorded_request/);
  });

  it("invites an entity's representative, not the entity, and shows them the entity's Parcels", async () => {
    const setup = await launchedAssociation();
    const { services, associationId, manager, ownerId } = setup;
    const sandpiper = ownerId("Sandpiper Holdings LLC");

    await expect(
      services.run(inviteOwner, manager, { associationId, person: { ownerId: sandpiper }, email: uniqueEmail() }),
    ).rejects.toThrow("Sandpiper Holdings LLC is an entity. Invite one of its representatives; each has their own login (D-059).");

    const representativeId = (await getRosterOwner(database, associationId, sandpiper))!.representatives[0]!.id;
    const { view, request } = await signedInOwner(setup, { representativeId });
    expect(view.statement).toBe(
      `I act for Sandpiper Holdings LLC (Managing member), which owns Parcel ${P3}, and request access to the Test Lakes Owner Area on its behalf.`,
    );
    const visitor = await ownerAreaVisitor(services, associationId, request.headers);
    expect(visitor).toMatchObject({
      kind: "owner",
      identities: [{ name: "Daniel Price", onBehalfOf: { name: "Sandpiper Holdings LLC", basis: "Managing member" } }],
    });
    expect(await yourDetails(database, associationId, visitor.kind === "owner" ? visitor.person.id : "")).toEqual([
      {
        ownerId: sandpiper,
        name: "Daniel Price",
        onBehalfOf: { name: "Sandpiper Holdings LLC", basis: "Managing member" },
        parcels: [{ parcelId: P3, propertyAddress: "9 Egret Run" }],
        mailingAddress: "PO Box 9, Fort Myers",
        emailConsentOnFile: false,
      },
    ]);
  });

  it("shows Your details without the Roster's e-mail or telephone, and lets the owner revoke consent", async () => {
    const setup = await launchedAssociation();
    const { services, associationId, ownerId } = setup;
    const { request } = await signedInOwner(setup, { ownerId: ownerId("Ada Lovelace") });
    const visitor = await ownerAreaVisitor(services, associationId, request.headers);
    if (visitor.kind !== "owner") throw new Error("Ada should have access.");
    const actor = { kind: "person" as const, id: visitor.person.id, name: visitor.person.name };

    const details = await yourDetails(database, associationId, actor.id);
    expect(details).toEqual([
      {
        ownerId: ownerId("Ada Lovelace"),
        name: "Ada Lovelace",
        onBehalfOf: null,
        parcels: [
          { parcelId: P1, propertyAddress: "1 Egret Run" },
          { parcelId: P2, propertyAddress: "5 Egret Run" },
        ],
        mailingAddress: "1 Egret Run",
        emailConsentOnFile: true,
      },
    ]);
    // L-22: not even the owner's own.
    expect(JSON.stringify(details)).not.toContain(ADA_NOTICE_EMAIL);
    expect(JSON.stringify(details)).not.toContain(ADA_TELEPHONE);

    // Only their own consent.
    await expect(
      services.run(revokeOwnEmailConsent, actor, { associationId, ownerId: ownerId("Grace Hopper") }),
    ).rejects.toThrow("You can revoke consent only for yourself.");

    await services.run(revokeOwnEmailConsent, actor, { associationId, ownerId: ownerId("Ada Lovelace") });
    expect((await yourDetails(database, associationId, actor.id))[0]?.emailConsentOnFile).toBe(false);
    // As in ticket 12: the address is deleted, the dates kept.
    expect((await getRosterOwner(database, associationId, ownerId("Ada Lovelace")))?.emailConsent).toEqual({
      state: "revoked",
      consentedOn: "2026-01-22",
      consentSource: "Signed consent form",
      revokedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      revocationSource: "Revoked by the owner in the Owner Area",
    });
  });

  it("lets a login the address already has accept by signing in on the site, with its second factor", async () => {
    const clock = new FakeClock(new Date());
    const workspace = testServices({ database, clock });
    const setup = await launchedAssociation();
    const { services, associationId, manager, ownerId } = setup;

    // Lin is a Manager elsewhere, with an authenticator, and owns a Parcel here.
    const { associationId: elsewhere } = await createTestAssociation(workspace.run);
    const email = uniqueEmail("lin");
    await workspace.run(inviteManager, STAFF, { associationId: elsewhere, email });
    const accepted = await acceptAsNewLogin(workspace, browser(), {
      token: invitationToken(workspace.mailer, email),
      name: "Lin Existing",
      camLicenceNumber: "CAM 1",
      password: PASSWORD,
    });
    if (accepted.kind !== "enrolling") throw new Error("Lin should be enrolling.");
    const setupKey = setupKeyFromUri(accepted.enrolment.totpUri);
    expect(
      (await completeEnrolment(workspace, withCookies(browser(), accepted.cookies), { code: totpCode(setupKey) })).kind,
    ).toBe("enrolled");

    await services.run(inviteOwner, manager, { associationId, person: { ownerId: ownerId("Lin Existing") }, email });
    expect(services.mailer.to(email).at(-1)?.text).toContain("You already have a Mercurius HOA login with this address.");
    const token = invitationToken(services.mailer, email);
    const view = (await viewOwnerInvitation(database, associationId, token, services.clock.now()))!;
    expect(view.existingLoginId).not.toBeNull();

    // An existing login can't be replaced by a new one.
    expect(
      await acceptAsNewOwnerLogin(services, browser(), associationId, { token, statement: view.statement, password: PASSWORD }),
    ).toMatchObject({ kind: "refused", message: `${email} already has a login. Sign in to accept.` });

    // Signing in on the site asks for the code; kept signed in to accept.
    let request = browser();
    const first = await signInToOwnerArea(services, request, associationId, { email, password: PASSWORD }, { keepWithoutAccess: true });
    expect(first.kind).toBe("second-factor");
    request = keep(request, first);
    const second = await verifyOwnerAreaSecondFactor(
      services,
      request,
      associationId,
      { code: totpCode(setupKey) },
      { keepWithoutAccess: true },
    );
    expect(second.kind).toBe("signed-in");
    request = keep(request, second);
    const visitor = await ownerAreaVisitor(services, associationId, request.headers);
    if (visitor.kind !== "no-access") throw new Error("Lin has no access before accepting.");

    expect(
      await acceptAsExistingOwnerLogin(services, request, associationId, visitor.person, { token, statement: view.statement }),
    ).toEqual({ kind: "accepted" });
    expect(await ownerAreaVisitor(services, associationId, request.headers)).toMatchObject({
      kind: "owner",
      person: { email, twoFactorEnabled: true },
      identities: [{ name: "Lin Existing" }],
    });
  });

  it("refuses an invitation before the website is live, to an owner holding nothing, or to one who has a login", async () => {
    const notLive = await launchedAssociation({ launch: false });
    await expect(
      notLive.services.run(inviteOwner, notLive.manager, {
        associationId: notLive.associationId,
        person: { ownerId: notLive.ownerId("Ada Lovelace") },
        email: uniqueEmail(),
      }),
    ).rejects.toThrow("The website isn't live, and the invitation link opens on it. Launch the website, then invite owners.");

    const setup = await launchedAssociation();
    const { services, associationId, manager, ownerId, parcelId } = setup;
    await signedInOwner(setup, { ownerId: ownerId("Grace Hopper") });
    await expect(
      services.run(inviteOwner, manager, { associationId, person: { ownerId: ownerId("Grace Hopper") }, email: uniqueEmail() }),
    ).rejects.toThrow("Grace Hopper already has an Owner Area login.");

    await services.run(removeOwnerFromParcel, manager, {
      associationId,
      parcelId: parcelId(P1),
      ownerId: ownerId("Ada Lovelace"),
      confirmLossOfAccess: true,
    });
    await services.run(removeOwnerFromParcel, manager, {
      associationId,
      parcelId: parcelId(P2),
      ownerId: ownerId("Ada Lovelace"),
      confirmLossOfAccess: true,
    });
    await expect(
      services.run(inviteOwner, manager, { associationId, person: { ownerId: ownerId("Ada Lovelace") }, email: uniqueEmail() }),
    ).rejects.toThrow("Ada Lovelace holds no Parcel on the Roster, so can't have Owner Area access.");
  });

  it("accepts only the newest invitation, before it expires, and keeps fictional logins to demos", async () => {
    const setup = await launchedAssociation();
    const { services, associationId, manager, ownerId, clock } = setup;
    const person = { ownerId: ownerId("Ada Lovelace") };
    const first = uniqueEmail();
    const second = uniqueEmail();
    await services.run(inviteOwner, manager, { associationId, person, email: first });
    await services.run(inviteOwner, manager, { associationId, person, email: second });
    const firstView = (await viewOwnerInvitation(database, associationId, invitationToken(services.mailer, first), clock.now()))!;
    expect(firstView.status).toBe("replaced");

    const token = invitationToken(services.mailer, second);
    const view = (await viewOwnerInvitation(database, associationId, token, clock.now()))!;
    await expect(
      services.run(
        acceptOwnerInvitation,
        { kind: "person", id: randomUUID(), name: "Ada Lovelace" },
        { associationId, token, statement: view.statement, newLogin: { kind: "fictional" } },
      ),
    ).rejects.toThrow(CommandRefused);

    clock.set(new Date(clock.now().getTime() + 8 * 24 * 60 * 60 * 1000));
    expect(
      await acceptAsNewOwnerLogin(services, browser(), associationId, { token, statement: view.statement, password: PASSWORD }),
    ).toMatchObject({ kind: "refused", message: "This invitation has expired. Ask the management office to send a new one." });
  });
});
