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
 * Reminders against real records (D-133 to D-135): Heron Reach at R, opening an
 * event Reminder's record, and the records that clear N1 and B1.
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
  it("shows B1 under Overdue and N1 under Due within 7 days at R, each with who last acted", async () => {
    const reminders = await listReminders(database, associationId, R);
    expect(reminders.filter((r) => r.code !== "B3").map((r) => [r.code, r.group])).toEqual([
      ["B1", "overdue"],
      ["N1", "due_soon"],
    ]);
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
    expect((await listReminders(database, associationId, R)).map((r) => r.code)).toEqual(["B1", "N1"]);

    // Opening it again writes nothing: there's nothing left to clear.
    const entries = (await listAuditEntries(database, associationId)).filter((e) => e.command === "reminder.record_opened");
    expect(entries).toHaveLength(1);
    expect(entries[0]?.detail).toEqual({ recordKind: "bid_request", recordId: landscapeId, cleared: [`B3:${landscapeId}`] });
    await openRecord(services, DANA_WHITFIELD, associationId, { kind: "bid_request", id: landscapeId }, R);
    expect((await listAuditEntries(database, associationId)).filter((e) => e.command === "reminder.record_opened")).toHaveLength(1);
  });

  it("refuses No action needed on B1 and N1, which clear only once done", async () => {
    const reason = "The Board wants to wait for one more Bid";
    expect(await refusal(run(recordNoActionNeeded, DANA_WHITFIELD, { associationId, key: `B1:${landscapeId}`, reason }))).toBe(
      "“Close bidding: the bid due date has passed” can't be marked No action needed: it clears only once it is done.",
    );
    expect(await refusal(run(recordNoActionNeeded, DANA_WHITFIELD, { associationId, key: `N1:${draftNoticeId}`, reason }))).toBe(
      "“Publish the draft Notice” can't be marked No action needed: it clears only once it is done.",
    );
    expect(await refusal(run(recordNoActionNeeded, DANA_WHITFIELD, { associationId, key: "B1:nothing", reason }))).toBe(
      "That Reminder is no longer open.",
    );
  });

  it("clears B1 when bidding closes and N1 when the Notice is Published", async () => {
    await run(closeBidding, DANA_WHITFIELD, {
      associationId,
      bidRequestId: landscapeId,
      closedOn: "2026-11-16",
      authorisingDirector: MARJORIE_KEANE,
    });
    expect((await listReminders(database, associationId, R)).map((r) => r.code)).toEqual(["N1"]);

    await run(publishNotice, DANA_WHITFIELD, { associationId, noticeId: draftNoticeId });
    expect(await listReminders(database, associationId, R)).toEqual([]);
  });
});
