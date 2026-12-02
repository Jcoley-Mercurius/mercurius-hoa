import { describe, expect, it } from "vitest";

import { localInstant } from "@/server/clock/calendar";
import { noticeDeadline, type NoticeSettings } from "@/server/notices/deadline";

/**
 * The 48-hour Board Meeting deadline (§ 720.303(2)(c)1), counted back from the
 * start time by clock time in the Association's time zone (L-23, D-077).
 */

const EASTERN = "America/New_York";
const CENTRAL = "America/Chicago";
const SETTINGS: NoticeSettings = { membersMeetingNoticeDays: 14, boardMeetingBylawsOwnRule: false };

function deadline(date: string, time: string, timeZone: string, publishAt = new Date("2000-01-01T00:00:00Z")) {
  return noticeDeadline({
    meetingType: "board_meeting",
    startsAt: localInstant(date, time, timeZone),
    timeZone,
    settings: SETTINGS,
    publishAt,
  });
}

describe("the website deadline for a Board Meeting", () => {
  it.each([
    // The Heron Reach draft: R+7 at 6:30 pm is due R+5 at 6:30 pm (D-155).
    ["a winter evening meeting (EST)", "2026-11-23", "18:30", EASTERN, "2026-11-21T23:30:00.000Z"],
    ["a summer evening meeting (EDT)", "2026-07-15", "19:00", EASTERN, "2026-07-13T23:00:00.000Z"],
    ["a Panhandle meeting in Central time", "2026-11-23", "18:30", CENTRAL, "2026-11-22T00:30:00.000Z"],
    ["a morning meeting just after New Year", "2027-01-01", "10:00", EASTERN, "2026-12-30T15:00:00.000Z"],
    // The autumn change falls between deadline and meeting. 48 elapsed hours before
    // 6:30 pm EST is 7:30 pm EDT; 6:30 pm EDT two days earlier comes first.
    ["the Monday after clocks go back", "2026-11-02", "18:30", EASTERN, "2026-10-31T22:30:00.000Z"],
    ["the evening clocks go back", "2026-11-01", "18:30", EASTERN, "2026-10-30T22:30:00.000Z"],
    // The spring change: 6:30 pm EST two days earlier is only 47 elapsed hours, so
    // the 48 elapsed hours (5:30 pm EST) come first.
    ["the Monday after clocks go forward", "2026-03-09", "18:30", EASTERN, "2026-03-07T22:30:00.000Z"],
    ["the evening clocks go forward", "2026-03-08", "18:30", EASTERN, "2026-03-06T22:30:00.000Z"],
    // Two days before 2:30 am is a time the spring change skips.
    ["2:30 am two days after clocks go forward", "2026-03-10", "02:30", EASTERN, "2026-03-08T06:30:00.000Z"],
  ])("%s", (_label, date, time, timeZone, expected) => {
    expect(deadline(date, time, timeZone).websiteDeadline.toISOString()).toBe(expected);
  });

  it("is never less than 48 hours before the start", () => {
    for (const [date, time, zone] of [
      ["2026-03-09", "18:30", EASTERN],
      ["2026-11-02", "18:30", EASTERN],
      ["2026-03-09", "18:30", CENTRAL],
      ["2026-11-02", "18:30", CENTRAL],
    ] as const) {
      const start = localInstant(date, time, zone).getTime();
      const due = deadline(date, time, zone).websiteDeadline.getTime();
      expect(start - due).toBeGreaterThanOrEqual(48 * 60 * 60 * 1000);
    }
  });

  it("the same clock time in Central is an hour later than in Eastern", () => {
    const eastern = deadline("2026-11-23", "18:30", EASTERN).websiteDeadline.getTime();
    const central = deadline("2026-11-23", "18:30", CENTRAL).websiteDeadline.getTime();
    expect(central - eastern).toBe(60 * 60 * 1000);
  });

  it("doesn't move when the bylaws set their own Board Meeting rule", () => {
    const startsAt = localInstant("2026-11-23", "18:30", EASTERN);
    const publishAt = new Date("2026-11-20T12:00:00Z");
    const statutory = noticeDeadline({ meetingType: "board_meeting", startsAt, timeZone: EASTERN, settings: SETTINGS, publishAt });
    const bylaws = noticeDeadline({
      meetingType: "board_meeting",
      startsAt,
      timeZone: EASTERN,
      settings: { ...SETTINGS, boardMeetingBylawsOwnRule: true },
      publishAt,
    });
    expect(bylaws).toEqual(statutory);
  });
});

describe("whether a publish time is late", () => {
  // Due 21 November 2026 at 6:30 pm EST (23:30Z).
  it.each([
    ["a week ahead", "2026-11-16T19:00:00Z", false],
    ["a minute before the deadline", "2026-11-21T23:29:00Z", false],
    ["exactly at the deadline: still 48 hours ahead", "2026-11-21T23:30:00Z", false],
    ["a second after the deadline", "2026-11-21T23:30:01Z", true],
    ["the morning of the meeting", "2026-11-23T14:00:00Z", true],
    ["after the meeting started", "2026-11-24T00:00:00Z", true],
  ])("%s: late is %s", (_label, publishAt, late) => {
    expect(deadline("2026-11-23", "18:30", EASTERN, new Date(publishAt)).late).toBe(late);
  });

  it("is judged by the instant, wherever the Association is", () => {
    // 6:00 pm CST on 21 November is 7:00 pm EST: on time for a 6:30 pm Central
    // meeting on the 23rd, late for the same clock time in Eastern.
    const publishAt = new Date("2026-11-22T00:00:00Z");
    expect(deadline("2026-11-23", "18:30", CENTRAL, publishAt).late).toBe(false);
    expect(deadline("2026-11-23", "18:30", EASTERN, publishAt).late).toBe(true);
  });
});
