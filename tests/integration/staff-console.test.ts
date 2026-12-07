import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it, vi } from "vitest";

import { listMercuriusActivity } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { listEmailCopies, ONE_TIME_LINK_PLACEHOLDER } from "@/server/mail/outbox";
import { MemoryTransport } from "@/server/mail/transport";
import { acceptAsNewLogin, withCookies } from "@/server/people/accept";
import { inviteManager, managedAssociations } from "@/server/people/invitations";
import {
  beginEnrolment,
  completeEnrolment,
  signedInPerson,
  signIn,
  verifySecondFactor,
  type Request,
} from "@/server/people/sign-in";
import {
  createAssociationWithManager,
  getAssociationSetup,
  listAssociationSetups,
} from "@/server/staff-console/associations";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { addStaffLogin, staffLoginProblem } from "@/server/staff-console/logins";
import { createStaffServices, signedInStaff, signInStaff, type StaffServices } from "@/server/staff-console/services";
import { listStaffMembers, resetStaffSecondFactor } from "@/server/staff-console/staff-members";
import { setupKeyFromUri, totpCode } from "../support/totp";
import { createTestAssociation, invitationToken, PASSWORD, STAFF, testServices, uniqueEmail, uniqueSubdomain } from "./support";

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

describe("setting up an Association (D-063, D-064)", () => {
  it("invites the first Manager through 02's flow and writes Mercurius activity", async () => {
    const services = staffServices();
    const { staff } = await enrolledStaff(services, "Sam Setup");
    const managerEmail = uniqueEmail("first-manager");
    const subdomain = uniqueSubdomain("staff");

    const { associationId } = await createAssociationWithManager(services, staff, {
      legalName: "  Osprey Cove Homeowners' Association, Inc. ",
      county: "sarasota county",
      subdomain: subdomain.toUpperCase(),
      managerEmail: ` ${managerEmail.toUpperCase()} `,
    });

    // The setup facts staff see.
    const setup = await getAssociationSetup(services.database, associationId, services.clock.now());
    expect(setup).toMatchObject({
      legalName: "Osprey Cove Homeowners' Association, Inc.",
      displayName: null,
      county: "Sarasota",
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

    expect((await listAssociationSetups(services.database)).length).toBe(before);
  });

  it("is refused for anyone who isn't a staff member", async () => {
    const services = staffServices();
    const impostor = { id: randomUUID(), name: "Not Staff", email: staffEmail(), twoFactorEnabled: true };
    await expect(
      createAssociationWithManager(services, impostor, {
        legalName: "Ibis Lakes Homeowners' Association, Inc.",
        county: "Lee",
        subdomain: uniqueSubdomain("staff"),
        managerEmail: uniqueEmail(),
      }),
    ).rejects.toThrow("Only Mercurius Staff act in the Staff Console");
  });
});
