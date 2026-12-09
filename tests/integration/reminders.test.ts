import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { listAuditEntries } from "@/server/associations/queries";
import { closeBidding } from "@/server/bid-requests/closing";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { publishNotice } from "@/server/notices/commands";
import { openRecord, recordNoActionNeeded } from "@/server/reminders/commands";
import { listReminders } from "@/server/reminders/queries";
import { DANA_WHITFIELD, MARJORIE_KEANE, seedHeronReach } from "@/seed/heron-reach";
import { uniqueSubdomain } from "./support";

/**
 * Reminders against real records (D-133 to D-135, D-139, D-147): Heron Reach at
 * R, its documents lines among the rest, opening an event Reminder's record, No
 * action needed on a judgement call, and the records that clear N1 and B1 and
 * raise B2.
 */

const database = createDatabase();
afterAll(() => database.close());

// R pinned as in the seed's own tests: 16 November 2026, 14:00 US Eastern.
const R = new Date("2026-11-16T19:00:00Z");
const clock = new FakeClock(R);
const run = createCommandRunner({ database, clock });

let associationId: string;
let landscapeId: string;
let draftNoticeId: string;

beforeAll(async () => {
  ({ associationId } = await seedHeronReach({
    database,
    clock: new FakeClock(R),
    resetMoment: R,
    subdomain: uniqueSubdomain("heronreach"),
  }));
  const reminders = await listReminders(database, associationId, R);
  landscapeId = reminders.find((r) => r.code === "B1")!.record.id;
  draftNoticeId = reminders.find((r) => r.code === "N1")!.record.id;
}, 120_000);

async function refusal(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (error instanceof CommandRefused) return error.message;
    throw error;
  }
  throw new Error("The command was not refused.");
}

describe("Reminders on the Heron Reach seed", { timeout: 60_000 }, () => {
  it("shows B1 under Overdue, A1 ×2 and N1 under Due within 7 days, and B5, S5, S6, B3 and S11 under Later at R", async () => {
    const reminders = await listReminders(database, associationId, R);
    expect(reminders.map((r) => [r.code, r.group])).toEqual([
      ["B1", "overdue"],
      ["A1", "due_soon"],
      ["A1", "due_soon"],
      ["N1", "due_soon"],
      ["B5", "later"],
      ["S5", "later"],
      ["S6", "later"],
      ["B3", "later"],
      ["S11", "later"],
    ]);
    // The tenant asked on Friday R−3 and the owner on Sunday R−1: both are due Friday R+4.
    const accessRequests = reminders.filter((r) => r.code === "A1");
    expect(accessRequests.map((r) => r.due)).toEqual([
      { kind: "date", on: "2026-11-20" },
      { kind: "date", on: "2026-11-20" },
    ]);
    expect(accessRequests.map((r) => r.record.name)).toContain("Access Request from Jordan Pike");
    // Gulfline's Contract is being re-bid, so only Estero Aquatic's is ending: due R+10.
    expect(reminders.find((r) => r.code === "B5")).toMatchObject({
      record: { kind: "contract", name: "Estero Aquatic Management: Lake and wetland maintenance" },
      due: { kind: "date", on: "2026-11-26" },
      noActionNeeded: true,
      lastActed: { name: DANA_WHITFIELD.name },
    });
  });

  it("leaves open the insurance expiring at R+20, Tasha Brooks's certificate at R+50 and the unsorted file, and no L2", async () => {
    const reminders = await listReminders(database, associationId, R);
    expect(reminders.find((r) => r.code === "S5")).toMatchObject({
      record: { kind: "association_document", name: "Commercial general liability policy" },
      due: { kind: "date", on: "2026-12-06" },
      lastActed: { name: DANA_WHITFIELD.name },
    });
    expect(reminders.find((r) => r.code === "S6")).toMatchObject({
      record: { kind: "director", name: "Tasha Brooks, director" },
      due: { kind: "date", on: "2027-01-05" },
    });
    expect(reminders.find((r) => r.code === "S11")).toMatchObject({
      record: { kind: "unsorted", id: associationId },
      title: "1 unsorted document: sort each into its section",
      due: null,
    });
    // Launched at R−90 with no previous website, the contracts line ticked (D-153).
    expect(reminders.map((r) => r.code)).not.toContain("L2");
    expect(reminders.map((r) => r.code)).not.toContain("L1");
  });

  it("raises S3 for the next fiscal year's budget 30 days before it starts, under Later", async () => {
    const reminders = await listReminders(database, associationId, new Date("2026-12-02T17:00:00Z"));
    expect(reminders.find((r) => r.code === "S3")).toMatchObject({
      title: "Publish the adopted budget for fiscal year 2027 (January to December 2027)",
      due: { kind: "date", on: "2027-01-01" },
      group: "later",
    });
  });

  it("names who last acted on each record", async () => {
    const reminders = await listReminders(database, associationId, R);
    expect(reminders.find((r) => r.code === "B1")).toMatchObject({
      record: { kind: "bid_request", name: expect.stringContaining("Common-area landscape maintenance") },
      href: `/associations/${associationId}/bid-requests/${landscapeId}`,
      lastActed: { name: DANA_WHITFIELD.name },
    });
    expect(reminders.find((r) => r.code === "N1")).toMatchObject({
      href: `/associations/${associationId}/notices/${draftNoticeId}`,
      due: { kind: "instant", at: new Date("2026-11-21T23:30:00Z") },
      lastActed: { name: DANA_WHITFIELD.name },
    });
  });

  it("raises the landscape Referrals as an event Reminder, which opening the Bid Request clears for every Manager", async () => {
    const before = await listReminders(database, associationId, R);
    expect(before.find((r) => r.code === "B3")).toMatchObject({ record: { id: landscapeId }, group: "later", due: null });

    const services = { database, run };
    const stillOpen = await openRecord(services, DANA_WHITFIELD, associationId, { kind: "bid_request", id: landscapeId }, R);
    expect(stillOpen.map((r) => r.code)).toEqual(["B1"]);
    expect((await listReminders(database, associationId, R)).map((r) => r.code)).toEqual(["B1", "A1", "A1", "N1", "B5", "S5", "S6", "S11"]);

    // Opening it again writes nothing: there's nothing left to clear.
    const entries = (await listAuditEntries(database, associationId)).filter((e) => e.command === "reminder.record_opened");
    expect(entries).toHaveLength(1);
    expect(entries[0]?.detail).toEqual({ recordKind: "bid_request", recordId: landscapeId, cleared: [`B3:${landscapeId}`] });
    await openRecord(services, DANA_WHITFIELD, associationId, { kind: "bid_request", id: landscapeId }, R);
    expect((await listAuditEntries(database, associationId)).filter((e) => e.command === "reminder.record_opened")).toHaveLength(1);
  });

  it("clears B5 with No action needed and a reason, logged, for every Manager", async () => {
    const b5 = (await listReminders(database, associationId, R)).find((r) => r.code === "B5")!;
    const reason = "The Board will let the lake contract end and bring the work in-house.";
    await run(recordNoActionNeeded, DANA_WHITFIELD, { associationId, key: b5.key, reason });
    expect((await listReminders(database, associationId, R)).map((r) => r.code)).toEqual(["B1", "A1", "A1", "N1", "S5", "S6", "S11"]);
    const entry = (await listAuditEntries(database, associationId)).find((e) => e.command === "reminder.no_action_needed");
    expect(entry?.detail).toEqual({ reminder: b5.key, code: "B5", title: b5.title, reason });
  });

  it("refuses No action needed on B1, N1 and A1, which clear only once done", async () => {
    const reason = "The Board wants to wait for one more Bid";
    expect(await refusal(run(recordNoActionNeeded, DANA_WHITFIELD, { associationId, key: `B1:${landscapeId}`, reason }))).toBe(
      "“Close bidding: the bid due date has passed” can't be marked No action needed: it clears only once it is done.",
    );
    expect(await refusal(run(recordNoActionNeeded, DANA_WHITFIELD, { associationId, key: `N1:${draftNoticeId}`, reason }))).toBe(
      "“Publish the draft Notice” can't be marked No action needed: it clears only once it is done.",
    );
    const a1 = (await listReminders(database, associationId, R)).find((r) => r.code === "A1")!;
    expect(await refusal(run(recordNoActionNeeded, DANA_WHITFIELD, { associationId, key: a1.key, reason }))).toBe(
      "“Grant or refuse the Access Request” can't be marked No action needed: it clears only once it is done.",
    );
    expect(await refusal(run(recordNoActionNeeded, DANA_WHITFIELD, { associationId, key: "B1:nothing", reason }))).toBe(
      "That Reminder is no longer open.",
    );
  });

  it("closing the landscape bidding clears B1 and raises B2, due 7 days after close", async () => {
    await run(closeBidding, DANA_WHITFIELD, {
      associationId,
      bidRequestId: landscapeId,
      closedOn: "2026-11-16",
      authorisingDirector: MARJORIE_KEANE,
    });
    const reminders = await listReminders(database, associationId, R);
    expect(reminders.map((r) => r.code)).toEqual(["A1", "A1", "N1", "B2", "S5", "S6", "S11"]);
    expect(reminders.find((r) => r.code === "B2")).toMatchObject({
      record: { id: landscapeId },
      title: "Publish the Bid List",
      due: { kind: "date", on: "2026-11-23" },
      group: "due_soon",
    });
  });

  it("publishing the Notice clears N1 and raises its posting duty, N3", async () => {
    await run(publishNotice, DANA_WHITFIELD, { associationId, noticeId: draftNoticeId });
    const reminders = await listReminders(database, associationId, R);
    expect(reminders.map((r) => r.code)).toEqual(["A1", "A1", "N3", "B2", "S5", "S6", "S11"]);
    expect(reminders.find((r) => r.code === "N3")).toMatchObject({
      record: { id: draftNoticeId },
      kind: "checklist",
      due: { kind: "instant", at: new Date("2026-11-21T23:30:00Z") },
    });
  });
});
