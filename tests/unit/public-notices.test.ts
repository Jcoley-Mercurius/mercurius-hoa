import { describe, expect, it } from "vitest";

import { arrangeNotices, type PublicNotice } from "@/server/site/public-site";

/**
 * "Upcoming" and "Past notices" on the Notices Page, and the homepage's next
 * meeting (D-081): withdrawn Notices until the meeting date, others for 12 months
 * after it, and related Notices linked both ways (D-075).
 */

const EASTERN = "America/New_York";

function notice(
  noticeId: string,
  meetingDate: string,
  startTime = "18:30",
  more: Partial<PublicNotice> = {},
): PublicNotice {
  return {
    noticeId,
    version: 1,
    meetingType: "board_meeting",
    meetingKind: "regular",
    meetingDate,
    startTime,
    place: "Clubhouse",
    videoConference: false,
    meetingLink: null,
    conferencePhone: null,
    remoteJoining: null,
    otherInformation: null,
    purposes: null,
    adjournedFromNoticeId: null,
    announcedBeforeAdjournment: false,
    publishedAt: new Date("2026-10-01T12:00:00Z"),
    firstPublishedAt: new Date("2026-10-01T12:00:00Z"),
    previousVersions: [],
    withdrawal: null,
    relatedNoticeId: null,
    agenda: [],
    ...more,
  };
}

const ids = (notices: { noticeId: string }[]) => notices.map((n) => n.noticeId);

const NOTICES = [
  notice("december", "2026-12-14"),
  notice("october", "2026-10-12"),
  notice("today-evening", "2026-11-23", "18:30"),
  notice("today-morning", "2026-11-23", "09:00"),
  notice("yesterday", "2026-11-22"),
];

describe("arrangeNotices", () => {
  it("lists upcoming meetings soonest first and past ones latest first", () => {
    // Monday 23 November 2026 at noon EST.
    const { upcoming, past, next } = arrangeNotices(NOTICES, new Date("2026-11-23T17:00:00Z"), EASTERN);
    expect(upcoming.map((n) => n.noticeId)).toEqual(["today-morning", "today-evening", "december"]);
    expect(past.map((n) => n.noticeId)).toEqual(["yesterday", "october"]);
    expect(next?.noticeId).toBe("today-morning");
  });

  it("keeps a meeting upcoming for the whole of its day in the Association's time zone", () => {
    // 11:30 pm EST on the 23rd is already the 24th in UTC.
    const lateEvening = arrangeNotices(NOTICES, new Date("2026-11-24T04:30:00Z"), EASTERN);
    expect(lateEvening.next?.noticeId).toBe("today-morning");

    // Midnight EST moves the day's meetings to Past notices.
    const nextDay = arrangeNotices(NOTICES, new Date("2026-11-24T05:00:00Z"), EASTERN);
    expect(nextDay.upcoming.map((n) => n.noticeId)).toEqual(["december"]);
    expect(nextDay.past.map((n) => n.noticeId)).toEqual(["today-evening", "today-morning", "yesterday", "october"]);
  });

  it("has no next meeting when nothing is upcoming", () => {
    expect(arrangeNotices(NOTICES, new Date("2027-01-01T12:00:00Z"), EASTERN).next).toBeNull();
    expect(arrangeNotices([], new Date("2026-11-23T17:00:00Z"), EASTERN)).toEqual({ upcoming: [], past: [], next: null });
  });

  it("drops a Notice from Past notices 12 months after its meeting", () => {
    // 11:59 pm EST on 12 October 2027 still shows the 12 October 2026 meeting...
    const lastDay = arrangeNotices(NOTICES, new Date("2027-10-13T03:59:00Z"), EASTERN);
    expect(ids(lastDay.past)).toEqual(["december", "today-evening", "today-morning", "yesterday", "october"]);
    // ...and midnight takes it off.
    const gone = arrangeNotices(NOTICES, new Date("2027-10-13T04:00:00Z"), EASTERN);
    expect(ids(gone.past)).toEqual(["december", "today-evening", "today-morning", "yesterday"]);
  });

  it("shows a withdrawn Notice under Upcoming through its meeting date, never as the next meeting", () => {
    const withdrawal = { withdrawnAt: new Date("2026-11-20T12:00:00Z"), reason: "Postponed." };
    const notices = [notice("withdrawn", "2026-11-23", "09:00", { withdrawal }), notice("december", "2026-12-14")];

    const onTheDay = arrangeNotices(notices, new Date("2026-11-23T17:00:00Z"), EASTERN);
    expect(ids(onTheDay.upcoming)).toEqual(["withdrawn", "december"]);
    expect(onTheDay.next?.noticeId).toBe("december");

    const dayAfter = arrangeNotices(notices, new Date("2026-11-24T05:00:00Z"), EASTERN);
    expect(ids(dayAfter.upcoming)).toEqual(["december"]);
    expect(dayAfter.past).toEqual([]);
  });

  it("links related Notices both ways while both are shown", () => {
    const notices = [
      notice("annual", "2026-12-14", "18:30"),
      notice("organisational", "2026-12-14", "20:00", { relatedNoticeId: "annual" }),
      notice("old", "2025-10-01", "18:30", { relatedNoticeId: "annual" }),
    ];
    const { upcoming } = arrangeNotices(notices, new Date("2026-11-23T17:00:00Z"), EASTERN);
    expect(upcoming.map((n) => [n.noticeId, ids(n.related)])).toEqual([
      ["annual", ["organisational"]],
      ["organisational", ["annual"]],
    ]);
  });

  it("links an adjourned Members' Meeting and the meeting it continues, both ways (D-077)", () => {
    const members = { meetingType: "members_meeting", meetingKind: "annual" } as const;
    const notices = [
      notice("annual", "2026-11-30", "19:00", members),
      notice("adjourned", "2026-12-07", "19:00", {
        ...members,
        meetingKind: "adjourned",
        adjournedFromNoticeId: "annual",
      }),
    ];
    const { upcoming } = arrangeNotices(notices, new Date("2026-11-23T17:00:00Z"), EASTERN);
    expect(upcoming.map((n) => [n.noticeId, ids(n.related), n.adjournedFrom?.noticeId ?? null])).toEqual([
      ["annual", ["adjourned"], null],
      ["adjourned", ["annual"], "annual"],
    ]);
    expect(upcoming[1]!.adjournedFrom).toMatchObject({ meetingKind: "annual", meetingDate: "2026-11-30" });

    // Once the original has left the page, the adjourned one no longer points to it.
    const later = arrangeNotices(notices, new Date("2027-12-01T17:00:00Z"), EASTERN);
    expect(later.past.map((n) => [n.noticeId, n.adjournedFrom])).toEqual([["adjourned", null]]);
  });
});
