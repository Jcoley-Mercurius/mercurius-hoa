import { describe, expect, it } from "vitest";

import { localInstant } from "@/server/clock/calendar";
import {
  noticeDeadline,
  petitionPlaceBy,
  type AgendaFlags,
  type NoticeDeadlineInput,
  type NoticeSettings,
} from "@/server/notices/deadline";

/**
 * The Board Meeting deadline: 48 hours (§ 720.303(2)(c)1), or 14 days when an
 * Agenda Item is flagged (2)(c)2 or (2)(d), or none in an emergency (D-076,
 * D-078). Counted back from the start time by clock time in the Association's
 * time zone (L-23, D-077).
 */

const EASTERN = "America/New_York";
const CENTRAL = "America/Chicago";
const SETTINGS: NoticeSettings = { membersMeetingNoticeDays: 14, boardMeetingBylawsOwnRule: false };

const PLAIN: AgendaFlags = { assessment: null, parcelUseRuleChange: false, petitionReceivedOn: null };

function deadline(
  date: string,
  time: string,
  timeZone: string,
  publishAt = new Date("2000-01-01T00:00:00Z"),
  options: Partial<Pick<NoticeDeadlineInput, "meetingKind" | "agenda">> = {},
) {
  return noticeDeadline({
    meetingType: "board_meeting",
    meetingKind: options.meetingKind ?? "regular",
    agenda: options.agenda ?? [PLAIN],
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
    expect(deadline(date, time, timeZone).websiteDeadline?.toISOString()).toBe(expected);
  });

  it("is never less than 48 hours before the start", () => {
    for (const [date, time, zone] of [
      ["2026-03-09", "18:30", EASTERN],
      ["2026-11-02", "18:30", EASTERN],
      ["2026-03-09", "18:30", CENTRAL],
      ["2026-11-02", "18:30", CENTRAL],
    ] as const) {
      const start = localInstant(date, time, zone).getTime();
      const due = deadline(date, time, zone).websiteDeadline!.getTime();
      expect(start - due).toBeGreaterThanOrEqual(48 * 60 * 60 * 1000);
    }
  });

  it("the same clock time in Central is an hour later than in Eastern", () => {
    const eastern = deadline("2026-11-23", "18:30", EASTERN).websiteDeadline!.getTime();
    const central = deadline("2026-11-23", "18:30", CENTRAL).websiteDeadline!.getTime();
    expect(central - eastern).toBe(60 * 60 * 1000);
  });

  it("doesn't move when the bylaws set their own Board Meeting rule", () => {
    const startsAt = localInstant("2026-11-23", "18:30", EASTERN);
    const publishAt = new Date("2026-11-20T12:00:00Z");
    const base = { meetingType: "board_meeting", meetingKind: "regular", agenda: [PLAIN], startsAt } as const;
    const statutory = noticeDeadline({ ...base, timeZone: EASTERN, settings: SETTINGS, publishAt });
    const bylaws = noticeDeadline({
      ...base,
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

// ---------------------------------------------------------------------------
// Agenda flags (D-076): the strictest sets the deadline
// ---------------------------------------------------------------------------

const REGULAR_ASSESSMENT: AgendaFlags = { ...PLAIN, assessment: "regular" };
const SPECIAL_ASSESSMENT: AgendaFlags = { ...PLAIN, assessment: "special" };
const PARCEL_USE: AgendaFlags = { ...PLAIN, parcelUseRuleChange: true };
const PETITION: AgendaFlags = { ...PLAIN, petitionReceivedOn: "2026-11-02" };

describe("the flags on a Board Meeting's Agenda Items", () => {
  // A meeting on Monday 14 December 2026 at 6:30 pm EST. 48 hours before is
  // Saturday the 12th at 6:30 pm; 14 days before is Monday 30 November at 6:30 pm.
  const FORTY_EIGHT_HOURS = "2026-12-12T23:30:00.000Z";
  const FOURTEEN_DAYS = "2026-11-30T23:30:00.000Z";

  it.each([
    ["no items flagged", [PLAIN, PLAIN], "48 hours", FORTY_EIGHT_HOURS, []],
    // A regular assessment needs its statement on the Notice, not a longer period ((2)(c)2).
    ["a regular assessment", [REGULAR_ASSESSMENT], "48 hours", FORTY_EIGHT_HOURS, []],
    ["a special assessment", [SPECIAL_ASSESSMENT], "14 days", FOURTEEN_DAYS, ["special_assessment"]],
    ["a parcel-use rule change", [PARCEL_USE], "14 days", FOURTEEN_DAYS, ["parcel_use_rule_change"]],
    ["an owner petition", [PETITION], "14 days", FOURTEEN_DAYS, ["owner_petition"]],
    ["a flagged item among plain ones", [PLAIN, PARCEL_USE, PLAIN], "14 days", FOURTEEN_DAYS, ["parcel_use_rule_change"]],
    [
      "a regular assessment and a parcel-use rule change: the strictest wins",
      [REGULAR_ASSESSMENT, PARCEL_USE],
      "14 days",
      FOURTEEN_DAYS,
      ["parcel_use_rule_change"],
    ],
    [
      "every flag on one item",
      [{ assessment: "special", parcelUseRuleChange: true, petitionReceivedOn: "2026-11-02" }],
      "14 days",
      FOURTEEN_DAYS,
      ["special_assessment", "parcel_use_rule_change", "owner_petition"],
    ],
    [
      "each flag on its own item, each named once",
      [PETITION, SPECIAL_ASSESSMENT, PETITION, PARCEL_USE],
      "14 days",
      FOURTEEN_DAYS,
      ["special_assessment", "parcel_use_rule_change", "owner_petition"],
    ],
  ] satisfies [string, AgendaFlags[], string, string, string[]][])("%s", (_label, agenda, period, expected, setBy) => {
    const result = deadline("2026-12-14", "18:30", EASTERN, undefined, { agenda });
    expect(result.period).toBe(period);
    expect(result.websiteDeadline?.toISOString()).toBe(expected);
    expect(result.setBy).toEqual(setBy);
  });

  it.each([
    // The autumn change falls between deadline and meeting: 6:30 pm EDT fourteen
    // days earlier comes an hour before 336 elapsed hours.
    ["a meeting just after clocks go back", "2026-11-10", "18:30", "2026-10-27T22:30:00.000Z"],
    // The spring change: 336 elapsed hours before 6:30 pm EDT is 5:30 pm EST, an
    // hour before the same clock time.
    ["a meeting just after clocks go forward", "2026-03-20", "18:30", "2026-03-06T22:30:00.000Z"],
    ["across New Year", "2027-01-04", "10:00", "2026-12-21T15:00:00.000Z"],
  ])("14 days: %s", (_label, date, time, expected) => {
    const result = deadline(date, time, EASTERN, undefined, { agenda: [SPECIAL_ASSESSMENT] });
    expect(result.websiteDeadline?.toISOString()).toBe(expected);
    const start = localInstant(date, time, EASTERN).getTime();
    expect(start - result.websiteDeadline!.getTime()).toBeGreaterThanOrEqual(14 * 24 * 60 * 60 * 1000);
  });

  it.each([
    ["the day before the 14-day deadline", "2026-11-29T23:30:00Z", false],
    ["exactly at the 14-day deadline", "2026-11-30T23:30:00Z", false],
    ["a second after it, though still days ahead of 48 hours", "2026-11-30T23:30:01Z", true],
  ])("a flagged Notice published %s: late is %s", (_label, publishAt, late) => {
    expect(deadline("2026-12-14", "18:30", EASTERN, new Date(publishAt), { agenda: [PETITION] }).late).toBe(late);
  });
});

describe("an emergency Board Meeting (D-078)", () => {
  it.each([
    ["with plain items", [PLAIN]],
    ["with a special assessment", [SPECIAL_ASSESSMENT]],
    ["with every flag", [SPECIAL_ASSESSMENT, PARCEL_USE, PETITION]],
  ] satisfies [string, AgendaFlags[]][])("has no deadline %s", (_label, agenda) => {
    expect(deadline("2026-12-14", "18:30", EASTERN, undefined, { meetingKind: "emergency", agenda })).toEqual({
      period: null,
      websiteDeadline: null,
      late: false,
      setBy: [],
    });
  });

  it("is never late, even published after it starts", () => {
    const afterStart = new Date("2026-12-15T00:00:00Z");
    expect(deadline("2026-12-14", "18:30", EASTERN, afterStart, { meetingKind: "emergency" }).late).toBe(false);
  });
});

describe("an owner petition's 'place by' date (§ 720.303(2)(d))", () => {
  it.each([
    ["2026-10-01", "2026-11-30"],
    ["2026-12-15", "2027-02-13"],
    // 2028 is a leap year, so 29 February counts.
    ["2028-01-15", "2028-03-15"],
    ["2027-01-15", "2027-03-16"],
  ])("received %s: placed on an agenda by %s", (received, placeBy) => {
    expect(petitionPlaceBy(received)).toBe(placeBy);
  });
});
