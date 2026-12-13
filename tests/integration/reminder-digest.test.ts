import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { wordsFor } from "@/lib/words";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { FakeClock } from "@/server/clock/clock";
import { createDatabase } from "@/server/db/database";
import { listEmailCopies } from "@/server/mail/outbox";
import { MemoryTransport } from "@/server/mail/transport";
import { accessRequestStatement, submitAccessRequest } from "@/server/owner-area/access-requests";
import { DIGEST_EMAIL_KIND, sendReminderDigests } from "@/server/reminders/digest-job";
import { applyRosterUpload } from "@/server/roster/commands";
import { rosterCsv } from "./owner-support";
import { createTestAssociation, invitedManager, testServices, uniqueEmail } from "./support";

/**
 * The weekday digest e-mail against real records, with the clock fake (D-137,
 * D-138): sent only when something changed, one per Manager, never at a
 * weekend, never before launch, never for a demo, switched off per
 * Association, and a kept copy with no record contents.
 */

const database = createDatabase();
afterAll(() => database.close());

const ORIGIN = "https://app.example.test";
// US Eastern (Lee County) is UTC−5 until 14 March 2027.
const at = (local: string) => new Date(`${local}-05:00`);

const NAME = "Test Lakes";
const REQUESTER = { name: "Grace Hopper", propertyAddress: "13 Egret Run", email: uniqueEmail("requester") };

async function setUp({ demo = false } = {}) {
  // Wednesday 3 March 2027, before 7:00 a.m.
  const clock = new FakeClock(at("2027-03-03T06:00:00"));
  const services = testServices({ database, clock });
  const { associationId } = await createTestAssociation(services.run, { demo });
  const manager = await invitedManager(services, associationId, "Morgan Reyes");
  const colleague = await invitedManager(services, associationId, "Sam Ortiz");
  await services.run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: NAME, firmName: "Lakeside Management", firmPhone: "(239) 555-0199" },
  });
  await services.run(applyRosterUpload, manager, { associationId, csv: rosterCsv() });

  const digests = new MemoryTransport();
  const job = () => sendReminderDigests({ database, clock, mailer: digests, workspaceOrigin: ORIGIN, only: associationId });
  const launch = () =>
    services.run(launchSite, manager, {
      associationId,
      authorisingDirector: "A Director",
      previousWebsite: { kind: "address", address: "https://old-test-lakes.example.org" },
    });
  return { clock, services, associationId, manager, colleague, digests, job, launch };
}

describe("the weekday digest", { timeout: 120_000 }, () => {
  let setup: Awaited<ReturnType<typeof setUp>>;

  beforeAll(async () => {
    setup = await setUp();
  }, 120_000);

  it("is not sent before launch, nor on launch day after 7:00 a.m.", async () => {
    const { clock, job, launch, digests } = setup;
    clock.set(at("2027-03-03T07:30:00"));
    expect(await job()).toEqual({ ran: [], emailed: [], failed: [] });

    clock.set(at("2027-03-03T10:00:00"));
    await launch();
    clock.set(at("2027-03-03T11:00:00"));
    expect((await job()).ran).toEqual([]);
    expect(digests.sent).toEqual([]);
  });

  it("goes to each Manager at 7:00 a.m. the next weekday, listing everything open as new", async () => {
    const { clock, job, digests, associationId, manager, colleague } = setup;
    clock.set(at("2027-03-04T06:59:00"));
    expect((await job()).ran).toEqual([]);

    clock.set(at("2027-03-04T07:00:00"));
    expect(await job()).toEqual({ ran: [associationId], emailed: [associationId], failed: [] });
    // One each, to each Manager alone.
    expect(digests.sent.map((email) => email.to).sort()).toEqual([[colleague.email], [manager.email]].sort());

    const [email] = digests.to(manager.email);
    expect(email!.subject).toMatch(/^Needs attention at Test Lakes: /);
    // The documents lines are due at launch, so overdue at once (D-217).
    expect(email!.text).toContain(
      ["New: Bylaws", "Missing: publish the base document. Due March 3, 2027 at 10:00 AM EST."].join("\n"),
    );
    expect(email!.text.indexOf("New: Bylaws")).toBeLessThan(email!.text.indexOf("Due within 7 days ("));
    // L2 is due 7 days after launch, so due within 7 days from the start.
    expect(email!.text).toContain(
      [
        "New: Public Site",
        "Retire or redirect the previous website, https://old-test-lakes.example.org. Due March 10, 2027.",
        `${ORIGIN}/associations/${associationId}/homepage`,
      ].join("\n"),
    );
  });

  it("runs once a day", async () => {
    const { clock, job, digests } = setup;
    clock.set(at("2027-03-04T09:00:00"));
    expect((await job()).ran).toEqual([]);
    expect(digests.sent).toHaveLength(2);
  });

  it("sends nothing the next weekday when nothing changed", async () => {
    const { clock, job, digests, associationId } = setup;
    clock.set(at("2027-03-05T07:15:00"));
    expect(await job()).toEqual({ ran: [associationId], emailed: [], failed: [] });
    expect(digests.sent).toHaveLength(2);
  });

  it("never runs at a weekend, and on Monday sends what is new since Friday", async () => {
    const { clock, job, digests, services, associationId, manager } = setup;
    clock.set(at("2027-03-06T09:00:00"));
    await services.run(submitAccessRequest, { kind: "person", id: randomUUID(), name: REQUESTER.name }, {
      associationId,
      ...REQUESTER,
      statement: accessRequestStatement(NAME, wordsFor("720")),
    });
    clock.set(at("2027-03-06T10:00:00"));
    expect((await job()).ran).toEqual([]);
    clock.set(at("2027-03-07T10:00:00"));
    expect((await job()).ran).toEqual([]);
    expect(digests.sent).toHaveLength(2);

    clock.set(at("2027-03-08T07:00:00"));
    expect((await job()).emailed).toEqual([associationId]);
    const monday = digests.to(manager.email).at(-1)!;
    // Received on Saturday, so due the 5th business day counting from Monday.
    expect(monday.text).toContain("New: Access Request\nGrant or refuse the Access Request. Due March 12, 2027.");
    // Still open, but not new: listed without the mark.
    expect(monday.text).toContain("\nPublic Site\nRetire or redirect the previous website");
  });

  it("sends when a Reminder becomes overdue", async () => {
    const { clock, job, digests, associationId, manager } = setup;
    clock.set(at("2027-03-09T07:00:00"));
    await job();
    clock.set(at("2027-03-10T07:00:00"));
    await job();
    const before = digests.to(manager.email).length;

    // L2 was due on Wednesday 10 March, so it is overdue once that day ends.
    clock.set(at("2027-03-11T07:00:00"));
    expect((await job()).emailed).toEqual([associationId]);
    const thursday = digests.to(manager.email).at(-1)!;
    expect(digests.to(manager.email)).toHaveLength(before + 1);
    const overdue = thursday.text.slice(thursday.text.indexOf("Overdue ("), thursday.text.indexOf("Due within 7 days ("));
    expect(overdue).toContain("Public Site\nRetire or redirect the previous website");
  });

  it("keeps a copy of each with no record contents or Roster data", async () => {
    const { associationId } = setup;
    const copies = (await listEmailCopies(database, associationId)).filter((copy) => copy.kind === DIGEST_EMAIL_KIND);
    expect(copies.length).toBeGreaterThanOrEqual(4);
    expect(copies.every((copy) => copy.status === "Sent")).toBe(true);
    for (const copy of copies) {
      for (const secret of [REQUESTER.name, REQUESTER.propertyAddress, REQUESTER.email, "Ada Lovelace", "Egret Run", "Sandpiper"]) {
        expect(copy.body).not.toContain(secret);
      }
    }
  });

  it("is turned off for the Association by its switch, and back on", async () => {
    const { clock, job, digests, services, associationId, manager } = setup;
    await services.run(editAssociationRecord, manager, { associationId, changes: { digestEmail: false } });
    clock.set(at("2027-03-12T09:00:00"));
    await services.run(submitAccessRequest, { kind: "person", id: randomUUID(), name: "Lin Existing" }, {
      associationId,
      name: "Lin Existing",
      propertyAddress: "17 Egret Run",
      email: uniqueEmail("requester"),
      statement: accessRequestStatement(NAME, wordsFor("720")),
    });
    const sent = digests.sent.length;
    clock.set(at("2027-03-15T07:00:00"));
    expect((await job()).ran).toEqual([]);
    expect(digests.sent).toHaveLength(sent);

    // Back on, the next digest compares with the last one sent, so what arose meanwhile is new.
    await services.run(editAssociationRecord, manager, { associationId, changes: { digestEmail: true } });
    clock.set(at("2027-03-16T07:00:00"));
    expect((await job()).emailed).toEqual([associationId]);
  });
});

describe("a demo Association", { timeout: 120_000 }, () => {
  it("never gets the digest, launched or not", async () => {
    const { clock, job, launch, digests, associationId } = await setUp({ demo: true });
    clock.set(at("2027-03-03T10:00:00"));
    await launch();
    clock.set(at("2027-03-04T07:00:00"));
    expect(await job()).toEqual({ ran: [], emailed: [], failed: [] });
    expect(digests.sent).toEqual([]);
    const copies = await listEmailCopies(database, associationId);
    expect(copies.filter((copy) => copy.kind === DIGEST_EMAIL_KIND)).toEqual([]);
  });
});
