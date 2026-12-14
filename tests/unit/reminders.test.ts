import { describe, expect, it } from "vitest";

import { wordsFor } from "@/lib/words";
import { addDays, localInstant } from "@/server/clock/calendar";
import type { AgendaFlags } from "@/server/notices/deadline";
import type { SnapshotDocuments } from "@/server/reminders/documents";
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
  type SnapshotAccessRequest,
  type SnapshotBidRequest,
  type SnapshotContract,
  type SnapshotNotice,
} from "@/server/reminders/reminders";

/**
 * The Reminders module (D-133 to D-136, D-139): grouping by due date, each
 * catalogue line for Notices, Bid Requests and Contracts, Access Requests and the
 * Roster count (when it appears, when it is due, its group and what clears it),
 * and the rules for what clears a Reminder: its condition, opening its record
 * after an event, No action needed on judgement calls only, and Not done on
 * overdue checklist lines only. The documents, copy-or-notice and launch lines
 * have their own tests, in reminders-documents.test.ts.
 */

const EASTERN = "America/New_York";
// R pinned as in the Heron Reach seed tests: 16 November 2026, 14:00 US Eastern.
const R = new Date("2026-11-16T19:00:00Z");
const day = (days: number) => addDays(R, days, EASTERN);
const PLAIN: AgendaFlags = { assessment: null, parcelUseRuleChange: false, petitionReceivedOn: null, proposedBudget: false };

function snapshot(parts: Partial<ReminderSnapshot> = {}): ReminderSnapshot {
  return {
    associationId: "assoc",
    words: wordsFor("720"),
    timeZone: EASTERN,
    noticeSettings: { governingChapter: "720", membersMeetingNoticeDays: 14, boardMeetingBylawsOwnRule: false },
    draftNotices: [],
    notices: [],
    bidRequests: [],
    contracts: [],
    accessRequests: [],
    parcelCounts: { declared: null, onRoster: null },
    documents: documents(),
    actions: [],
    lastActed: new Map(),
    ...parts,
  };
}

/** Association documents with nothing to remind about, before launch unless a test says otherwise. */
function documents(parts: Partial<SnapshotDocuments> = {}): SnapshotDocuments {
  return {
    chapter: "720",
    correctedTo718On: null,
    launch: null,
    calendar: { fiscalYearStartMonth: 1, financialReportBylawsDate: null },
    sections: [],
    budgetYears: [],
    reportYears: [],
    policies: [],
    directors: [],
    noneConfirmed: [],
    awaitingPosting: [],
    flaggedContracts: [],
    unsortedCount: 0,
    openDuties: [],
    contractsTicked: false,
    condominiumLinesTicked: [],
    ...parts,
  };
}

/** Heron Reach's next Board Meeting, at R+7, published unless a test says otherwise. */
function notice(parts: Partial<SnapshotNotice> = {}, meeting: Partial<SnapshotNotice["meeting"]> = {}): SnapshotNotice {
  return {
    id: "notice-1",
    meeting: {
      meetingType: "board_meeting",
      meetingKind: "regular",
      meetingDate: "2026-11-23",
      startTime: "18:30",
      announcedBeforeAdjournment: false,
      agenda: [PLAIN],
      ...meeting,
    },
    published: true,
    agendaBidRequestIds: [],
    postedDocumentsWaiting: [],
    openDuties: [],
    agendaChangedSinceSent: null,
    videoConference: null,
    ...parts,
  };
}

function contract(parts: Partial<SnapshotContract> = {}): SnapshotContract {
  return {
    id: "contract-1",
    party: "Estero Aquatic Management",
    subject: "Lake and wetland maintenance",
    endsOn: "2027-02-24",
    rebidOpen: false,
    ...parts,
  };
}

function accessRequest(parts: Partial<SnapshotAccessRequest> = {}): SnapshotAccessRequest {
  return { id: "request-1", name: "Jordan Pike", receivedOn: "2026-11-13", held: false, ...parts };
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
    referralRequest: null,
    bidListWaiting: null,
    cancelledAt: null,
    ...parts,
  };
}

/** The open Reminders a snapshot raises at `now` under one catalogue line. */
function raised(code: string, parts: Partial<ReminderSnapshot>, now = R) {
  return openReminders(snapshot(parts), now).filter((r) => r.code === code);
}

const answer = (at: Date, subject: string): ReminderAction => ({ kind: "no_action_needed", subject, recordedAt: at });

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

describe("N2: a document marked for posting, not Published (D-080, D-139)", () => {
  const n2 = (parts: Partial<SnapshotNotice>, meeting: Partial<SnapshotNotice["meeting"]> = {}, now = R) =>
    raised("N2", { notices: [notice(parts, meeting)] }, now);
  const waiting = { postedDocumentsWaiting: ["Draft minutes"] };

  it("is due by the Board Meeting Notice's deadline: 48 hours before the meeting at R+7", () => {
    expect(n2(waiting)).toMatchObject([
      {
        key: "N2:notice-1",
        kind: "condition",
        title: "Publish “Draft minutes” to the Owner Area",
        record: { kind: "notice", id: "notice-1", name: "Board Meeting, Monday, November 23, 2026, 6:30 PM" },
        href: "/associations/assoc/notices/notice-1",
        due: instant(new Date("2026-11-21T23:30:00Z")),
        group: "due_soon",
        noActionNeeded: false,
      },
    ]);
  });

  it.each<[string, Partial<SnapshotNotice["meeting"]>, Date, string]>([
    ["a Members' Meeting: 7 days before it", { meetingType: "members_meeting", meetingKind: "annual", meetingDate: "2026-12-10", startTime: "19:00" }, new Date("2026-12-04T00:00:00Z"), "later"],
    ["an emergency, which has no deadline: the meeting's start", { meetingKind: "emergency" }, new Date("2026-11-23T23:30:00Z"), "later"],
    ["a meeting already held: Overdue", { meetingDate: "2026-11-10" }, new Date("2026-11-08T23:30:00Z"), "overdue"],
  ])("for %s", (_, meeting, due, group) => {
    expect(n2(waiting, meeting)).toMatchObject([{ due: instant(due), group }]);
  });

  it("appears on a draft Notice too, once a document is marked", () => {
    expect(n2({ ...waiting, published: false })).toHaveLength(1);
  });

  it("names how many documents are waiting, one line per Notice", () => {
    expect(n2({ postedDocumentsWaiting: ["Draft minutes", "Financial statement"] })).toMatchObject([
      { title: "Publish 2 documents to the Owner Area" },
    ]);
  });

  it("clears once Published or no longer marked", () => {
    expect(n2({ postedDocumentsWaiting: [] })).toEqual([]);
  });
});

describe("N3 and N4: the notice duty checklist (D-079, L-15, D-139)", () => {
  const meetingStart = new Date("2026-11-23T23:30:00Z");
  const posting = { duty: "board_posting" as const, dueAt: new Date("2026-11-21T23:30:00Z") };
  const affidavit = { duty: "affidavit" as const, dueAt: meetingStart };

  it("N3: an open line other than the affidavit, a checklist line due by that duty's deadline", () => {
    expect(raised("N3", { notices: [notice({ openDuties: [posting, affidavit] })] })).toMatchObject([
      {
        key: "N3:notice-1",
        kind: "checklist",
        title: "Do the notice duty outside the app, then tick it done",
        due: instant(posting.dueAt),
        group: "due_soon",
        noActionNeeded: false,
        notDone: false,
      },
    ]);
  });

  it("N4: the affidavit not uploaded, due by the meeting's start", () => {
    expect(raised("N4", { notices: [notice({ openDuties: [posting, affidavit] })] })).toMatchObject([
      { key: "N4:notice-1", kind: "checklist", title: "Upload the signed affidavit of notice", due: instant(meetingStart), notDone: false },
    ]);
  });

  it.each<[string, Date, string, boolean]>([
    ["before its deadline", day(1), "due_soon", false],
    ["more than 7 days before it", day(10), "later", false],
    ["once its deadline has passed, when it may be closed as Not done", day(-1), "overdue", true],
  ])("is grouped %s", (_, dueAt, group, notDone) => {
    const reminders = openReminders(snapshot({ notices: [notice({ openDuties: [{ duty: "fourteen_day", dueAt }, { duty: "affidavit", dueAt }] })] }), R);
    expect(reminders.map((r) => [r.code, r.group, r.notDone])).toEqual([
      ["N3", group, notDone],
      ["N4", group, notDone],
    ]);
  });

  it("clears once ticked, uploaded or closed as Not done: the line is no longer open", () => {
    expect(openReminders(snapshot({ notices: [notice({ openDuties: [] })] }), R)).toEqual([]);
  });
});

describe("N5: the agenda changed since the Board Packet was sent (D-082, D-139)", () => {
  const changed = notice({ agendaChangedSinceSent: day(-1) });

  it("appears once the agenda is corrected after sending, due by the meeting's start, as a judgement call", () => {
    expect(raised("N5", { notices: [changed] })).toMatchObject([
      {
        key: "N5:notice-1",
        title: "Agenda changed since the Board Packet was sent: send a new version",
        due: instant(new Date("2026-11-23T23:30:00Z")),
        group: "later",
        noActionNeeded: true,
      },
    ]);
  });

  it("is Overdue once the meeting has started", () => {
    expect(raised("N5", { notices: [changed] }, day(8))).toMatchObject([{ group: "overdue" }]);
  });

  it("clears once a new version is sent", () => {
    expect(raised("N5", { notices: [notice()] })).toEqual([]);
  });

  it("clears with No action needed recorded since the change, but not before it", () => {
    expect(raised("N5", { notices: [changed], actions: [answer(day(0), "N5:notice-1")] })).toEqual([]);
    expect(raised("N5", { notices: [changed], actions: [answer(day(-2), "N5:notice-1")] })).toHaveLength(1);
  });
});

describe("N6: a Cancelled Bid Request still on an agenda (D-082, D-139)", () => {
  const cancelled = bidRequest({ state: "cancelled", cancelledAt: day(-2) });
  const onAgenda = notice({ agendaBidRequestIds: ["bid-1"] });

  it("appears on cancellation, due by the meeting's start, as a judgement call", () => {
    expect(raised("N6", { notices: [onAgenda], bidRequests: [cancelled] })).toMatchObject([
      {
        key: "N6:notice-1",
        title: "Correct the Notice: “Landscape maintenance” on its agenda was Cancelled",
        record: { kind: "notice", id: "notice-1" },
        due: instant(new Date("2026-11-23T23:30:00Z")),
        group: "later",
        noActionNeeded: true,
      },
    ]);
  });

  it("names how many were Cancelled", () => {
    const other = bidRequest({ id: "bid-2", title: "Pool resurfacing", state: "cancelled", cancelledAt: day(-1) });
    expect(
      raised("N6", { notices: [notice({ agendaBidRequestIds: ["bid-1", "bid-2"] })], bidRequests: [cancelled, other] }),
    ).toMatchObject([{ title: "Correct the Notice: 2 Bid Requests on its agenda were Cancelled" }]);
  });

  it("doesn't appear for a Bid Request Cancelled after the meeting was held, or not on the agenda", () => {
    expect(raised("N6", { notices: [notice({ agendaBidRequestIds: ["bid-1"] }, { meetingDate: "2026-11-10" })], bidRequests: [cancelled] })).toEqual([]);
    expect(raised("N6", { notices: [notice()], bidRequests: [cancelled] })).toEqual([]);
  });

  it("clears once the Notice is corrected to leave it off", () => {
    expect(raised("N6", { notices: [notice({ agendaBidRequestIds: [] })], bidRequests: [cancelled] })).toEqual([]);
  });

  it("clears with No action needed recorded since the cancellation", () => {
    expect(raised("N6", { notices: [onAgenda], bidRequests: [cancelled], actions: [answer(day(-1), "N6:notice-1")] })).toEqual([]);
  });
});

describe("N7: a quarter with no noticed Board Meeting (§ 718.112(2)(c), D-267)", () => {
  const LAUNCH = { id: "launch-1", at: new Date("2026-06-01T14:00:00Z"), previousWebsite: "none", previousWebsiteClosed: true };
  const condominium = (parts: Partial<ReminderSnapshot> = {}, launch: SnapshotDocuments["launch"] = LAUNCH) =>
    raised("N7", {
      words: wordsFor("718"),
      noticeSettings: { governingChapter: "718", membersMeetingNoticeDays: 14, boardMeetingBylawsOwnRule: false },
      parcelCounts: { declared: 48, onRoster: 48 },
      documents: documents({ chapter: "718", launch }),
      ...parts,
    });

  it("raises the quarter just ended, overdue, and the current one, due on its last day, as statutory duties", () => {
    expect(condominium()).toMatchObject([
      {
        key: "N7:2026-Q3",
        title: "No Board Meeting was noticed this quarter",
        record: { kind: "quarter", id: "2026-Q3", name: "July to September 2026" },
        href: "/associations/assoc/notices",
        due: { kind: "date", on: "2026-09-30" },
        group: "overdue",
        noActionNeeded: false,
      },
      {
        key: "N7:2026-Q4",
        title: "Notice a Board Meeting this quarter",
        record: { kind: "quarter", id: "2026-Q4", name: "October to December 2026" },
        due: { kind: "date", on: "2026-12-31" },
        group: "later",
      },
    ]);
  });

  it("clears a quarter once a Board Meeting Notice for a day in it is Published", () => {
    const july = notice({ id: "notice-2" }, { meetingDate: "2026-07-20" });
    expect(condominium({ notices: [notice(), july] })).toEqual([]);
  });

  it("doesn't count a draft, or a Unit Owners' Meeting", () => {
    const draftBoard = notice({ published: false });
    const owners = notice({ id: "notice-2" }, { meetingType: "members_meeting", meetingKind: "annual" });
    expect(condominium({ notices: [draftBoard, owners] }).map((reminder) => reminder.record.id)).toEqual([
      "2026-Q3",
      "2026-Q4",
    ]);
  });

  it("starts with the quarter the site launched in", () => {
    const october = { ...LAUNCH, at: new Date("2026-10-05T14:00:00Z") };
    expect(condominium({}, october).map((reminder) => reminder.record.id)).toEqual(["2026-Q4"]);
    expect(condominium({}, null)).toEqual([]);
  });

  it.each<[string, number | null, number | null, number]>([
    ["11 declared Units", 11, null, 2],
    ["10 declared Units", 10, 40, 0],
    ["no declared count and 11 on the Roster", null, 11, 2],
    ["no count at all", null, null, 0],
  ])("applies above 10 Units only: %s", (_, declared, onRoster, count) => {
    expect(condominium({ parcelCounts: { declared, onRoster } })).toHaveLength(count);
  });

  it("never applies to a Chapter 720 Association", () => {
    expect(
      raised("N7", {
        parcelCounts: { declared: 120, onRoster: 120 },
        documents: documents({ launch: LAUNCH }),
      }),
    ).toEqual([]);
  });
});

describe("N8: a condominium's recording of a video-conference meeting (§ 718.111(12)(g)2.f, D-265)", () => {
  // Heron Reach's Board Meeting at R+7, held by video conference.
  const video = (recordingPosted = false, meeting: Partial<SnapshotNotice["meeting"]> = {}) =>
    notice({ videoConference: { recordingPosted } }, meeting);
  const n8 = (notices: SnapshotNotice[], now: Date, chapter: "718" | "720" = "718") =>
    raised(
      "N8",
      {
        words: wordsFor(chapter),
        noticeSettings: { governingChapter: chapter, membersMeetingNoticeDays: 14, boardMeetingBylawsOwnRule: false },
        notices,
      },
      now,
    );
  const AFTER = new Date("2026-11-24T15:00:00Z");

  it("appears once the meeting starts, due 30 days from its day, as a statutory duty", () => {
    expect(n8([video()], R)).toEqual([]);
    expect(n8([video()], localInstant("2026-11-23", "18:30", "America/New_York"))).toMatchObject([
      {
        key: "N8:notice-1",
        title: "Publish the recording of this video-conference meeting",
        record: { kind: "notice", id: "notice-1" },
        due: date("2026-12-23"),
        group: "later",
        noActionNeeded: false,
      },
    ]);
  });

  it("is overdue after 30 days, and goes 12 months after the meeting, when the recording is no longer posted (L-40)", () => {
    expect(n8([video()], new Date("2026-12-24T15:00:00Z"))).toMatchObject([{ group: "overdue" }]);
    expect(n8([video()], new Date("2027-11-23T15:00:00Z"))).toHaveLength(1);
    expect(n8([video()], new Date("2027-11-24T15:00:00Z"))).toEqual([]);
  });

  it("clears once the recording is in the Owner Area", () => {
    expect(n8([video(true)], AFTER)).toEqual([]);
  });

  it("isn't raised for a meeting not held by video conference, or by a Chapter 720 Association", () => {
    expect(n8([notice()], AFTER)).toEqual([]);
    expect(n8([video()], AFTER, "720")).toEqual([]);
  });
});

describe("B2: the Bid List ready, not Published (D-046, D-139)", () => {
  const b2 = (closedOn: string | null) =>
    raised("B2", { bidRequests: [bidRequest({ state: "bidding_closed", bidListWaiting: closedOn ? { closedOn } : null })] });

  it("appears at close, due 7 days after the close date", () => {
    expect(b2("2026-11-16")).toMatchObject([
      {
        key: "B2:bid-1",
        title: "Publish the Bid List",
        record: { kind: "bid_request", id: "bid-1" },
        due: date("2026-11-23"),
        group: "due_soon",
        noActionNeeded: false,
      },
    ]);
  });

  it.each<[string, string]>([
    ["2026-11-08", "overdue"],
    ["2026-11-09", "due_soon"],
  ])("closed on %s is %s", (closedOn, group) => {
    expect(b2(closedOn)).toMatchObject([{ group }]);
  });

  it("clears once Published", () => {
    expect(b2(null)).toEqual([]);
  });
});

describe("B4: Mercurius has not responded (D-109, D-139)", () => {
  const asked = { referrals: 0, withdrawn: false, noFit: false };
  const b4 = (parts: Partial<SnapshotBidRequest>, now = R) =>
    raised("B4", { bidRequests: [bidRequest({ referralRequest: asked, ...parts })] }, now);

  it("appears once the bid due date passes with neither a Referral nor a no-fit answer, Overdue at once", () => {
    expect(b4({})).toMatchObject([
      {
        key: "B4:bid-1",
        title: "Mercurius has not responded to the Referral Request",
        due: date("2026-11-15"),
        group: "overdue",
        noActionNeeded: false,
      },
    ]);
  });

  it("doesn't appear on the due date itself, or with no Referral Request", () => {
    expect(b4({ bidDueOn: "2026-11-16" })).toEqual([]);
    expect(b4({ referralRequest: null })).toEqual([]);
  });

  it.each<[string, Partial<SnapshotBidRequest>]>([
    ["a Referral arrives", { referralRequest: { ...asked, referrals: 1 } }],
    ["Mercurius answers that no Vendor fits", { referralRequest: { ...asked, noFit: true } }],
    ["the request is withdrawn", { referralRequest: { ...asked, withdrawn: true } }],
    ["bidding closes", { state: "bidding_closed" }],
    ["the Bid Request is Cancelled", { state: "cancelled" }],
  ])("clears once %s", (_, parts) => {
    expect(b4(parts)).toEqual([]);
  });
});

describe("B5: a Contract ending (D-047, D-049, D-136, D-139)", () => {
  const b5 = (parts: Partial<SnapshotContract> = {}, now = R, actions: ReminderAction[] = []) =>
    raised("B5", { contracts: [contract(parts)], actions }, now);

  it("Estero Aquatic's, ending R+100, is due R+10 to start renewal or re-bid, under Later", () => {
    expect(b5()).toMatchObject([
      {
        key: "B5:contract-1",
        title: "Start renewal or re-bid: it ends February 24, 2027",
        record: { kind: "contract", id: "contract-1", name: "Estero Aquatic Management: Lake and wetland maintenance" },
        href: "/associations/assoc/contracts/contract-1",
        due: date("2026-11-26"),
        group: "later",
        noActionNeeded: true,
      },
    ]);
  });

  it.each<[string, string, string | null]>([
    ["120 days before its end: it appears", "2027-03-16", "later"],
    ["121 days before its end: not yet", "2027-03-17", null],
    ["95 days before its end: due within 7 days", "2027-02-19", "due_soon"],
    ["60 days before its end: Overdue", "2027-01-15", "overdue"],
    ["after its end date: still Overdue", "2026-11-01", "overdue"],
  ])("%s", (_, endsOn, group) => {
    expect(b5({ endsOn }).map((r) => r.group)).toEqual(group ? [group] : []);
  });

  it.each<[string, Partial<SnapshotContract>]>([
    ["a renewal moves the end date", { endsOn: "2027-11-16" }],
    ["a linked re-bid is opened", { rebidOpen: true }],
  ])("clears once %s", (_, parts) => {
    expect(b5(parts)).toEqual([]);
  });

  it("clears with No action needed, letting it end, and comes back for the next term after a renewal", () => {
    const lettingItEnd = [answer(day(-10), "B5:contract-1")];
    expect(b5({}, R, lettingItEnd)).toEqual([]);
    expect(b5({ endsOn: "2027-11-16" }, day(270), lettingItEnd)).toHaveLength(1);
  });
});

describe("X1: a Selection without a Contract (D-045, D-139)", () => {
  it("appears with the Selection, with no deadline", () => {
    expect(raised("X1", { bidRequests: [bidRequest({ state: "selected" })] })).toMatchObject([
      { key: "X1:bid-1", title: "Attach the signed Contract for the Selection", due: null, group: "later", noActionNeeded: false },
    ]);
  });

  it.each<[string, SnapshotBidRequest["state"]]>([
    ["Contracted", "contracted"],
    ["the Selection is undone", "bidding_closed"],
  ])("clears once %s", (_, state) => {
    expect(raised("X1", { bidRequests: [bidRequest({ state })] })).toEqual([]);
  });
});

describe("A1: an Access Request waiting (D-058, D-136, D-139)", () => {
  const a1 = (parts: Partial<SnapshotAccessRequest> = {}) => raised("A1", { accessRequests: [accessRequest(parts)] });

  it("is due 5 business days after receipt: Heron Reach's tenant asked on Friday R−3, due Friday R+4", () => {
    expect(a1()).toMatchObject([
      {
        key: "A1:request-1",
        title: "Grant or refuse the Access Request",
        record: { kind: "access_request", id: "request-1", name: "Access Request from Jordan Pike" },
        href: "/associations/assoc/access-requests/request-1",
        due: date("2026-11-20"),
        group: "due_soon",
        noActionNeeded: false,
      },
    ]);
  });

  it.each<[string, string, string, string]>([
    ["received on a Sunday: counted from Monday", "2026-11-15", "2026-11-20", "due_soon"],
    ["received on a Monday", "2026-11-09", "2026-11-16", "due_soon"],
    ["received the Friday before last", "2026-11-06", "2026-11-13", "overdue"],
  ])("%s", (_, receivedOn, dueOn, group) => {
    expect(a1({ receivedOn })).toMatchObject([{ due: date(dueOn), group }]);
  });

  it("stays while held", () => {
    expect(a1({ held: true })).toMatchObject([{ title: "Grant or refuse the held Access Request", group: "due_soon" }]);
  });

  it("clears once granted or refused: the request is no longer waiting", () => {
    expect(raised("A1", { accessRequests: [] })).toEqual([]);
  });
});

describe("X2: the Roster's Parcel count differs from the declared count (D-070, D-139)", () => {
  const x2 = (declared: number | null, onRoster: number | null, actions: ReminderAction[] = []) =>
    raised("X2", { parcelCounts: { declared, onRoster }, actions });

  it("appears when the counts differ, with no deadline, as a judgement call on the Roster", () => {
    expect(x2(120, 118)).toMatchObject([
      {
        key: "X2:assoc:120-118",
        title: "The Roster has 118 Parcels; 120 were declared",
        record: { kind: "roster", id: "assoc", name: "Roster" },
        href: "/associations/assoc/roster",
        due: null,
        group: "later",
        noActionNeeded: true,
      },
    ]);
  });

  it("counts a condominium's Units", () => {
    expect(raised("X2", { parcelCounts: { declared: 40, onRoster: 1 }, words: wordsFor("718") })).toMatchObject([
      { title: "The Roster has 1 Unit; 40 were declared" },
    ]);
  });

  it.each<[string, number | null, number | null]>([
    ["the counts match", 120, 120],
    ["there is no Roster yet", 120, null],
    ["no count was declared", null, 118],
  ])("doesn't appear when %s", (_, declared, onRoster) => {
    expect(x2(declared, onRoster)).toEqual([]);
  });

  it("clears with No action needed for those two counts only", () => {
    const answered = [answer(day(-1), "X2:assoc:120-118")];
    expect(x2(120, 118, answered)).toEqual([]);
    expect(x2(120, 117, answered)).toHaveLength(1);
  });
});

describe("No action needed: judgement calls only (D-135)", () => {
  const judgementCall: CatalogueLine = {
    code: "X9",
    kind: "condition",
    noActionNeeded: true,
    raise: () => [{ record: { kind: "bid_request", id: "bid-1", name: "Pool" }, title: "Decide", due: null, raisedAt: day(-5) }],
  };

  it("is offered on a judgement call", () => {
    expect(openReminders(snapshot(), R, [judgementCall])).toMatchObject([{ key: "X9:bid-1", noActionNeeded: true }]);
  });

  it("clears it once recorded since it was raised", () => {
    expect(openReminders(snapshot({ actions: [answer(day(-1), "X9:bid-1")] }), R, [judgementCall])).toEqual([]);
  });

  it("doesn't clear a Reminder raised again after the answer", () => {
    expect(openReminders(snapshot({ actions: [answer(day(-6), "X9:bid-1")] }), R, [judgementCall])).toHaveLength(1);
  });

  it("is allowed on N5, N6, B5, X2 and L2 only: never on a statutory deadline or a missing document", () => {
    expect(CATALOGUE.filter((line) => line.noActionNeeded).map((line) => line.code)).toEqual(["N5", "N6", "B5", "X2", "L2"]);
  });

  it("never clears a line that doesn't allow it", () => {
    const snap = snapshot({
      draftNotices: [draft()],
      bidRequests: [bidRequest({ lastArrival: { kind: "referral", at: day(-10) } })],
      actions: ["N1:notice-1", "B1:bid-1", "B3:bid-1"].map((key) => answer(day(0), key)),
    });
    const reminders = openReminders(snap, R);
    expect(reminders.map((r) => r.code).sort()).toEqual(["B1", "B3", "N1"]);
    expect(reminders.every((r) => !r.noActionNeeded)).toBe(true);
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
    notices: [notice({ published: false })],
    bidRequests: [
      bidRequest({
        lastArrival: { kind: "referral", at: day(-10) },
        referralRequest: { referrals: 2, withdrawn: false, noFit: false },
      }),
    ],
    contracts: [contract({ id: "gulfline", endsOn: "2027-01-15", rebidOpen: true }), contract()],
    accessRequests: [accessRequest({ id: "tenant" }), accessRequest({ id: "owner", name: "Owner", receivedOn: "2026-11-15" })],
    parcelCounts: { declared: 120, onRoster: 120 },
    // Launched at R−90 with no previous website, every section posted: the
    // insurance expiring R+20, Tasha Brooks's certificate pending to R+50, and one
    // file left unsorted (D-153, D-154).
    documents: documents({
      launch: { id: "launch", at: day(-90), previousWebsite: "none", previousWebsiteClosed: false },
      budgetYears: [2024, 2025, 2026],
      reportYears: [2024, 2025],
      policies: [{ documentId: "liability", title: "General liability policy", expiresOn: "2026-12-06" }],
      directors: [
        { id: "keane", name: "Marjorie Keane", tookOfficeOn: "2024-02-20", educationOn: "2024-03-31", writtenOn: null, lastCertificateOn: "2026-04-30" },
        { id: "brooks", name: "Tasha Brooks", tookOfficeOn: "2026-10-07", educationOn: null, writtenOn: null, lastCertificateOn: null },
      ],
      unsortedCount: 1,
      contractsTicked: true,
    }),
    lastActed: new Map([["bid_request:bid-1", { name: "Dana Whitfield", at: day(-3) }]]),
  });

  it("lists Overdue, then Due within 7 days, then Later", () => {
    expect(openReminders(heronReachAtR, R).map((r) => [r.code, r.group])).toEqual([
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
    expect(reminderCounts(openReminders(heronReachAtR, R))).toEqual({ overdue: 1, dueSoon: 3 });
  });

  it("picks out one record's Reminders for its own page", () => {
    expect(remindersOn(openReminders(heronReachAtR, R), { kind: "bid_request", id: "bid-1" }).map((r) => r.code)).toEqual([
      "B1",
      "B3",
    ]);
  });
});
