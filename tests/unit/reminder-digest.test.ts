import { describe, expect, it } from "vitest";

import { digestDayAt, digestEmail, digestFor, digestRecordName, digestState } from "@/server/reminders/digest";
import type { Due, Reminder, ReminderGroup, ReminderRecord } from "@/server/reminders/reminders";

/**
 * The weekday digest (D-137, D-138): when a weekday's digest is due, whether
 * anything changed since the last run, what the e-mail lists, and that it names
 * records without their contents.
 */

const EASTERN = "America/New_York";
// Monday 1 March 2027 in US Eastern (EST, UTC−5).
const MONDAY_0700 = new Date("2027-03-01T12:00:00Z");
const LAUNCHED = new Date("2027-02-01T15:00:00Z");

function reminder(key: string, group: ReminderGroup, parts: { record?: Partial<ReminderRecord>; title?: string; due?: Due } = {}): Reminder {
  const record: ReminderRecord = { kind: "bid_request", id: key, name: `Record ${key}`, ...parts.record };
  return {
    key,
    code: "B1",
    kind: "condition",
    title: parts.title ?? `Do ${key}`,
    record,
    href: `/associations/a/bid-requests/${key}`,
    due: parts.due ?? (group === "later" ? null : { kind: "date", on: "2027-03-03" }),
    group,
    noActionNeeded: false,
    notDone: false,
    lastActed: null,
  };
}

describe("when a digest is due", () => {
  it("is due from 7:00 a.m. on a weekday in the Association's time zone", () => {
    expect(digestDayAt(new Date(MONDAY_0700.getTime() - 60_000), EASTERN, LAUNCHED)).toBeNull();
    expect(digestDayAt(MONDAY_0700, EASTERN, LAUNCHED)).toBe("2027-03-01");
    // A run missed at 7:00 still goes out later that day.
    expect(digestDayAt(new Date("2027-03-02T03:00:00Z"), EASTERN, LAUNCHED)).toBe("2027-03-01");
  });

  it("is never due at a weekend", () => {
    expect(digestDayAt(new Date("2027-02-27T12:00:00Z"), EASTERN, LAUNCHED)).toBeNull();
    expect(digestDayAt(new Date("2027-02-28T20:00:00Z"), EASTERN, LAUNCHED)).toBeNull();
  });

  it("follows the Association's own clock, across daylight saving", () => {
    // Central is an hour behind: 7:00 a.m. there is 13:00 UTC in winter.
    expect(digestDayAt(MONDAY_0700, "America/Chicago", LAUNCHED)).toBeNull();
    expect(digestDayAt(new Date("2027-03-01T13:00:00Z"), "America/Chicago", LAUNCHED)).toBe("2027-03-01");
    // After the spring change (14 March 2027), 7:00 a.m. Eastern is 11:00 UTC.
    expect(digestDayAt(new Date("2027-03-15T11:00:00Z"), EASTERN, LAUNCHED)).toBe("2027-03-15");
  });

  it("starts the weekday after launch: a launch after 7:00 a.m. waits for the next weekday", () => {
    const launchedAtTen = new Date("2027-03-01T15:00:00Z");
    expect(digestDayAt(new Date("2027-03-01T16:00:00Z"), EASTERN, launchedAtTen)).toBeNull();
    expect(digestDayAt(new Date("2027-03-02T12:00:00Z"), EASTERN, launchedAtTen)).toBe("2027-03-02");
  });
});

describe("whether anything changed since the last digest", () => {
  it("sends everything open the first time, and nothing when nothing is open", () => {
    const first = digestFor(null, [reminder("a", "overdue"), reminder("b", "later")]);
    expect(first?.overdue.map((l) => [l.reminder.key, l.isNew])).toEqual([["a", true]]);
    expect(first?.later.map((l) => l.reminder.key)).toEqual(["b"]);
    expect(digestFor(null, [])).toBeNull();
  });

  it("sends nothing when every Reminder is as it was, or only cleared", () => {
    const previous = { a: "overdue", b: "due_soon", c: "later", gone: "overdue" } as const;
    expect(digestFor(previous, [reminder("a", "overdue"), reminder("b", "due_soon"), reminder("c", "later")])).toBeNull();
  });

  it("sends when a Reminder is new, even with no deadline", () => {
    const digest = digestFor({ a: "overdue" }, [reminder("a", "overdue"), reminder("b", "later")]);
    expect(digest).not.toBeNull();
    expect(digest!.overdue.map((l) => [l.reminder.key, l.isNew])).toEqual([["a", false]]);
    expect(digest!.later.map((l) => [l.reminder.key, l.isNew])).toEqual([["b", true]]);
  });

  it("sends when a Reminder became due within 7 days, or overdue", () => {
    expect(digestFor({ a: "later" }, [reminder("a", "due_soon")])?.dueSoon).toHaveLength(1);
    expect(digestFor({ a: "due_soon" }, [reminder("a", "overdue")])?.overdue).toHaveLength(1);
    expect(digestFor({ a: "later" }, [reminder("a", "overdue")])?.overdue).toHaveLength(1);
  });

  it("sends nothing when a Reminder only became less urgent", () => {
    expect(digestFor({ a: "overdue" }, [reminder("a", "due_soon")])).toBeNull();
    expect(digestFor({ a: "due_soon" }, [reminder("a", "later")])).toBeNull();
  });

  it("lists every overdue and due-soon Reminder, but only the new ones under Later", () => {
    const digest = digestFor({ a: "overdue", b: "due_soon", c: "later" }, [
      reminder("a", "overdue"),
      reminder("b", "due_soon"),
      reminder("c", "later"),
      reminder("d", "later"),
    ]);
    expect(digest!.overdue.map((l) => l.reminder.key)).toEqual(["a"]);
    expect(digest!.dueSoon.map((l) => l.reminder.key)).toEqual(["b"]);
    expect(digest!.later.map((l) => l.reminder.key)).toEqual(["d"]);
  });

  it("keeps only each Reminder's key and group", () => {
    expect(digestState([reminder("a", "overdue"), reminder("b", "later")])).toEqual({ a: "overdue", b: "later" });
  });
});

describe("the e-mail", () => {
  const digest = digestFor({ old: "later" }, [
    reminder("old", "overdue", { record: { name: "Pool resurfacing" }, title: "Close bidding: the bid due date has passed", due: { kind: "date", on: "2027-02-26" } }),
    reminder("req", "due_soon", {
      record: { kind: "access_request", name: "Access Request from Grace Hopper" },
      title: "Grant or refuse the Access Request",
      due: { kind: "date", on: "2027-03-05" },
    }),
    reminder("tray", "later", { record: { kind: "unsorted", name: "Unsorted tray" }, title: "1 unsorted document: sort each into its section", due: null }),
  ])!;
  const email = digestEmail({
    digest,
    associationId: "a",
    associationName: "Test Lakes",
    timeZone: EASTERN,
    workspaceOrigin: "https://app.example.test",
  });

  it("counts what it lists in the subject", () => {
    expect(email.subject).toBe("Needs attention at Test Lakes: 1 overdue, 1 due within 7 days, 1 new");
  });

  it("gives each line its record, what is needed, when, and a link", () => {
    expect(email.text).toContain(
      [
        "Overdue (1)",
        "",
        "Pool resurfacing",
        "Close bidding: the bid due date has passed. Due February 26, 2027.",
        "https://app.example.test/associations/a/bid-requests/old",
      ].join("\n"),
    );
    expect(email.text).toContain(
      ["New: Unsorted tray", "1 unsorted document: sort each into its section. No deadline."].join("\n"),
    );
    expect(email.text).toContain("https://app.example.test/associations/a/record#digest-heading");
  });

  it("leaves out the name of the person who sent an Access Request", () => {
    expect(digestRecordName(digest.dueSoon[0]!.reminder)).toBe("Access Request");
    expect(email.text).toContain("New: Access Request\nGrant or refuse the Access Request. Due March 5, 2027.");
    expect(email.text).not.toContain("Grace Hopper");
  });
});
