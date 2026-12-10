import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { getAssociationRecord, listAuditEntries, listMercuriusActivity } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { ARCHIVED_DEMO, CommandRefused, createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { currentReplacement, resetDemoAsManager, resetDemoFromConsole, setUpDemoFromConsole } from "@/server/demo/reset";
import { createFileStore, type FileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { acceptManagerInvitation, inviteManager, managedAssociations } from "@/server/people/invitations";
import { listAssociationSetups, type AssociationSetupSummary } from "@/server/staff-console/associations";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { addStaffLogin } from "@/server/staff-console/logins";
import type { SignedInStaff } from "@/server/staff-console/services";
import { DANA_WHITFIELD, HERON_REACH, MORGAN_REYES } from "@/seed/heron-reach";
import { createTestAssociation, invitationToken, invitedManager, PASSWORD, STAFF, uniqueEmail, uniqueSubdomain } from "./support";

/**
 * Ticket 46: a demo reset (D-122, D-150, D-157). A fresh copy of the Heron Reach
 * seed takes over the demo's subdomain and real Manager logins; the old copy is
 * archived read-only and listed only in the Staff Console. Mercurius Staff can
 * also set up further demos from the seed, each at its own subdomain.
 *
 * Each test after the first carries on from the one before: every reset runs
 * the whole seed, so the story is told once.
 */

const database = createDatabase();
const staffDatabase = createStaffConsoleDatabase();
afterAll(async () => {
  await database.close();
  await staffDatabase.close();
});

const clock = new FakeClock(new Date("2026-12-10T15:00:00Z"));
const mailer = new MemoryTransport();
const files = createFileStore();
const services = { database, clock, files, staffDatabase, mailer };
const run = createCommandRunner({ database, clock, mailer });

async function setupOf(associationId: string): Promise<AssociationSetupSummary> {
  const setup = (await listAssociationSetups(staffDatabase)).find((association) => association.id === associationId);
  if (!setup) throw new Error(`The Staff Console doesn't list ${associationId}.`);
  return setup;
}

// Each test runs the seed once or twice.
describe("Demo reset", { timeout: 240_000 }, () => {
  const subdomain = uniqueSubdomain("demo-reset");
  const presenterEmail = uniqueEmail("presenter", "mercuriusmarketplace.com");
  let staff: SignedInStaff;
  let presenter: Actor;
  let first: string;
  let fresh: string;

  it("lets staff set up a further demo from the seed at its own subdomain, inviting its presenter (D-150)", async () => {
    const email = uniqueEmail("staff", "mercuriusmarketplace.com");
    staff = { id: await addStaffLogin({ name: "Sam Staff", email, password: PASSWORD }), name: "Sam Staff", email, twoFactorEnabled: true };

    ({ associationId: first } = await setUpDemoFromConsole(services, staff, { subdomain, managerEmail: presenterEmail }));
    expect(await database.siteAddress({ subdomain })).toMatchObject({ matched: "subdomain", readOnly: false });
    expect(await database.associationIdForSubdomain(subdomain)).toBe(first);
    const record = (await getAssociationRecord(database, first))!;
    expect(record).toMatchObject({ demo: true, displayName: HERON_REACH.displayName });

    // The presenter's invitation is a real e-mail: a demo e-mails its real Managers (D-151).
    const personId = randomUUID();
    await run(acceptManagerInvitation, { kind: "person", id: personId, name: "Pat Presenter" }, {
      associationId: first,
      token: invitationToken(mailer, presenterEmail),
      newLogin: { name: "Pat Presenter", camLicenceNumber: "Not applicable", password: PASSWORD },
    });
    presenter = { kind: "manager", id: personId, name: "Pat Presenter" };
    expect((await managedAssociations(database, personId)).map((a) => a.id)).toEqual([first]);
    expect((await listMercuriusActivity(database, first)).map((entry) => entry.command)).toContain("manager.invite");

    // A subdomain anyone holds is refused before anything is seeded.
    await expect(
      setUpDemoFromConsole(services, staff, { subdomain, managerEmail: uniqueEmail("other") }),
    ).rejects.toThrow(`The subdomain "${subdomain}" is already in use.`);
  });

  it("refuses to reset a real Association, from the Workspace or the Staff Console", async () => {
    const { associationId } = await createTestAssociation(run);
    const manager = await invitedManager({ run, mailer }, associationId);
    const refusal = new CommandRefused("association.reset_demo", "Only a demo Association can be reset. This one is real.");
    await expect(resetDemoAsManager(services, manager, associationId)).rejects.toThrow(refusal);
    await expect(resetDemoFromConsole(services, staff, associationId)).rejects.toThrow(refusal);
    // Someone who doesn't manage the demo can't reset it.
    await expect(resetDemoAsManager(services, manager, first)).rejects.toThrow(`${manager.name} is not a Manager of this demo.`);
    expect(await setupOf(associationId)).toMatchObject({ archive: null });
  });

  it("lets a Manager reset the demo: their login reaches the fresh copy at the same subdomain (D-157)", async () => {
    // Something done in the demo since it was seeded stays behind.
    const leftBehind = uniqueEmail("left-behind");
    await run(inviteManager, presenter, { associationId: first, email: leftBehind });

    ({ associationId: fresh } = await resetDemoAsManager(services, presenter, first));
    expect(fresh).not.toBe(first);

    // The subdomain and the presenter's login move to the fresh copy.
    expect(await database.associationIdForSubdomain(subdomain)).toBe(fresh);
    expect(await database.siteAddress({ subdomain })).toMatchObject({ matched: "subdomain", readOnly: false });
    expect((await managedAssociations(database, presenter.id)).map((a) => a.id)).toEqual([fresh]);
    expect(await currentReplacement(database, first)).toBe(fresh);

    // The fresh copy is the seed again, dated from the reset, with the presenter beside Dana.
    const record = (await getAssociationRecord(database, fresh))!;
    expect(record).toMatchObject({ demo: true, displayName: HERON_REACH.displayName, subdomain });
    const audit = await listAuditEntries(database, fresh);
    expect(audit[0]).toMatchObject({ command: "association.create", actor: { name: MORGAN_REYES.name } });
    expect(audit.some((entry) => entry.actor.name === DANA_WHITFIELD.name)).toBe(true);
    expect(audit.some((entry) => JSON.stringify(entry.detail).includes(leftBehind))).toBe(false);

    // The reset is the Manager's own action, on both copies, not Mercurius activity.
    const reset = audit.filter((entry) => entry.command === "association.reset_demo");
    expect(reset).toEqual([
      expect.objectContaining({
        actor: { kind: "manager", id: presenter.id, name: presenter.name },
        detail: expect.objectContaining({ replaces: first, subdomain, managers: [{ personId: presenter.id, name: presenter.name }] }),
      }),
    ]);
    expect(
      (await listAuditEntries(database, first)).filter((entry) => entry.command === "association.reset_demo"),
    ).toEqual([expect.objectContaining({ actor: expect.objectContaining({ kind: "manager" }), detail: expect.objectContaining({ replacedBy: fresh }) })]);
    expect((await listMercuriusActivity(database, fresh)).map((entry) => entry.command)).not.toContain("association.reset_demo");
  });

  it("archives the old copy read-only, listed only in the Staff Console (D-157)", async () => {
    // Nothing changes in it, even through a staff command.
    await expect(run(inviteManager, STAFF, { associationId: first, email: uniqueEmail() })).rejects.toThrow(
      new CommandRefused("manager.invite", ARCHIVED_DEMO),
    );
    // No Manager's Workspace lists it; the Staff Console does, apart.
    expect((await managedAssociations(database, presenter.id)).some((a) => a.id === first)).toBe(false);
    expect(await setupOf(first)).toMatchObject({
      archive: { fromSubdomain: subdomain, replacedBy: fresh, by: { kind: "manager", name: presenter.name } },
      managers: [{ name: DANA_WHITFIELD.name }],
    });
    expect(await setupOf(fresh)).toMatchObject({ archive: null, replaces: first, subdomain });
    expect((await setupOf(fresh)).managers.map((manager) => manager.name).sort()).toEqual(
      [DANA_WHITFIELD.name, presenter.name].sort(),
    );

    // It can't be reset again.
    await expect(resetDemoFromConsole(services, staff, first)).rejects.toThrow(
      "This demo's records are read-only: it has already been reset, or it has left.",
    );
  });

  it("lets staff reset it from the Staff Console, logged as Mercurius activity (D-114, D-157)", async () => {
    const { associationId: fresher } = await resetDemoFromConsole(services, staff, fresh);
    expect(await database.associationIdForSubdomain(subdomain)).toBe(fresher);
    expect((await managedAssociations(database, presenter.id)).map((a) => a.id)).toEqual([fresher]);
    expect(await currentReplacement(database, first)).toBe(fresher);

    const activity = (await listMercuriusActivity(database, fresher)).filter((entry) => entry.command === "association.reset_demo");
    expect(activity).toEqual([
      expect.objectContaining({ actor: { kind: "staff", id: staff.id, name: staff.name }, detail: expect.objectContaining({ replaces: fresh }) }),
    ]);
    expect(await setupOf(fresh)).toMatchObject({ archive: { replacedBy: fresher, by: { kind: "staff", name: staff.name } } });
  });

  it("archives a seed that fails partway, and leaves the demo as it was", async () => {
    const current = (await database.associationIdForSubdomain(subdomain))!;
    const broken: FileStore = {
      ...files,
      beginUpload: async () => {
        throw new Error("Storage is down.");
      },
    };
    const before = new Set((await listAssociationSetups(staffDatabase)).map((association) => association.id));

    await expect(resetDemoAsManager({ ...services, files: broken }, presenter, current)).rejects.toThrow("Storage is down.");

    expect(await database.associationIdForSubdomain(subdomain)).toBe(current);
    expect((await managedAssociations(database, presenter.id)).map((a) => a.id)).toEqual([current]);
    const made = (await listAssociationSetups(staffDatabase)).filter((association) => !before.has(association.id));
    expect(made).toEqual([
      expect.objectContaining({ archive: expect.objectContaining({ replacedBy: null, by: { kind: "manager", name: presenter.name } }) }),
    ]);
    expect(made[0]!.archive!.fromSubdomain).toMatch(/^reset-[0-9a-f]{16}$/);
    expect(await database.siteAddress({ subdomain: made[0]!.archive!.fromSubdomain })).toBeNull();
  });
});
