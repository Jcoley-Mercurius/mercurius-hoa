import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";

import { getAssociationRecord, listMercuriusActivity } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { databaseUrl, staffOrigin } from "@/server/env";
import { listEmailCopies, ONE_TIME_LINK_PLACEHOLDER } from "@/server/mail/outbox";
import { MemoryTransport } from "@/server/mail/transport";
import { acceptAsNewLogin, withCookies } from "@/server/people/accept";
import { inviteManager, managedAssociations } from "@/server/people/invitations";
import {
  beginEnrolment,
  completeEnrolment,
  requestPasswordReset,
  resetPassword,
  signedInPerson,
  signIn,
  verifySecondFactor,
  type Request,
} from "@/server/people/sign-in";
import { FREE_FAILURES } from "@/server/people/throttle";
import {
  consoleResendRefusal,
  createAssociationWithManager,
  getAssociationSetup,
  listAssociationSetups,
  resendManagerInvitationFromConsole,
} from "@/server/staff-console/associations";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { addStaffLogin, NOT_FIRST_STAFF_LOGIN, staffLoginProblem } from "@/server/staff-console/logins";
import {
  createStaffServices,
  requestStaffPasswordReset,
  signedInStaff,
  signInStaff,
  type StaffServices,
} from "@/server/staff-console/services";
import { listStaffMembers, resetStaffSecondFactor } from "@/server/staff-console/staff-members";
import { setupKeyFromUri, totpCode } from "../support/totp";
import {
  createTestAssociation,
  invitationToken,
  invitedManager,
  PASSWORD,
  STAFF,
  testServices,
  uniqueEmail,
  uniqueSubdomain,
} from "./support";

/**
 * Ticket 30: Mercurius Staff sign in to the Staff Console with their own logins
 * and set up Associations through the Staff Console's database role (D-063,
 * D-114, D-121, D-126). The database tests prove the role's boundary; these
 * drive the Staff Console's own functions.
 */

vi.setConfig({ testTimeout: 60_000 });

const database = createDatabase();
const staffDatabase = createStaffConsoleDatabase();
afterAll(async () => {
  await database.close();
  await staffDatabase.close();
});

function browser(): Request {
  return { headers: new Headers(), source: `203.0.113.${Math.floor(Math.random() * 250)}-${randomUUID()}` };
}

function keep(request: Request, outcome: object): Request {
  return "cookies" in outcome && outcome.cookies instanceof Headers ? withCookies(request, outcome.cookies) : request;
}

function staffServices(clock = new FakeClock(new Date())): StaffServices & { mailer: MemoryTransport } {
  const mailer = new MemoryTransport();
  return { ...createStaffServices({ database: staffDatabase, clock, mailer }), mailer };
}

const staffEmail = () => uniqueEmail("staff", "mercuriusmarketplace.com");

/** A staff login made by the operator's script, signed in and enrolled as at a first sign-in. */
async function enrolledStaff(services: StaffServices, name = "Sam Staff") {
  const email = staffEmail();
  const id = await addStaffLogin({ name, email, password: PASSWORD });
  let request = browser();

  const first = await signInStaff(services, request, { email, password: PASSWORD });
  expect(first.kind).toBe("enrol");
  request = keep(request, first);
  // Signed in, but not yet enrolled: the Staff Console shows only enrolment.
  expect(await signedInStaff(services, request.headers)).toMatchObject({ id, email, twoFactorEnabled: false });

  const enrolling = await beginEnrolment(services, request, { password: PASSWORD });
  if (enrolling.kind !== "enrolling") throw new Error(`Not enrolling: ${JSON.stringify(enrolling)}`);
  expect(enrolling.enrolment.totpUri).toContain("Mercurius%20HOA%20Staff");
  const setupKey = setupKeyFromUri(enrolling.enrolment.totpUri);
  request = keep(request, enrolling);
  const enrolled = await completeEnrolment(services, request, { code: totpCode(setupKey) });
  expect(enrolled.kind).toBe("enrolled");
  request = keep(request, enrolled);

  const staff = await signedInStaff(services, request.headers);
  expect(staff).toMatchObject({ id, name, email, twoFactorEnabled: true });
  return { staff: staff!, email, setupKey, request };
}

describe("staff logins (D-126)", () => {
  it("sign in on the Staff Console with a password and a code, in the Staff Console's own cookie", async () => {
    const services = staffServices();
    const { email, setupKey } = await enrolledStaff(services);

    let request = browser();
    const first = await signInStaff(services, request, { email, password: PASSWORD });
    expect(first.kind).toBe("second-factor");
    request = keep(request, first);
    expect(await signedInStaff(services, request.headers)).toBeNull();

    const second = await verifySecondFactor(services, request, { code: totpCode(setupKey) });
    expect(second.kind).toBe("signed-in");
    request = keep(request, second);
    expect(await signedInStaff(services, request.headers)).toMatchObject({ email, twoFactorEnabled: true });
    expect(request.headers.get("cookie")).toMatch(/(^|; )hoa-staff-session=/);
  });

  it("fail on app. and on an Association's address, and a staff session is no session there", async () => {
    const services = staffServices();
    const { email, request } = await enrolledStaff(services);
    const clock = new FakeClock(new Date());

    for (const surface of ["workspace", "site"] as const) {
      const people = testServices({ database, clock, surface });
      const outcome = await signIn(people, browser(), { email, password: PASSWORD });
      expect(outcome).toMatchObject({ kind: "refused", message: "That e-mail address and password don't match a login." });

      // The staff session's token, presented in this address's own cookie, opens nothing.
      const token = /hoa-staff-session=([^;]+)/.exec(request.headers.get("cookie") ?? "")![1]!;
      const headers = new Headers({ cookie: `hoa-${surface}-session=${token}` });
      expect(await signedInPerson(people, headers)).toBeNull();
    }
  });

  it("are made only for a Mercurius address", async () => {
    expect(staffLoginProblem({ name: "Pat", email: "pat@bayline.example.com", password: PASSWORD })).toBe(
      "A staff login needs a Mercurius e-mail address (D-126).",
    );
    await expect(addStaffLogin({ name: "Pat", email: "pat@test.invalid", password: PASSWORD })).rejects.toThrow(
      "Mercurius e-mail address",
    );
  });

  it("are made by the operator's script only while no staff member can sign in (D-247)", async () => {
    await addStaffLogin({ name: "First", email: staffEmail(), password: PASSWORD }); // someone can sign in now
    const email = staffEmail();
    await expect(addStaffLogin({ name: "Second", email, password: PASSWORD }, { onlyFirst: true })).rejects.toThrow(
      NOT_FIRST_STAFF_LOGIN,
    );
    const client = new pg.Client({ connectionString: databaseUrl() });
    await client.connect();
    try {
      const { rows } = await client.query(`select 1 from staff."user" where email = $1`, [email]);
      expect(rows).toEqual([]);
    } finally {
      await client.end();
    }
  });

  it("make the operator's script wait for a bootstrap in progress before it counts", async () => {
    // Another transaction holds the lock a bootstrap takes. The script must queue
    // behind it, not count while that transaction may still add a login. (This
    // database already has usable logins, so once it may count, it refuses.)
    const first = new pg.Client({ connectionString: databaseUrl() });
    await first.connect();
    const email = staffEmail();
    try {
      await first.query("begin");
      await first.query('lock table staff."user" in share row exclusive mode');
      let settled = false;
      const second = addStaffLogin({ name: "Second", email, password: PASSWORD }, { onlyFirst: true }).finally(() => {
        settled = true;
      });
      second.catch(() => undefined);
      // It hashes its password, then queues for the lock: it can't count while
      // the other may still add a login.
      const watcher = new pg.Client({ connectionString: databaseUrl() });
      await watcher.connect();
      try {
        for (let waited = 0; ; waited += 100) {
          const { rows } = await watcher.query<{ n: number }>(
            `select count(*)::int as n from pg_locks l
             where l.relation = 'staff."user"'::regclass and not l.granted`,
          );
          if (rows[0]!.n > 0) break;
          if (waited > 30_000) throw new Error("The script never queued for the lock.");
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      } finally {
        await watcher.end();
      }
      expect(settled).toBe(false);
      await first.query("commit");
      await expect(second).rejects.toThrow(NOT_FIRST_STAFF_LOGIN);
    } finally {
      await first.query("rollback").catch(() => undefined);
      await first.end();
    }
  });

  it("refuse a non-Mercurius address as a wrong password", async () => {
    const services = staffServices();
    const outcome = await signInStaff(services, browser(), { email: "someone@test.invalid", password: PASSWORD });
    expect(outcome).toMatchObject({ kind: "refused", message: "That e-mail address and password don't match a login." });
  });

  it("can never be given a Manager role", async () => {
    const services = staffServices();
    const { email } = await enrolledStaff(services);
    const people = testServices({ database, clock: new FakeClock(new Date()) });
    const { associationId } = await createTestAssociation(people.run);

    await expect(people.run(inviteManager, STAFF, { associationId, email })).rejects.toThrow(
      "A Mercurius e-mail address can be a Manager only of a demo Association (ADR-0001).",
    );
  });
});

describe("resetting a staff member's second factor (D-126)", () => {
  it("is done only by another staff member, signs them out and has them enrol again", async () => {
    const services = staffServices();
    const sam = await enrolledStaff(services, "Sam Staff");
    const riley = await enrolledStaff(services, "Riley Staff");

    await expect(resetStaffSecondFactor(services, riley.staff, riley.staff.id)).rejects.toThrow(
      "You can't reset your own second factor. Ask another staff member.",
    );

    await resetStaffSecondFactor(services, sam.staff, riley.staff.id);
    expect(await signedInStaff(services, riley.request.headers)).toBeNull();
    expect((await listStaffMembers(services)).find((m) => m.id === riley.staff.id)).toMatchObject({
      twoFactorEnabled: false,
    });

    const again = await signInStaff(services, browser(), { email: riley.email, password: PASSWORD });
    expect(again.kind).toBe("enrol");
  });
});

/** Runs one statement as the database owner, for a state no app role can reach. */
async function asOwner(text: string, values: unknown[]): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    await client.query(text, values);
  } finally {
    await client.end();
  }
}

/** The token in the latest reset link e-mailed to an address, and the link itself. */
function resetLink(mailer: MemoryTransport, email: string): { link: string; token: string } {
  const link = mailer.linksTo(email).find((url) => url.includes("/reset-password/"));
  if (!link) throw new Error(`No reset link was e-mailed to ${email}.`);
  return { link, token: link.slice(link.lastIndexOf("/") + 1) };
}

describe("a staff member's forgotten password (D-246)", () => {
  it("is reset by a one-time link to the Staff Console, keeping the copy without it", async () => {
    const services = staffServices();
    const { staff, email, setupKey, request: earlier } = await enrolledStaff(services);

    expect(await requestStaffPasswordReset(services, browser(), { email: email.toUpperCase() })).toEqual({
      kind: "requested",
    });
    expect(services.mailer.to(email)).toHaveLength(1);
    const { link, token } = resetLink(services.mailer, email);
    expect(new URL(link).origin).toBe(new URL(staffOrigin()).origin);

    const copy = (await listEmailCopies(database, null)).find((m) => m.recipients[0] === email);
    expect(copy).toMatchObject({ kind: "staff_password_reset", status: "Sent" });
    expect(copy?.body).toContain(ONE_TIME_LINK_PLACEHOLDER);
    expect(copy?.body).not.toContain(token);

    const newPassword = "a brand new staff passphrase";
    expect(await resetPassword(services, browser(), { token, newPassword })).toEqual({ kind: "reset" });
    // Once only.
    expect(await resetPassword(services, browser(), { token, newPassword: "yet another passphrase" })).toMatchObject({
      kind: "refused",
      message: "This reset link has expired or been used. Ask for a new one.",
    });

    // The reset ended the session the staff member already had.
    expect(await signedInStaff(services, earlier.headers)).toBeNull();

    expect((await signInStaff(services, browser(), { email, password: PASSWORD })).kind).toBe("refused");
    let request = browser();
    const first = await signInStaff(services, request, { email, password: newPassword });
    // The authenticator still guards the login.
    expect(first.kind).toBe("second-factor");
    request = keep(request, first);
    expect(await signedInStaff(services, request.headers)).toBeNull();
    request = keep(request, await verifySecondFactor(services, request, { code: totpCode(setupKey) }));
    expect(await signedInStaff(services, request.headers)).toMatchObject({ id: staff.id, twoFactorEnabled: true });
  });

  it("refuses a link after an hour", async () => {
    const services = staffServices();
    const { staff, email } = await enrolledStaff(services);
    await requestStaffPasswordReset(services, browser(), { email });
    const { token } = resetLink(services.mailer, email);

    await asOwner(
      `update staff.verification set expires_at = now() - interval '1 second'
       where value = $1 and identifier like 'reset-password:%'`,
      [staff.id],
    );
    expect(await resetPassword(services, browser(), { token, newPassword: "a brand new staff passphrase" })).toMatchObject({
      kind: "refused",
      message: "This reset link has expired or been used. Ask for a new one.",
    });
    expect((await signInStaff(services, browser(), { email, password: PASSWORD })).kind).toBe("second-factor");
  });

  it("sends nothing to an unknown, non-Mercurius or disabled address, answering the same way", async () => {
    const services = staffServices();
    const unknown = staffEmail();
    const outsider = "someone@test.invalid";
    const disabled = staffEmail();
    const disabledId = await addStaffLogin({ name: "Removed Staff", email: disabled, password: PASSWORD });
    await asOwner(`update staff."user" set sign_in_disabled = true where id = $1`, [disabledId]);

    for (const email of [unknown, outsider, disabled]) {
      expect(await requestStaffPasswordReset(services, browser(), { email })).toEqual({ kind: "requested" });
      expect(services.mailer.to(email)).toEqual([]);
    }
    const copies = await listEmailCopies(database, null);
    expect(copies.filter((m) => [unknown, outsider, disabled].includes(m.recipients[0]!))).toEqual([]);
  });

  it("opens only on the instance that sent it: a Manager's link is refused here, and a staff link there", async () => {
    const services = staffServices();
    const { email: staffAddress } = await enrolledStaff(services);
    const people = testServices({ database, clock: new FakeClock(new Date()) });
    const { associationId } = await createTestAssociation(people.run);
    const manager = await invitedManager(people, associationId);

    await requestPasswordReset(people, browser(), { email: manager.email });
    const managerLink = resetLink(people.mailer, manager.email);
    expect(new URL(managerLink.link).origin).not.toBe(new URL(staffOrigin()).origin);
    await requestStaffPasswordReset(services, browser(), { email: staffAddress });
    const staffLink = resetLink(services.mailer, staffAddress);

    const newPassword = "a brand new passphrase";
    expect((await resetPassword(services, browser(), { token: managerLink.token, newPassword })).kind).toBe("refused");
    expect((await resetPassword(people, browser(), { token: staffLink.token, newPassword })).kind).toBe("refused");

    // Each still works where it belongs.
    expect(await resetPassword(people, browser(), { token: managerLink.token, newPassword })).toEqual({ kind: "reset" });
    expect(await resetPassword(services, browser(), { token: staffLink.token, newPassword })).toEqual({ kind: "reset" });
  });

  it("slows repeated requests from one place, and not from elsewhere", async () => {
    const services = staffServices();
    const from = browser();
    for (let i = 0; i < FREE_FAILURES; i++) {
      expect(await requestStaffPasswordReset(services, from, { email: staffEmail() })).toEqual({ kind: "requested" });
    }
    expect(await requestStaffPasswordReset(services, from, { email: staffEmail() })).toMatchObject({ kind: "slowed" });
    expect(await requestStaffPasswordReset(services, browser(), { email: staffEmail() })).toEqual({ kind: "requested" });
  });
});

describe("setting up an Association (D-063, D-064)", () => {
  it("invites the first Manager through 02's flow and writes Mercurius activity", async () => {
    const services = staffServices();
    const { staff } = await enrolledStaff(services, "Sam Setup");
    const managerEmail = uniqueEmail("first-manager");
    const subdomain = uniqueSubdomain("staff");

    const { associationId } = await createAssociationWithManager(services, staff, {
      legalName: "  Osprey Cove Homeowners' Association, Inc. ",
      county: "sarasota county",
      governingChapter: "720",
      subdomain: subdomain.toUpperCase(),
      managerEmail: ` ${managerEmail.toUpperCase()} `,
    });

    // The setup facts staff see.
    const setup = await getAssociationSetup(services.database, associationId, services.clock.now());
    expect(setup).toMatchObject({
      legalName: "Osprey Cove Homeowners' Association, Inc.",
      displayName: null,
      county: "Sarasota",
      governingChapter: "720",
      subdomain,
      demo: false,
      siteStatus: "not_launched",
      managers: [],
      invitations: [{ email: managerEmail, status: "open" }],
    });
    expect((await listAssociationSetups(services.database)).map((a) => a.id)).toContain(associationId);

    // The invitation is 02's: its link is accepted in the Workspace like any other.
    const people = testServices({ database, clock: new FakeClock(services.clock.now()) });
    const accepted = await acceptAsNewLogin(people, browser(), {
      token: invitationToken(services.mailer, managerEmail),
      name: "Quinn Osprey",
      camLicenceNumber: "CAM 12345",
      password: PASSWORD,
    });
    expect(accepted.kind).toBe("enrolling");
    const after = await getAssociationSetup(services.database, associationId, services.clock.now());
    expect(after?.managers).toMatchObject([{ name: "Quinn Osprey", email: managerEmail }]);
    expect(after?.invitations).toMatchObject([{ status: "accepted" }]);
    const personId = after!.managers[0]!.personId;
    expect(await managedAssociations(database, personId)).toMatchObject([{ id: associationId }]);

    // The Manager reads what staff did as Mercurius activity.
    const activity = await listMercuriusActivity(database, associationId);
    expect(activity.map((entry) => [entry.command, entry.actor])).toEqual([
      ["manager.invite", { kind: "staff", id: staff.id, name: "Sam Setup" }],
      ["association.create", { kind: "staff", id: staff.id, name: "Sam Setup" }],
    ]);
    expect(activity[0]!.detail).toMatchObject({ email: managerEmail });

    // The kept copy leaves out the link, and its delivery is recorded.
    const [copy] = await listEmailCopies(database, associationId);
    expect(copy).toMatchObject({ kind: "manager_invitation", recipients: [managerEmail], status: "Sent" });
    expect(copy!.body).toContain(ONE_TIME_LINK_PLACEHOLDER);
    expect(copy!.body).not.toContain("/invitation/");
  });

  it("refuses a subdomain in use, a Mercurius Manager and an unknown county, writing nothing", async () => {
    const services = staffServices();
    const { staff } = await enrolledStaff(services);
    const subdomain = uniqueSubdomain("staff");
    const details = {
      legalName: "Heron Bay Homeowners' Association, Inc.",
      county: "Lee",
      governingChapter: "720",
      subdomain,
      managerEmail: uniqueEmail("manager"),
    };
    await createAssociationWithManager(services, staff, details);
    const before = (await listAssociationSetups(services.database)).length;

    await expect(createAssociationWithManager(services, staff, { ...details, managerEmail: uniqueEmail() })).rejects.toThrow(
      `The subdomain "${subdomain}" is already in use.`,
    );
    await expect(
      createAssociationWithManager(services, staff, { ...details, subdomain: uniqueSubdomain(), managerEmail: staffEmail() }),
    ).rejects.toThrow("A Mercurius e-mail address can be a Manager only of a demo Association (ADR-0001).");
    await expect(
      createAssociationWithManager(services, staff, { ...details, subdomain: uniqueSubdomain(), county: "Atlantis" }),
    ).rejects.toBeInstanceOf(CommandRefused);
    await expect(
      createAssociationWithManager(services, staff, { ...details, subdomain: "staff" }),
    ).rejects.toThrow('"staff" is reserved.');
    await expect(
      createAssociationWithManager(services, staff, { ...details, subdomain: uniqueSubdomain(), governingChapter: "" }),
    ).rejects.toThrow("Choose whether Chapter 720 or Chapter 718 governs the Association.");

    expect((await listAssociationSetups(services.database)).length).toBe(before);
  });

  it("records the governing chapter staff choose, as a setup fact (D-258)", async () => {
    const services = staffServices();
    const { staff } = await enrolledStaff(services);
    const { associationId } = await createAssociationWithManager(services, staff, {
      legalName: "Mangrove Point Condominium Association, Inc.",
      county: "Collier",
      governingChapter: "718",
      subdomain: uniqueSubdomain("staff"),
      managerEmail: uniqueEmail("condo"),
    });

    expect(await getAssociationSetup(services.database, associationId, services.clock.now())).toMatchObject({
      governingChapter: "718",
    });
    expect(await getAssociationRecord(database, associationId)).toMatchObject({
      governingChapter: "718",
      containsTimeshareUnits: false,
    });
    const created = (await listMercuriusActivity(database, associationId)).find(
      (entry) => entry.command === "association.create",
    );
    expect(created?.detail).toMatchObject({ governingChapter: "718" });
  });

  it("is refused for anyone who isn't a staff member", async () => {
    const services = staffServices();
    const impostor = { id: randomUUID(), name: "Not Staff", email: staffEmail(), twoFactorEnabled: true };
    await expect(
      createAssociationWithManager(services, impostor, {
        legalName: "Ibis Lakes Homeowners' Association, Inc.",
        county: "Lee",
        governingChapter: "720",
        subdomain: uniqueSubdomain("staff"),
        managerEmail: uniqueEmail(),
      }),
    ).rejects.toThrow("Only Mercurius Staff act in the Staff Console");
  });
});

describe("sending a new link for a Manager invitation (D-238)", () => {
  it("replaces the old link while no Manager can sign in, and writes Mercurius activity", async () => {
    const clock = new FakeClock(new Date());
    const services = staffServices(clock);
    const { staff } = await enrolledStaff(services, "Sam Resend");
    const managerEmail = uniqueEmail("missed-link");
    const { associationId, invitationId: first } = await createAssociationWithManager(services, staff, {
      legalName: "Spoonbill Point Homeowners' Association, Inc.",
      county: "Lee",
      governingChapter: "720",
      subdomain: uniqueSubdomain("resend"),
      managerEmail,
    });
    const oldToken = invitationToken(services.mailer, managerEmail);

    // The 7-day link is missed.
    clock.advance(8 * 24 * 60 * 60 * 1000);
    const expired = await getAssociationSetup(services.database, associationId, clock.now());
    expect(expired?.invitations).toMatchObject([{ id: first, status: "expired" }]);
    expect(consoleResendRefusal(expired!.invitations[0]!, expired!.managers)).toBeNull();

    const { invitationId: second, email } = await resendManagerInvitationFromConsole(services, staff, associationId, first);
    expect(email).toBe(managerEmail);
    const resent = await getAssociationSetup(services.database, associationId, clock.now());
    expect(resent?.invitations).toMatchObject([
      { id: second, email: managerEmail, status: "open" },
      { id: first, status: "replaced" },
    ]);
    await expect(resendManagerInvitationFromConsole(services, staff, associationId, first)).rejects.toThrow(
      "A newer invitation has been sent to that address.",
    );

    // The old link no longer works; the new one does, like any other.
    const newToken = invitationToken(services.mailer, managerEmail);
    expect(newToken).not.toBe(oldToken);
    const people = testServices({ database, clock: new FakeClock(clock.now()) });
    const signup = { name: "Morgan Spoonbill", camLicenceNumber: "CAM 12345", password: PASSWORD };
    expect(await acceptAsNewLogin(people, browser(), { token: oldToken, ...signup })).toMatchObject({ kind: "refused" });
    expect((await acceptAsNewLogin(people, browser(), { token: newToken, ...signup })).kind).toBe("enrolling");

    // The Manager reads the resend as Mercurius activity, naming what it replaced.
    const activity = await listMercuriusActivity(database, associationId);
    expect(activity[0]).toMatchObject({
      command: "manager.resend_invitation",
      actor: { kind: "staff", id: staff.id, name: "Sam Resend" },
      detail: { email: managerEmail, invitationId: second, replaces: first },
    });
    const copies = await listEmailCopies(database, associationId);
    expect(copies.filter((copy) => copy.kind === "manager_invitation")).toHaveLength(2);

    // Now a Manager can sign in, resending is theirs from the Workspace.
    await people.run(inviteManager, STAFF, { associationId, email: uniqueEmail("colleague") });
    const after = await getAssociationSetup(services.database, associationId, clock.now());
    const colleague = after!.invitations.find((invitation) => invitation.status === "open")!;
    expect(after!.managers).toMatchObject([{ email: managerEmail, canSignIn: true }]);
    expect(consoleResendRefusal(colleague, after!.managers)).toMatch(/Manager who can sign in/);
    await expect(resendManagerInvitationFromConsole(services, staff, associationId, colleague.id)).rejects.toThrow(
      "The Association has a Manager who can sign in, so resending invitations is theirs to do from the Workspace.",
    );
    await expect(resendManagerInvitationFromConsole(services, staff, associationId, second)).rejects.toThrow(
      "That invitation has been accepted.",
    );
  });

  it("refuses an invitation of another Association and anyone who isn't a staff member", async () => {
    const services = staffServices();
    const { staff } = await enrolledStaff(services);
    const details = { legalName: "Wood Stork Homeowners' Association, Inc.", county: "Lee", governingChapter: "720" };
    const a = await createAssociationWithManager(services, staff, {
      ...details,
      subdomain: uniqueSubdomain("resend"),
      managerEmail: uniqueEmail(),
    });
    const b = await createAssociationWithManager(services, staff, {
      ...details,
      subdomain: uniqueSubdomain("resend"),
      managerEmail: uniqueEmail(),
    });

    await expect(resendManagerInvitationFromConsole(services, staff, a.associationId, b.invitationId)).rejects.toThrow(
      "There is no such invitation.",
    );
    const impostor = { id: randomUUID(), name: "Not Staff", email: staffEmail(), twoFactorEnabled: true };
    await expect(
      resendManagerInvitationFromConsole(services, impostor, a.associationId, a.invitationId),
    ).rejects.toThrow("Only Mercurius Staff act in the Staff Console");
  });
});
