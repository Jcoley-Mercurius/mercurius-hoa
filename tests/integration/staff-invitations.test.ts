import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";

import { listMercuriusActivity } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { databaseUrl, staffOrigin } from "@/server/env";
import { createFileStore } from "@/server/files/file-store";
import { listEmailCopies, ONE_TIME_LINK_PLACEHOLDER } from "@/server/mail/outbox";
import { MemoryTransport } from "@/server/mail/transport";
import { withCookies } from "@/server/people/accept";
import { INVITATION_LIFETIME_MS } from "@/server/people/invitation-status";
import { beginEnrolment, completeEnrolment, signedInPerson, type Request } from "@/server/people/sign-in";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { addStaffLogin, USABLE_STAFF_LOGINS_SQL } from "@/server/staff-console/logins";
import { openReferralRequest } from "@/server/staff-console/referral-requests";
import {
  createStaffServices,
  requestStaffPasswordReset,
  signedInStaff,
  signInStaff,
  type SignedInStaff,
  type StaffServices,
} from "@/server/staff-console/services";
import {
  acceptStaffInvitation,
  inviteStaffMember,
  listPendingStaffInvitations,
  resendStaffInvitation,
  viewStaffInvitation,
  withdrawStaffInvitation,
} from "@/server/staff-console/staff-invitations";
import {
  listStaffMembers,
  removalRefusal,
  removeStaffMember,
  type StaffMember,
} from "@/server/staff-console/staff-members";
import { publishTerms, referralFeeSteps } from "../support/referral-fee";
import { setupKeyFromUri, totpCode } from "../support/totp";
import { PASSWORD, uniqueEmail } from "./support";

/**
 * #146: Mercurius Staff invite and remove one another from the Staff Console
 * (D-247). The database tests prove the functions' rules and the roles'
 * boundaries; these drive the Staff Console's own functions and the Staff login
 * instance, as the Staff page and the invitation link do.
 */

vi.setConfig({ testTimeout: 120_000 });

const database = createDatabase();
const staffDatabase = createStaffConsoleDatabase();
afterAll(async () => {
  await database.close();
  await staffDatabase.close();
});

const NEW_PASSWORD = "a brand new staff passphrase";

function browser(): Request {
  return { headers: new Headers(), source: `198.51.100.${Math.floor(Math.random() * 250)}-${randomUUID()}` };
}

function keep(request: Request, outcome: object): Request {
  return "cookies" in outcome && outcome.cookies instanceof Headers ? withCookies(request, outcome.cookies) : request;
}

function staffServices(clock = new FakeClock(new Date())): StaffServices & { mailer: MemoryTransport } {
  const mailer = new MemoryTransport();
  return { ...createStaffServices({ database: staffDatabase, clock, mailer }), mailer };
}

const staffEmail = () => uniqueEmail("staff", "mercuriusmarketplace.com");

/** Signs in with a password and enrols an authenticator, as at a first sign-in. */
async function firstSignIn(services: StaffServices, email: string, password: string) {
  let request = browser();
  const first = await signInStaff(services, request, { email, password });
  expect(first.kind).toBe("enrol");
  request = keep(request, first);
  const enrolling = await beginEnrolment(services, request, { password });
  if (enrolling.kind !== "enrolling") throw new Error(`Not enrolling: ${JSON.stringify(enrolling)}`);
  request = keep(request, enrolling);
  const enrolled = await completeEnrolment(services, request, {
    code: totpCode(setupKeyFromUri(enrolling.enrolment.totpUri)),
  });
  expect(enrolled.kind).toBe("enrolled");
  request = keep(request, enrolled);
  const staff = await signedInStaff(services, request.headers);
  expect(staff).toMatchObject({ email, twoFactorEnabled: true });
  return { staff: staff!, email, request };
}

/** A staff login made by the operator's script, signed in and enrolled. */
async function enrolledStaff(services: StaffServices, name: string) {
  const email = staffEmail();
  await addStaffLogin({ name, email, password: PASSWORD });
  return firstSignIn(services, email, PASSWORD);
}

/** The token in the latest invitation link e-mailed to an address. */
function invitationToken(mailer: MemoryTransport, email: string): string {
  const link = mailer.linksTo(email).findLast((url) => url.includes("/invitation/"));
  if (!link) throw new Error(`No invitation link was e-mailed to ${email}.`);
  expect(new URL(link).origin).toBe(new URL(staffOrigin()).origin);
  return link.slice(link.lastIndexOf("/") + 1);
}

/** The audit entries naming an address, oldest first, read as the database owner. */
async function logEntriesFor(email: string) {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    const { rows } = await client.query<{
      associationId: string | null;
      command: string;
      actorName: string;
      detail: Record<string, unknown>;
    }>(
      `select association_id as "associationId", command, actor_name as "actorName", detail
       from public.audit_log where detail ->> 'email' = $1 order by id`,
      [email],
    );
    return rows;
  } finally {
    await client.end();
  }
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(CommandRefused);
  return (error as CommandRefused).message;
}

describe("inviting a staff member (D-247)", () => {
  it("e-mails a one-time link; the colleague sets a password, then sets up an authenticator at first sign-in", async () => {
    const services = staffServices();
    const sam = await enrolledStaff(services, "Sam Staff");
    const email = staffEmail();

    await inviteStaffMember(services, sam.staff, { name: "Alex New", email: email.toUpperCase() });
    expect(services.mailer.to(email)).toHaveLength(1);
    const token = invitationToken(services.mailer, email);

    // The copy belongs to no Association and leaves the link out (D-128).
    const copy = (await listEmailCopies(database, null)).find((m) => m.recipients[0] === email);
    expect(copy).toMatchObject({ kind: "staff_invitation", status: "Sent" });
    expect(copy?.body).toContain("Sam Staff has invited you");
    expect(copy?.body).toContain(ONE_TIME_LINK_PLACEHOLDER);
    expect(copy?.body).not.toContain(token);

    expect((await listPendingStaffInvitations(services)).find((i) => i.email === email)).toMatchObject({
      name: "Alex New",
      invitedByName: "Sam Staff",
      status: "open",
      restores: false,
    });
    expect(await viewStaffInvitation(services, token)).toEqual({
      name: "Alex New",
      email,
      status: "open",
      restores: false,
    });

    expect(await acceptStaffInvitation(services, browser(), { token, password: "short" })).toMatchObject({
      kind: "refused",
      message: expect.stringMatching(/^Choose a password of at least/),
    });
    expect(await acceptStaffInvitation(services, browser(), { token, password: NEW_PASSWORD })).toEqual({
      kind: "accepted",
      email,
    });
    expect(await acceptStaffInvitation(services, browser(), { token, password: NEW_PASSWORD })).toEqual({
      kind: "refused",
      message: "This invitation has already been accepted. Sign in instead.",
    });

    // The authenticator is required at the first sign-in, as for every staff member.
    const alex = await firstSignIn(services, email, NEW_PASSWORD);
    expect(alex.staff.name).toBe("Alex New");
    expect((await listPendingStaffInvitations(services)).some((i) => i.email === email)).toBe(false);

    const entries = await logEntriesFor(email);
    expect(entries.map(({ command, actorName }) => [command, actorName])).toEqual([
      ["staff.invite", "Sam Staff"],
      ["staff.accept_invitation", "Alex New"],
    ]);
    expect(entries.every((entry) => entry.associationId === null)).toBe(true);
    expect(entries[1]?.detail).toMatchObject({ restored: false });
  });

  it("refuses an address outside the Mercurius domains, or one that already has a staff login", async () => {
    const services = staffServices();
    const sam = await enrolledStaff(services, "Sam Staff");

    expect(await refusal(inviteStaffMember(services, sam.staff, { name: "Out Sider", email: "someone@test.invalid" }))).toBe(
      "A staff member needs a Mercurius e-mail address (D-126).",
    );
    expect(await refusal(inviteStaffMember(services, sam.staff, { name: "Sam Again", email: sam.email }))).toBe(
      `${sam.email} already has a staff login.`,
    );
    expect(services.mailer.to(sam.email)).toEqual([]);
    expect(services.mailer.to("someone@test.invalid")).toEqual([]);
  });

  it("replaces the old link with a new one, and refuses a replaced, withdrawn or expired link", async () => {
    const clock = new FakeClock(new Date());
    const services = staffServices(clock);
    const sam = await enrolledStaff(services, "Sam Staff");
    const riley = await enrolledStaff(services, "Riley Staff");

    const email = staffEmail();
    const { invitationId: first } = await inviteStaffMember(services, sam.staff, { name: "Blake New", email });
    const oldToken = invitationToken(services.mailer, email);
    const { invitationId: second } = await resendStaffInvitation(services, riley.staff, first);
    const newToken = invitationToken(services.mailer, email);
    expect(newToken).not.toBe(oldToken);
    expect((await viewStaffInvitation(services, oldToken))?.status).toBe("replaced");
    expect(await acceptStaffInvitation(services, browser(), { token: oldToken, password: NEW_PASSWORD })).toEqual({
      kind: "refused",
      message: "A newer invitation has been sent to this address. Use the link in the latest e-mail.",
    });
    expect((await listPendingStaffInvitations(services)).filter((i) => i.email === email)).toEqual([
      expect.objectContaining({ id: second, invitedByName: "Riley Staff" }),
    ]);

    await withdrawStaffInvitation(services, sam.staff, second);
    expect(await acceptStaffInvitation(services, browser(), { token: newToken, password: NEW_PASSWORD })).toEqual({
      kind: "refused",
      message: "This invitation was withdrawn. Ask a staff member if you still need one.",
    });
    expect((await listPendingStaffInvitations(services)).some((i) => i.email === email)).toBe(false);
    expect(await refusal(resendStaffInvitation(services, sam.staff, second))).toBe(
      "Someone has just changed this invitation. Reload the page and try again.",
    );

    // An expired link: listed as expired until a new link is sent, and refused.
    const later = staffEmail();
    const { invitationId: expiring } = await inviteStaffMember(services, sam.staff, { name: "Casey New", email: later });
    const expiringToken = invitationToken(services.mailer, later);
    clock.advance(INVITATION_LIFETIME_MS);
    expect((await listPendingStaffInvitations(services)).find((i) => i.id === expiring)?.status).toBe("expired");
    expect(await acceptStaffInvitation(services, browser(), { token: expiringToken, password: NEW_PASSWORD })).toEqual({
      kind: "refused",
      message: "This invitation has expired. Ask the staff member who invited you to send a new link.",
    });
    expect(await acceptStaffInvitation(services, browser(), { token: "nothing-at-all", password: NEW_PASSWORD })).toEqual({
      kind: "refused",
      message: "This invitation link isn't valid.",
    });

    const entries = await logEntriesFor(email);
    expect(entries.map(({ command, actorName }) => [command, actorName])).toEqual([
      ["staff.invite", "Sam Staff"],
      ["staff.resend_invitation", "Riley Staff"],
      ["staff.withdraw_invitation", "Sam Staff"],
    ]);
    expect(entries.every((entry) => entry.associationId === null)).toBe(true);
  });
});

describe("removing a staff member (D-247)", () => {
  /**
   * Referral Terms are Mercurius-wide and never deleted, so the Referral here is
   * made on a day of its own far ahead, as the other Referral tests do, on days
   * none of theirs uses in practice.
   */
  const RUN_DAY = new Date(
    Date.UTC(2200, 0, 1) + (Math.floor((Date.now() - Date.UTC(2026, 0, 1)) / 60_000) * 4 + 1) * 86_400_000,
  );

  it("ends their session at once and refuses their next sign-in, and their name stays on their Referral", async () => {
    const services = staffServices();
    const sam = await enrolledStaff(services, "Sam Staff");
    const riley = await enrolledStaff(services, "Riley Staff");

    // Riley refers a Vendor before leaving.
    const clock = new FakeClock(new Date(RUN_DAY.getTime() + 15 * 3_600_000));
    const files = createFileStore();
    const mailer = new MemoryTransport();
    const world = {
      database,
      files,
      mailer,
      clock,
      run: createCommandRunner({ database, clock, mailer, files }),
      services: createStaffServices({ database: staffDatabase, clock, mailer: new MemoryTransport(), files }),
    };
    const termsId = await publishTerms(world, riley.staff);
    const { bidding } = referralFeeSteps(world, { staff: () => riley.staff, termsId: () => termsId });
    const { associationId } = await bidding();
    const made = (await listMercuriusActivity(database, associationId)).find((entry) => entry.command === "referral.make");
    const { referralRequestId } = made?.detail as { referralRequestId: string };

    await removeStaffMember(services, sam.staff, riley.staff.id);

    expect(await signedInStaff(services, riley.request.headers)).toBeNull();
    expect(await signedInPerson(services, riley.request.headers)).toBeNull();
    expect((await signInStaff(services, browser(), { email: riley.email, password: PASSWORD })).kind).toBe("refused");
    // Nor can a reset link bring them back.
    await requestStaffPasswordReset(services, browser(), { email: riley.email });
    expect(services.mailer.to(riley.email)).toEqual([]);
    // A request already under way acts for them nowhere.
    await expect(inviteStaffMember(services, riley.staff, { name: "Anyone", email: staffEmail() })).rejects.toThrow(
      "Only Mercurius Staff act in the Staff Console",
    );

    const removed = (await listStaffMembers(services)).find((m) => m.id === riley.staff.id);
    expect(removed).toMatchObject({ name: "Riley Staff", fictional: false, removal: { byName: "Sam Staff" } });

    // The login is kept, so the Referral still names who made it.
    const opened = await openReferralRequest(world.services, sam.staff, referralRequestId);
    expect(opened?.referralsMade).toEqual([expect.objectContaining({ staffName: "Riley Staff" })]);
    const activity = await listMercuriusActivity(database, associationId);
    expect(activity.find((entry) => entry.command === "referral.make")?.actor).toMatchObject({ name: "Riley Staff" });
    expect(activity.some((entry) => entry.command.startsWith("staff."))).toBe(false);

    const entries = await logEntriesFor(riley.email);
    expect(entries.map(({ command, actorName, associationId: on }) => [command, actorName, on])).toEqual([
      ["staff.remove", "Sam Staff", null],
    ]);
  });

  it("is refused for oneself, for the fictional staff actor and for someone already removed", async () => {
    const services = staffServices();
    const sam = await enrolledStaff(services, "Sam Staff");
    const riley = await enrolledStaff(services, "Riley Staff");
    const morganId = randomUUID();
    await addStaffLoginAsFictional(morganId);

    expect(await refusal(removeStaffMember(services, sam.staff, sam.staff.id))).toBe(
      "You can't remove yourself. Ask another staff member.",
    );
    expect(await refusal(removeStaffMember(services, sam.staff, morganId))).toBe(
      "Morgan Fictional is a fictional staff actor for demonstrations, who can't be removed.",
    );
    await removeStaffMember(services, sam.staff, riley.staff.id);
    expect(await refusal(removeStaffMember(services, sam.staff, riley.staff.id))).toBe(
      "Riley Staff has already been removed.",
    );
    expect(await signedInStaff(services, sam.request.headers)).toMatchObject({ id: sam.staff.id });
  });

  it("is refused for the last staff member who can sign in", () => {
    const member = (id: string, change: Partial<StaffMember> = {}): StaffMember => ({
      id,
      name: id,
      email: `${id}@mercuriusmarketplace.com`,
      twoFactorEnabled: true,
      fictional: false,
      removal: null,
      ...change,
    });
    // An actor who can't sign in, such as the demo seed's fictional staff member.
    const actor: SignedInStaff = { id: "morgan", name: "Morgan", email: "morgan@example.com", twoFactorEnabled: true };
    const sam = member("sam");
    const members = [
      member("morgan", { fictional: true }),
      sam,
      member("riley", { removal: { removedAt: new Date(), byName: "sam" } }),
    ];
    expect(removalRefusal(actor, sam, members)).toBe("sam is the last staff member who can sign in, so can't be removed.");
    expect(removalRefusal(actor, sam, [...members, member("alex")])).toBeNull();
  });

  it("can be undone by inviting them again, which gives back the same login with a new password and authenticator", async () => {
    const services = staffServices();
    const sam = await enrolledStaff(services, "Sam Staff");
    const riley = await enrolledStaff(services, "Riley Staff");
    await removeStaffMember(services, sam.staff, riley.staff.id);

    await inviteStaffMember(services, sam.staff, { name: "Riley Returning", email: riley.email });
    expect((await listPendingStaffInvitations(services)).find((i) => i.email === riley.email)?.restores).toBe(true);
    const token = invitationToken(services.mailer, riley.email);
    expect(await viewStaffInvitation(services, token)).toMatchObject({ restores: true, status: "open" });
    expect(await acceptStaffInvitation(services, browser(), { token, password: NEW_PASSWORD })).toEqual({
      kind: "accepted",
      email: riley.email,
    });

    expect((await signInStaff(services, browser(), { email: riley.email, password: PASSWORD })).kind).toBe("refused");
    // The same login, under the name it had, and a new authenticator at its first sign-in.
    const back = await firstSignIn(services, riley.email, NEW_PASSWORD);
    expect(back.staff).toMatchObject({ id: riley.staff.id, name: "Riley Staff" });
    expect((await listStaffMembers(services)).find((m) => m.id === riley.staff.id)?.removal).toBeNull();

    const entries = await logEntriesFor(riley.email);
    expect(entries.map(({ command, actorName }) => [command, actorName])).toEqual([
      ["staff.remove", "Sam Staff"],
      ["staff.invite", "Sam Staff"],
      ["staff.accept_invitation", "Riley Staff"],
    ]);
    expect(entries[2]?.detail).toMatchObject({ restored: true });
    expect(entries.every((entry) => entry.associationId === null)).toBe(true);
  });
});

/** A fictional staff actor, as the demo seed records Morgan Reyes (D-152). */
async function addStaffLoginAsFictional(id: string): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    await client.query("select staff.create_fictional_member($1, $2, $3, now())", [
      id,
      "Morgan Fictional",
      `morgan-${id.slice(0, 8)}@example.com`,
    ]);
  } finally {
    await client.end();
  }
}

describe("a pending staff invitation to a shared Mercurius mailbox, made before D-292 (#203)", () => {
  it("is never sent again", async () => {
    const services = staffServices();
    const sam = await enrolledStaff(services, "Sam Staff");
    const { invitationId } = await inviteStaffMember(services, sam.staff, { name: "Legacy Invite", email: staffEmail() });
    const shared = `staff@legacy-${randomUUID().slice(0, 8)}.mercuriusmarketplace.com`;
    const client = new pg.Client({ connectionString: databaseUrl() });
    await client.connect();
    try {
      await client.query(`update staff.invitation set email = $1 where id = $2`, [shared, invitationId]);
    } finally {
      await client.end();
    }

    expect(await refusal(resendStaffInvitation(services, sam.staff, invitationId))).toMatch(
      /shared Mercurius mailbox.*D-292/,
    );
    expect(services.mailer.to(shared)).toEqual([]);
  });
});

describe("the operator script's count of usable staff logins (D-247, #75)", () => {
  /** Whether the count's test holds for one login, read as the database owner. */
  async function counts(id: string): Promise<boolean> {
    const where = USABLE_STAFF_LOGINS_SQL.slice(USABLE_STAFF_LOGINS_SQL.indexOf(" where ") + " where ".length);
    const client = new pg.Client({ connectionString: databaseUrl() });
    await client.connect();
    try {
      const { rows } = await client.query<{ n: number }>(
        `select count(*)::int as n from staff."user" u where u.id = $1 and ${where}`,
        [id],
      );
      return rows[0]!.n === 1;
    } finally {
      await client.end();
    }
  }

  it("counts a login that can sign in, and neither a removed nor a fictional one", async () => {
    const services = staffServices();
    const sam = await enrolledStaff(services, "Sam Staff");
    const riley = await enrolledStaff(services, "Riley Staff");
    expect(await counts(riley.staff.id)).toBe(true);

    await removeStaffMember(services, sam.staff, riley.staff.id);
    expect(await counts(riley.staff.id)).toBe(false);
    expect(await counts(sam.staff.id)).toBe(true);

    const fictional = randomUUID();
    await addStaffLoginAsFictional(fictional);
    expect(await counts(fictional)).toBe(false);
  });

  it("uses no function the read-only query role can't call", () => {
    expect(USABLE_STAFF_LOGINS_SQL).not.toMatch(/staff\.is_removed/);
    expect(USABLE_STAFF_LOGINS_SQL).toMatch(/^select count\(\*\)::int as n from staff\."user" u where /);
  });
});
