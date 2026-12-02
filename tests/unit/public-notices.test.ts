import { describe, expect, it } from "vitest";

import { arrangeNotices, type PublicNotice } from "@/server/site/public-site";

/** "Upcoming" and "Past notices" on the Notices Page, and the homepage's next meeting (D-081). */

const EASTERN = "America/New_York";

function notice(noticeId: string, meetingDate: string, startTime = "18:30"): PublicNotice {
  return {
    noticeId,
    meetingType: "board_meeting",
    meetingKind: "regular",
    meetingDate,
    startTime,
    place: "Clubhouse",
    remoteJoining: null,
    otherInformation: null,
    publishedAt: new Date("2026-10-01T12:00:00Z"),
    agenda: [],
  };
}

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
});
