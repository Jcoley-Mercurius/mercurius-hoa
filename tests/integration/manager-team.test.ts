import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it, vi } from "vitest";

import { editAssociationRecord } from "@/server/associations/commands";
import { getAssociationRecord, listAuditEntries, listMercuriusActivity } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { acceptAsNewLogin, withCookies } from "@/server/people/accept";
import {
  acceptManagerInvitation,
  addFictionalManager,
  inviteManager,
  listManagerInvitations,
  managedAssociations,
  viewInvitation,
} from "@/server/people/invitations";
import { getManagerTeam, removeManager } from "@/server/people/manager-team";
import { completeEnrolment, signedInPerson, signIn, type Request } from "@/server/people/sign-in";
import { getAssociationSetup } from "@/server/staff-console/associations";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { addStaffLogin } from "@/server/staff-console/logins";
import { changeManagementFirm, resetManagerSecondFactor, type FirmChange } from "@/server/staff-console/managers";
import { createStaffServices, type SignedInStaff } from "@/server/staff-console/services";
import { MemoryTransport } from "@/server/mail/transport";
import { setupKeyFromUri, totpCode } from "../support/totp";
import {
  createTestAssociation,
  invitationToken,
  invitedManager,
  PASSWORD,
  STAFF,
  testServices,
  uniqueEmail,
  upload,
} from "./support";

/**
 * Ticket 32: the Manager team (D-067, D-126). Managers invite colleagues and
 * remove one another, never the last; Mercurius Staff record a change of
 * Management Firm on a director's written instruction, and reset a Manager's
 * lost second factor after a phone check.
 */

vi.setConfig({ testTimeout: 60_000 });

const database = createDatabase();
const staffDatabase = createStaffConsoleDatabase();
const files = createFileStore();
afterAll(async () => {
  await database.close();
  await staffDatabase.close();
});

function setup() {
  const clock = new FakeClock(new Date());
  return { ...testServices({ database, clock }), clock };
}

function staffServices(clock: FakeClock) {
  const mailer = new MemoryTransport();
  return { ...createStaffServices({ database: staffDatabase, clock, mailer, files }), mailer };
}

async function staffMember(name = "Sam Staff"): Promise<SignedInStaff> {
  const email = uniqueEmail("staff", "mercuriusmarketplace.com");
  const id = await addStaffLogin({ name, email, password: PASSWORD });
  return { id, name, email, twoFactorEnabled: true };
}

function browser(): Request {
  return { headers: new Headers(), source: `192.0.2.${Math.floor(Math.random() * 250)}-${randomUUID()}` };
}

function keep(request: Request, outcome: object): Request {
  return "cookies" in outcome && outcome.cookies instanceof Headers ? withCookies(request, outcome.cookies) : request;
}

const PDF = new TextEncoder().encode("%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n");

describe("a Manager's colleagues (D-067)", () => {
  it("invites a colleague as an equal Manager, who can then remove the first with a logged reason", async () => {
    const { run, mailer } = setup();
    const { associationId } = await createTestAssociation(run);
    const casey = await invitedManager({ run, mailer }, associationId, "Casey Manager");

    // A Manager invites a colleague through 02's invitation.
    const drewEmail = uniqueEmail("drew");
    await run(inviteManager, casey, { associationId, email: drewEmail });
    const drewId = randomUUID();
    await run(acceptManagerInvitation, { kind: "person", id: drewId, name: "Drew Manager" }, {
      associationId,
      token: invitationToken(mailer, drewEmail),
      newLogin: { name: "Drew Manager", camLicenceNumber: "CAM 2", password: PASSWORD },
    });
    const drew = { kind: "manager" as const, id: drewId, name: "Drew Manager" };
    expect((await getManagerTeam(database, associationId)).managers.map((m) => m.name)).toEqual([
      "Casey Manager",
      "Drew Manager",
    ]);

    // The colleague is equal: they remove the first Manager, with a reason.
    await expect(run(removeManager, drew, { associationId, personId: casey.id, reason: "  " })).rejects.toThrow(
      "Say why they are being removed. The reason is logged.",
    );
    await expect(run(removeManager, drew, { associationId, personId: drew.id, reason: "Leaving" })).rejects.toThrow(
      "You can't remove yourself. Ask another Manager of the Association.",
    );
    await run(removeManager, drew, { associationId, personId: casey.id, reason: " Left Bayline on 30 November " });

    const team = await getManagerTeam(database, associationId);
    expect(team.managers.map((m) => m.name)).toEqual(["Drew Manager"]);
    expect(team.removed).toMatchObject([
      { personId: casey.id, name: "Casey Manager", reason: "Left Bayline on 30 November", byFirmChange: false },
    ]);
    expect((await listAuditEntries(database, associationId)).at(-1)).toMatchObject({
      actor: drew,
      command: "manager.remove",
      detail: { personId: casey.id, name: "Casey Manager", reason: "Left Bayline on 30 November" },
    });

    // The removed Manager loses access at once; their name stays on their history.
    expect(await managedAssociations(database, casey.id)).toEqual([]);
    await expect(
      run(editAssociationRecord, casey, { associationId, changes: { displayName: "Too late" } }),
    ).rejects.toThrow("Casey Manager is not a Manager of this Association.");
    expect((await listAuditEntries(database, associationId)).some((entry) => entry.actor.id === casey.id)).toBe(true);
  });

  it("never removes the last Manager", async () => {
    const { run, mailer } = setup();
    const { associationId } = await createTestAssociation(run);
    const casey = await invitedManager({ run, mailer }, associationId, "Casey Manager");
    const drew = await invitedManager({ run, mailer }, associationId, "Drew Manager");

    await run(removeManager, casey, { associationId, personId: drew.id, reason: "Moved on" });
    // Casey is the last, and a removed Manager can't act at all.
    await expect(run(removeManager, drew, { associationId, personId: casey.id, reason: "Revenge" })).rejects.toThrow(
      "Drew Manager is not a Manager of this Association.",
    );
    await expect(run(removeManager, casey, { associationId, personId: drew.id, reason: "Again" })).rejects.toThrow(
      "They aren't a Manager of this Association now.",
    );
    expect((await getManagerTeam(database, associationId)).managers.map((m) => m.name)).toEqual(["Casey Manager"]);
  });

  it("refuses two Managers removing each other at once, so one always stays", async () => {
    const { run, mailer } = setup();
    const { associationId } = await createTestAssociation(run);
    const casey = await invitedManager({ run, mailer }, associationId, "Casey Manager");
    const drew = await invitedManager({ run, mailer }, associationId, "Drew Manager");

    const outcomes = await Promise.allSettled([
      run(removeManager, casey, { associationId, personId: drew.id, reason: "Mine" }),
      run(removeManager, drew, { associationId, personId: casey.id, reason: "No, mine" }),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect((await getManagerTeam(database, associationId)).managers).toHaveLength(1);
  });

  it("counts only Managers who can sign in: a demo's fictional Manager can't be the last", async () => {
    const { run, mailer } = setup();
    const { associationId } = await createTestAssociation(run, { demo: true });
    const presenter = await invitedManager({ run, mailer }, associationId, "Presenter");
    const dana = randomUUID();
    await run(addFictionalManager, STAFF, {
      associationId,
      personId: dana,
      name: "Dana Fictional",
      email: `dana-${dana.slice(0, 8)}@example.com`,
    });
    const other = await invitedManager({ run, mailer }, associationId, "Other Presenter");

    await run(removeManager, presenter, { associationId, personId: other.id, reason: "Demo over" });
    await run(removeManager, presenter, { associationId, personId: dana, reason: "Not needed" });
    expect((await getManagerTeam(database, associationId)).managers.map((m) => m.name)).toEqual(["Presenter"]);

    const again = randomUUID();
    await run(addFictionalManager, STAFF, {
      associationId,
      personId: again,
      name: "Another Fictional",
      email: `fiction-${again.slice(0, 8)}@example.com`,
    });
    // Only the fictional Manager would be left, and nobody could sign in.
    const fiction = { kind: "manager" as const, id: again, name: "Another Fictional" };
    await expect(
      run(removeManager, fiction, { associationId, personId: presenter.id, reason: "Gone" }),
    ).rejects.toThrow("Presenter is the last Manager of this Association, so they can't be removed.");
  });

  it("lets a removed Manager be invited back", async () => {
    const { run, mailer } = setup();
    const { associationId } = await createTestAssociation(run);
    const casey = await invitedManager({ run, mailer }, associationId, "Casey Manager");
    const drew = await invitedManager({ run, mailer }, associationId, "Drew Manager");
    await run(removeManager, casey, { associationId, personId: drew.id, reason: "Parental leave" });

    await run(inviteManager, casey, { associationId, email: drew.email });
    await run(acceptManagerInvitation, { kind: "person", id: drew.id, name: drew.name }, {
      associationId,
      token: invitationToken(mailer, drew.email),
    });
    expect(await managedAssociations(database, drew.id)).toMatchObject([{ id: associationId }]);
    const team = await getManagerTeam(database, associationId);
    expect(team.managers.map((m) => m.name)).toEqual(["Casey Manager", "Drew Manager"]);
    expect(team.removed).toMatchObject([{ name: "Drew Manager", reason: "Parental leave" }]);
  });
});

describe("a change of Management Firm (D-067)", () => {
  async function changeFirm(overrides: Partial<FirmChange> = {}) {
    const people = setup();
    const { associationId } = await createTestAssociation(people.run);
    const casey = await invitedManager(people, associationId, "Casey Outgoing");
    const drew = await invitedManager(people, associationId, "Drew Outgoing");
    await people.run(editAssociationRecord, casey, {
      associationId,
      changes: { firmName: "Old Firm LLC", firmPhone: "239-555-0100", firmEmail: "office@oldfirm.test" },
    });
    // An invitation the outgoing firm sent, still open.
    const friendEmail = uniqueEmail("old-friend");
    await people.run(inviteManager, casey, { associationId, email: friendEmail });

    const staff = await staffMember("Sam Staff");
    const services = staffServices(new FakeClock(people.clock.now()));
    const incomingEmail = uniqueEmail("incoming");
    const input: FirmChange = {
      authorisingDirector: " Ari Director ",
      instructionUploadId: await upload(files, associationId, PDF, "application/pdf"),
      instructionFileName: "Board letter.pdf",
      firmName: " New Firm Inc. ",
      firmAddress: "1 Main Street, Fort Myers",
      firmPhone: "239-555-0199",
      firmEmail: "",
      managerEmail: ` ${incomingEmail.toUpperCase()} `,
      ...overrides,
    };
    const result = await changeManagementFirm(services, staff, associationId, input);
    return { people, services, staff, associationId, casey, drew, friendEmail, incomingEmail, result };
  }

  it("records the instruction and director, removes the outgoing Managers and invites the incoming one", async () => {
    const { people, services, staff, associationId, casey, drew, friendEmail, incomingEmail, result } =
      await changeFirm();
    expect(result.removed).toBe(2);

    // The outgoing Managers lose access at once.
    expect(await managedAssociations(database, casey.id)).toEqual([]);
    expect(await managedAssociations(database, drew.id)).toEqual([]);
    expect((await getManagerTeam(database, associationId)).removed).toMatchObject([
      { name: "Casey Outgoing", reason: "The Management Firm changed, on Ari Director's written instruction.", byFirmChange: true },
      { name: "Drew Outgoing", byFirmChange: true },
    ]);

    // The firm on file is replaced, the old firm's e-mail cleared.
    expect(await getAssociationRecord(database, associationId)).toMatchObject({
      firmName: "New Firm Inc.",
      firmAddress: "1 Main Street, Fort Myers",
      firmPhone: "239-555-0199",
      firmEmail: null,
    });

    // One Mercurius activity entry, with the instruction kept as the Association's file.
    const [entry] = await listMercuriusActivity(database, associationId);
    expect(entry).toMatchObject({
      actor: { kind: "staff", id: staff.id, name: "Sam Staff" },
      command: "association.change_firm",
      detail: {
        authorisingDirector: "Ari Director",
        instructionFileName: "Board letter.pdf",
        from: { name: "Old Firm LLC", phone: "239-555-0100" },
        to: { name: "New Firm Inc.", phone: "239-555-0199", email: null },
        removedManagers: [
          { personId: casey.id, name: "Casey Outgoing" },
          { personId: drew.id, name: "Drew Outgoing" },
        ],
        email: incomingEmail,
      },
    });
    const fileId = String((entry!.detail as { instructionFileId: string }).instructionFileId);
    const kept = await database.inAssociation(associationId, (tx) => files.read(tx, fileId));
    expect(kept?.file).toMatchObject({ contentType: "application/pdf", fileName: "Board letter.pdf" });
    expect(Buffer.from(kept!.bytes).equals(Buffer.from(PDF))).toBe(true);

    // Staff see the change; the outgoing firm's invitation is withdrawn.
    const facts = await getAssociationSetup(services.database, associationId, services.clock.now());
    expect(facts).toMatchObject({
      managers: [],
      firm: { name: "New Firm Inc.", phone: "239-555-0199" },
      firmChanges: [
        {
          authorisingDirector: "Ari Director",
          instructionFileName: "Board letter.pdf",
          outgoingFirmName: "Old Firm LLC",
          incomingFirmName: "New Firm Inc.",
          incomingManagerEmail: incomingEmail,
        },
      ],
    });
    const invitations = await listManagerInvitations(database, associationId, people.clock.now());
    expect(invitations.find((i) => i.email === friendEmail)?.status).toBe("withdrawn");
    expect(invitations.find((i) => i.email === incomingEmail)?.status).toBe("open");
    const friendToken = invitationToken(people.mailer, friendEmail);
    expect(await viewInvitation(database, friendToken, people.clock.now())).toMatchObject({ status: "withdrawn" });
    await expect(
      acceptAsNewLogin(people, browser(), { token: friendToken, name: "Old Friend", camLicenceNumber: "CAM 9", password: PASSWORD }),
    ).resolves.toMatchObject({
      kind: "refused",
      message: expect.stringContaining("withdrawn when the Association changed its Management Firm"),
    });

    // The incoming Manager accepts 02's invitation as any Manager does.
    const accepted = await acceptAsNewLogin(people, browser(), {
      token: invitationToken(services.mailer, incomingEmail),
      name: "Ingrid Incoming",
      camLicenceNumber: "CAM 77",
      password: PASSWORD,
    });
    expect(accepted.kind).toBe("enrolling");
    expect((await getManagerTeam(database, associationId)).managers.map((m) => m.name)).toEqual(["Ingrid Incoming"]);
  });

  it("refuses without the instruction, a director or the incoming Manager, writing nothing", async () => {
    const people = setup();
    const { associationId } = await createTestAssociation(people.run);
    const casey = await invitedManager(people, associationId, "Casey Manager");
    const services = staffServices(new FakeClock(people.clock.now()));
    const staff = await staffMember();
    const input: FirmChange = {
      authorisingDirector: "",
      instructionUploadId: null,
      instructionFileName: null,
      firmName: "",
      firmAddress: "",
      firmPhone: "",
      firmEmail: "not an address",
      managerEmail: "",
    };
    await expect(changeManagementFirm(services, staff, associationId, input)).rejects.toThrow(
      "Enter the director's name. Choose the director's written instruction. Enter the incoming Management Firm's name. Enter the firm's e-mail address, or leave it blank. Enter the incoming Manager's e-mail address.",
    );
    await expect(
      changeManagementFirm(services, staff, associationId, {
        ...input,
        authorisingDirector: "Ari Director",
        instructionUploadId: await upload(files, associationId, PDF, "application/pdf"),
        firmName: "New Firm",
        firmEmail: "",
        managerEmail: casey.email,
      }),
    ).rejects.toThrow(`${casey.email} is already a Manager of Test Lakes Homeowners' Association, Inc.`);
    expect((await getManagerTeam(database, associationId)).managers.map((m) => m.name)).toEqual(["Casey Manager"]);
    expect(await listMercuriusActivity(database, associationId)).not.toContainEqual(
      expect.objectContaining({ command: "association.change_firm" }),
    );
  });
});

describe("a staff reset of a Manager's second factor (D-126)", () => {
  it("signs them out, has them enrol again and is Mercurius activity on each of their Associations", async () => {
    const people = setup();
    const first = await createTestAssociation(people.run);
    const second = await createTestAssociation(people.run);

    // An enrolled Manager of both Associations.
    const email = uniqueEmail("lost-phone");
    await people.run(inviteManager, STAFF, { associationId: first.associationId, email });
    let request = browser();
    const accepted = await acceptAsNewLogin(people, request, {
      token: invitationToken(people.mailer, email),
      name: "Lee Lostphone",
      camLicenceNumber: "CAM 5",
      password: PASSWORD,
    });
    if (accepted.kind !== "enrolling") throw new Error(`Not enrolling: ${JSON.stringify(accepted)}`);
    request = keep(request, accepted);
    request = keep(
      request,
      await completeEnrolment(people, request, { code: totpCode(setupKeyFromUri(accepted.enrolment.totpUri)) }),
    );
    const lee = await signedInPerson(people, request.headers);
    expect(lee).toMatchObject({ twoFactorEnabled: true });
    await people.run(inviteManager, STAFF, { associationId: second.associationId, email });
    await people.run(acceptManagerInvitation, { kind: "person", id: lee!.id, name: lee!.name }, {
      associationId: second.associationId,
      token: invitationToken(people.mailer, email),
    });
    // A third Association they were removed from gets no entry.
    const third = await createTestAssociation(people.run);
    const keeper = await invitedManager(people, third.associationId, "Kim Keeper");
    await people.run(inviteManager, STAFF, { associationId: third.associationId, email });
    await people.run(acceptManagerInvitation, { kind: "person", id: lee!.id, name: lee!.name }, {
      associationId: third.associationId,
      token: invitationToken(people.mailer, email),
    });
    await people.run(removeManager, keeper, { associationId: third.associationId, personId: lee!.id, reason: "Moved" });

    const services = staffServices(new FakeClock(people.clock.now()));
    const staff = await staffMember("Riley Staff");
    await expect(resetManagerSecondFactor(services, staff, lee!.id, "  ")).rejects.toThrow(
      "Say whom you phoned at the Management Firm, on which number, and what they confirmed.",
    );
    const facts = await getAssociationSetup(services.database, first.associationId, services.clock.now());
    expect(facts?.managers).toMatchObject([{ personId: lee!.id, twoFactorEnabled: true }]);

    const { associations } = await resetManagerSecondFactor(
      services,
      staff,
      lee!.id,
      "Phoned Jordan at Bayline on 239-555-0100, who confirmed Lee lost their phone",
    );
    expect(associations).toBe(2);

    // Signed out everywhere, and enrols again at the next sign-in.
    expect(await signedInPerson(people, request.headers)).toBeNull();
    const again = await signIn(people, browser(), { email, password: PASSWORD });
    expect(again.kind).toBe("enrol");

    for (const { associationId } of [first, second]) {
      expect((await listMercuriusActivity(database, associationId))[0]).toMatchObject({
        actor: { kind: "staff", id: staff.id, name: "Riley Staff" },
        command: "manager.reset_second_factor",
        detail: {
          personId: lee!.id,
          name: "Lee Lostphone",
          phoneCheck: "Phoned Jordan at Bayline on 239-555-0100, who confirmed Lee lost their phone",
        },
      });
    }
    expect(await listMercuriusActivity(database, third.associationId)).not.toContainEqual(
      expect.objectContaining({ command: "manager.reset_second_factor" }),
    );
  });

  it("is refused for someone who manages nothing now", async () => {
    const people = setup();
    const { associationId } = await createTestAssociation(people.run);
    const casey = await invitedManager(people, associationId, "Casey Manager");
    const drew = await invitedManager(people, associationId, "Drew Manager");
    await people.run(removeManager, casey, { associationId, personId: drew.id, reason: "Left" });

    const services = staffServices(new FakeClock(people.clock.now()));
    await expect(resetManagerSecondFactor(services, await staffMember(), drew.id, "Phoned the firm")).rejects.toThrow(
      "They aren't a Manager now.",
    );
  });
});
