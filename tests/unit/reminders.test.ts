import { describe, expect, it } from "vitest";

import { addDays, localInstant } from "@/server/clock/calendar";
import type { AgendaFlags } from "@/server/notices/deadline";
import {
  CATALOGUE,
  groupOf,
  openReminders,
  recordKey,
  reminderCounts,
  remindersOn,
  type CatalogueLine,
  type DraftNotice,
  type Due,
  type ReminderAction,
  type ReminderSnapshot,
  type SnapshotBidRequest,
} from "@/server/reminders/reminders";

/**
 * The Reminders module (D-133 to D-136, D-139): grouping by due date, the first
 * catalogue lines (N1, B1, and B3 as the first event Reminder), and the rules for
 * what clears a Reminder: its condition, opening its record after an event, No
 * action needed on judgement calls only, and Not done on overdue checklist lines
 * only.
 */

const EASTERN = "America/New_York";
// R pinned as in the Heron Reach seed tests: 16 November 2026, 14:00 US Eastern.
const R = new Date("2026-11-16T19:00:00Z");
const day = (days: number) => addDays(R, days, EASTERN);
const PLAIN: AgendaFlags = { assessment: null, parcelUseRuleChange: false, petitionReceivedOn: null };

function snapshot(parts: Partial<ReminderSnapshot> = {}): ReminderSnapshot {
  return {
    associationId: "assoc",
    timeZone: EASTERN,
    noticeSettings: { membersMeetingNoticeDays: 14, boardMeetingBylawsOwnRule: false },
    draftNotices: [],
    bidRequests: [],
    actions: [],
    lastActed: new Map(),
    ...parts,
  };
}

function draft(parts: Partial<DraftNotice> = {}): DraftNotice {
  return {
    id: "notice-1",
    meetingType: "board_meeting",
    meetingKind: "regular",
    meetingDate: "2026-11-23",
    startTime: "18:30",
    announcedBeforeAdjournment: false,
    agenda: [PLAIN],
    ...parts,
  };
}

function bidRequest(parts: Partial<SnapshotBidRequest> = {}): SnapshotBidRequest {
  return {
    id: "bid-1",
    title: "Landscape maintenance",
    state: "open",
    bidDueOn: "2026-11-15",
    lastArrival: null,
    ...parts,
  };
}

const instant = (at: Date): Due => ({ kind: "instant", at });
const date = (on: string): Due => ({ kind: "date", on });

describe("grouping by due date (D-134)", () => {
  it.each<[string, Due, string]>([
    ["no deadline", null, "later"],
    ["an instant a minute ago", instant(new Date(R.getTime() - 60_000)), "overdue"],
    ["an instant exactly now", instant(R), "due_soon"],
    ["an instant tomorrow", instant(day(1)), "due_soon"],
    ["an instant exactly 7 days ahead", instant(day(7)), "due_soon"],
    ["an instant a minute past 7 days", instant(new Date(day(7).getTime() + 60_000)), "later"],
    ["yesterday's date", date("2026-11-15"), "overdue"],
    ["today's date", date("2026-11-16"), "due_soon"],
    ["the date 7 days ahead", date("2026-11-23"), "due_soon"],
    ["the date 8 days ahead", date("2026-11-24"), "later"],
  ])("%s is %s", (_, due, group) => {
    expect(groupOf(due, R, EASTERN)).toBe(group);
  });

  it("counts a date's day in the Association's time zone, not UTC", () => {
    // 11:30 pm Eastern on the 15th is already the 16th in UTC.
    const lateEvening = localInstant("2026-11-15", "23:30", EASTERN);
    expect(groupOf(date("2026-11-15"), lateEvening, EASTERN)).toBe("due_soon");
    expect(groupOf(date("2026-11-15"), localInstant("2026-11-16", "00:01", EASTERN), EASTERN)).toBe("overdue");
  });

  it("keeps 7 days as wall-clock days across the end of daylight saving", () => {
    const beforeChange = localInstant("2026-10-30", "18:30", EASTERN);
    expect(groupOf(instant(localInstant("2026-11-06", "18:30", EASTERN)), beforeChange, EASTERN)).toBe("due_soon");
  });
});

describe("N1: a draft Notice not published (D-077, D-139)", () => {
  const n1 = (parts: Partial<DraftNotice> = {}, now = R) =>
    openReminders(snapshot({ draftNotices: [draft(parts)] }), now).filter((r) => r.code === "N1");

  it("is due by the Board Meeting's 48-hour website deadline: Heron Reach's R+7 draft is due R+5, within 7 days", () => {
    const [reminder] = n1();
    expect(reminder).toMatchObject({
      key: "N1:notice-1",
      kind: "condition",
      title: "Publish the draft Notice",
      record: { kind: "notice", id: "notice-1" },
      href: "/associations/assoc/notices/notice-1",
      due: instant(new Date("2026-11-21T23:30:00Z")),
      group: "due_soon",
      noActionNeeded: false,
      notDone: false,
    });
    expect(reminder?.record.name).toBe("Board Meeting, Monday, November 23, 2026, 6:30 PM");
  });

  it.each<[string, Partial<DraftNotice>, Date, string]>([
    ["a flagged special assessment: 14 days", { agenda: [{ ...PLAIN, assessment: "special" }] }, new Date("2026-11-09T23:30:00Z"), "overdue"],
    ["an emergency: the meeting's start", { meetingKind: "emergency" }, new Date("2026-11-23T23:30:00Z"), "later"],
    ["an annual Members' Meeting: 14 days on the website", { meetingType: "members_meeting", meetingKind: "annual", meetingDate: "2026-12-10", startTime: "19:00" }, new Date("2026-11-27T00:00:00Z"), "later"],
    ["an adjourned meeting announced before adjournment: the meeting's start", { meetingType: "members_meeting", meetingKind: "adjourned", announcedBeforeAdjournment: true, meetingDate: "2026-11-20", startTime: "19:00" }, new Date("2026-11-21T00:00:00Z"), "due_soon"],
  ])("for %s", (_, parts, due, group) => {
    expect(n1(parts)).toMatchObject([{ due: instant(due), group }]);
  });

  it("appears only for a meeting still to come", () => {
    expect(n1({ meetingDate: "2026-11-16", startTime: "13:59" })).toEqual([]);
    expect(n1({ meetingDate: "2026-11-16", startTime: "14:01" })).toHaveLength(1);
  });

  it("clears once Published: a published Notice is no longer a draft", () => {
    expect(openReminders(snapshot({ draftNotices: [] }), R)).toEqual([]);
  });
});

describe("B1: bidding still open after the due date (D-044, D-139)", () => {
  const b1 = (parts: Partial<SnapshotBidRequest> = {}, now = R) =>
    openReminders(snapshot({ bidRequests: [bidRequest(parts)] }), now).filter((r) => r.code === "B1");

  it("appears once the due date has passed, due on it, so Overdue at once: Heron Reach's landscape bids were due R−1", () => {
    expect(b1()).toMatchObject([
      {
        key: "B1:bid-1",
        title: "Close bidding: the bid due date has passed",
        record: { kind: "bid_request", id: "bid-1", name: "Landscape maintenance" },
        href: "/associations/assoc/bid-requests/bid-1",
        due: date("2026-11-15"),
        group: "overdue",
        noActionNeeded: false,
        notDone: false,
      },
    ]);
  });

  it("doesn't appear on the due date itself", () => {
    expect(b1({ bidDueOn: "2026-11-16" })).toEqual([]);
  });

  it.each<[string, Partial<SnapshotBidRequest>]>([
    ["bidding is closed", { state: "bidding_closed" }],
    ["the Bid Request is Cancelled", { state: "cancelled" }],
    ["the due date is moved", { bidDueOn: "2026-11-20" }],
    ["a Selection is made", { state: "selected" }],
  ])("clears once %s", (_, parts) => {
    expect(b1(parts)).toEqual([]);
  });
});

describe("B3: a new Referral or No Marketplace Vendor fits to review (D-109, D-135)", () => {
  const referred = bidRequest({ bidDueOn: "2026-12-01", lastArrival: { kind: "referral", at: day(-10) } });
  const opened = (at: Date, subject = recordKey({ kind: "bid_request", id: "bid-1" })): ReminderAction => ({
    kind: "opened",
    subject,
    recordedAt: at,
  });

  it("appears on arrival with no deadline, under Later", () => {
    expect(openReminders(snapshot({ bidRequests: [referred] }), R)).toMatchObject([
      { key: "B3:bid-1", kind: "event", title: "Review the new Referral from Mercurius", due: null, group: "later" },
    ]);
  });

  it("names Mercurius's answer when no Vendor fits", () => {
    const noFit = bidRequest({ bidDueOn: "2026-12-01", lastArrival: { kind: "no_fit", at: day(-2) } });
    expect(openReminders(snapshot({ bidRequests: [noFit] }), R)[0]?.title).toBe(
      "Review Mercurius's answer: No Marketplace Vendor fits",
    );
  });

  it("clears when any Manager opens the Bid Request after it arrived", () => {
    expect(openReminders(snapshot({ bidRequests: [referred], actions: [opened(day(-9))] }), R)).toEqual([]);
  });

  it("stays when the Bid Request was last opened before it arrived, or another record was opened", () => {
    expect(openReminders(snapshot({ bidRequests: [referred], actions: [opened(day(-11))] }), R)).toHaveLength(1);
    expect(
      openReminders(snapshot({ bidRequests: [referred], actions: [opened(day(-9), "bid_request:other")] }), R),
    ).toHaveLength(1);
  });
});

describe("No action needed: judgement calls only (D-135)", () => {
  const judgementCall: CatalogueLine = {
    code: "X9",
    kind: "condition",
    noActionNeeded: true,
    raise: () => [{ record: { kind: "bid_request", id: "bid-1", name: "Pool" }, title: "Decide", due: null, raisedAt: day(-5) }],
  };
  const answer = (at: Date, subject: string): ReminderAction => ({ kind: "no_action_needed", subject, recordedAt: at });

  it("is offered on a judgement call", () => {
    expect(openReminders(snapshot(), R, [judgementCall])).toMatchObject([{ key: "X9:bid-1", noActionNeeded: true }]);
  });

  it("clears it once recorded since it was raised", () => {
    expect(openReminders(snapshot({ actions: [answer(day(-1), "X9:bid-1")] }), R, [judgementCall])).toEqual([]);
  });

  it("doesn't clear a Reminder raised again after the answer", () => {
    expect(openReminders(snapshot({ actions: [answer(day(-6), "X9:bid-1")] }), R, [judgementCall])).toHaveLength(1);
  });

  it("is never offered on, and never clears, N1, B1 or B3", () => {
    const snap = snapshot({
      draftNotices: [draft()],
      bidRequests: [bidRequest({ lastArrival: { kind: "referral", at: day(-10) } })],
      actions: ["N1:notice-1", "B1:bid-1", "B3:bid-1"].map((key) => answer(day(0), key)),
    });
    const reminders = openReminders(snap, R);
    expect(reminders.map((r) => r.code).sort()).toEqual(["B1", "B3", "N1"]);
    expect(reminders.every((r) => !r.noActionNeeded)).toBe(true);
    expect(CATALOGUE.every((line) => !line.noActionNeeded)).toBe(true);
  });
});

describe("Not done: overdue checklist lines only (D-135)", () => {
  const line = (due: Due): CatalogueLine => ({
    code: "X8",
    kind: "checklist",
    noActionNeeded: false,
    raise: () => [{ record: { kind: "notice", id: "notice-1", name: "Board Meeting" }, title: "Post at the clubhouse", due, raisedAt: null }],
  });

  it.each<[string, Due, boolean]>([
    ["once its due date has passed", instant(day(-1)), true],
    ["not before its due date", instant(day(1)), false],
    ["not with no deadline", null, false],
  ])("is offered %s", (_, due, notDone) => {
    expect(openReminders(snapshot(), R, [line(due)])[0]?.notDone).toBe(notDone);
  });

  it("is never offered on a line that isn't a checklist line, even overdue", () => {
    expect(openReminders(snapshot({ bidRequests: [bidRequest()] }), R)).toMatchObject([{ code: "B1", group: "overdue", notDone: false }]);
  });
});

describe("the Needs attention list", () => {
  const heronReachAtR = snapshot({
    draftNotices: [draft()],
    bidRequests: [bidRequest({ lastArrival: { kind: "referral", at: day(-10) } })],
    lastActed: new Map([["bid_request:bid-1", { name: "Dana Whitfield", at: day(-3) }]]),
  });

  it("lists Overdue, then Due within 7 days, then Later", () => {
    expect(openReminders(heronReachAtR, R).map((r) => [r.code, r.group])).toEqual([
      ["B1", "overdue"],
      ["N1", "due_soon"],
      ["B3", "later"],
    ]);
  });

  it("orders lines within a group by due date", () => {
    const reminders = openReminders(
      snapshot({
        bidRequests: [
          bidRequest({ id: "b", title: "B", bidDueOn: "2026-11-14" }),
          bidRequest({ id: "a", title: "A", bidDueOn: "2026-11-15" }),
          bidRequest({ id: "c", title: "C", bidDueOn: "2026-11-14" }),
        ],
      }),
      R,
    );
    expect(reminders.map((r) => r.record.name)).toEqual(["B", "C", "A"]);
  });

  it("shows who last acted on each record", () => {
    const reminders = openReminders(heronReachAtR, R);
    expect(reminders.find((r) => r.code === "B1")?.lastActed).toEqual({ name: "Dana Whitfield", at: day(-3) });
    expect(reminders.find((r) => r.code === "N1")?.lastActed).toBeNull();
  });

  it("counts Overdue and Due within 7 days for the header", () => {
    expect(reminderCounts(openReminders(heronReachAtR, R))).toEqual({ overdue: 1, dueSoon: 1 });
  });

  it("picks out one record's Reminders for its own page", () => {
    expect(remindersOn(openReminders(heronReachAtR, R), { kind: "bid_request", id: "bid-1" }).map((r) => r.code)).toEqual([
      "B1",
      "B3",
    ]);
  });
});
