import { describe, expect, it } from "vitest";

import { localInstant } from "@/server/clock/calendar";
import {
  noticeDeadline,
  petitionPlaceBy,
  type AgendaFlags,
  type BoardMeetingKind,
  type MembersMeetingKind,
  type NoticeSettings,
} from "@/server/notices/deadline";

/**
 * The Board Meeting deadline: 48 hours (§ 720.303(2)(c)1), or 14 days when an
 * Agenda Item is flagged (2)(c)2 or (2)(d), or none in an emergency (D-076,
 * D-078). The Members' Meeting deadlines: 14 days on the website with the
 * bylaws' delivery deadline (L-12), or 48 hours for an adjourned meeting with a
 * note under 14 days (L-13), or none once its adjournment announced it (D-077).
 * Counted back from the start time by clock time in the Association's time zone
 * (L-23, D-077).
 */

const EASTERN = "America/New_York";
const CENTRAL = "America/Chicago";
const SETTINGS: NoticeSettings = { governingChapter: "720", membersMeetingNoticeDays: 14, boardMeetingBylawsOwnRule: false };

const PLAIN: AgendaFlags = { assessment: null, parcelUseRuleChange: false, petitionReceivedOn: null, proposedBudget: false };

function deadline(
  date: string,
  time: string,
  timeZone: string,
  publishAt = new Date("2000-01-01T00:00:00Z"),
  options: { meetingKind?: BoardMeetingKind; agenda?: AgendaFlags[] } = {},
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
      [{ assessment: "special", parcelUseRuleChange: true, petitionReceivedOn: "2026-11-02", proposedBudget: false }],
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
      lateWarning: false,
      noticedEarlier: false,
      setBy: [],
      deliveryDeadline: null,
      mayNeedFourteenDays: false,
      none: "emergency",
    });
  });

  it("is never late, even published after it starts", () => {
    const afterStart = new Date("2026-12-15T00:00:00Z");
    expect(deadline("2026-12-14", "18:30", EASTERN, afterStart, { meetingKind: "emergency" }).late).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Members' Meetings (D-077; § 720.303(4)(b)1.l, § 720.306(5), (7))
// ---------------------------------------------------------------------------

function membersDeadline(
  meetingKind: MembersMeetingKind,
  publishAt: string,
  options: { noticeDays?: number; announced?: boolean; date?: string; time?: string } = {},
) {
  return noticeDeadline({
    meetingType: "members_meeting",
    meetingKind,
    announcedBeforeAdjournment: options.announced ?? false,
    startsAt: localInstant(options.date ?? "2026-12-14", options.time ?? "19:00", EASTERN),
    timeZone: EASTERN,
    settings: { ...SETTINGS, membersMeetingNoticeDays: options.noticeDays ?? 14 },
    publishAt: new Date(publishAt),
  });
}

describe("a Members' Meeting's deadlines", () => {
  // Monday 14 December 2026 at 7:00 pm EST (00:00Z on the 15th). 14 days before
  // is Monday 30 November at 7:00 pm; 48 hours before is Saturday the 12th.
  const FOURTEEN_DAYS = "2026-12-01T00:00:00.000Z";
  const FORTY_EIGHT_HOURS = "2026-12-13T00:00:00.000Z";
  const iso = (date: Date | null) => date?.toISOString() ?? null;

  it.each([
    // kind, bylaws' period, publish time, period, website deadline, late, delivery deadline, 14-day note
    ["annual, published 3 weeks ahead", "annual", 14, "2026-11-23T15:00:00Z", "14 days", FOURTEEN_DAYS, false, FOURTEEN_DAYS, false],
    ["annual, exactly 14 days ahead", "annual", 14, "2026-12-01T00:00:00Z", "14 days", FOURTEEN_DAYS, false, FOURTEEN_DAYS, false],
    ["annual, a second late", "annual", 14, "2026-12-01T00:00:01Z", "14 days", FOURTEEN_DAYS, true, FOURTEEN_DAYS, false],
    ["special, published 3 weeks ahead", "special", 14, "2026-11-23T15:00:00Z", "14 days", FOURTEEN_DAYS, false, FOURTEEN_DAYS, false],
    ["special, published 10 days ahead", "special", 14, "2026-12-04T15:00:00Z", "14 days", FOURTEEN_DAYS, true, FOURTEEN_DAYS, false],
    // L-12: the bylaws' period moves the delivery deadline, never the website's.
    ["annual, bylaws of 30 days", "annual", 30, "2026-11-23T15:00:00Z", "14 days", FOURTEEN_DAYS, false, "2026-11-15T00:00:00.000Z", false],
    ["annual, bylaws of 10 days", "annual", 10, "2026-11-23T15:00:00Z", "14 days", FOURTEEN_DAYS, false, "2026-12-05T00:00:00.000Z", false],
    ["special, bylaws of 60 days", "special", 60, "2026-12-04T15:00:00Z", "14 days", FOURTEEN_DAYS, true, "2026-10-15T23:00:00.000Z", false],
    // § 720.306(7) → § 720.303(2): 48 hours, with L-13's note under 14 days. The bylaws' period plays no part.
    ["adjourned, published 3 weeks ahead", "adjourned", 14, "2026-11-23T15:00:00Z", "48 hours", FORTY_EIGHT_HOURS, false, null, false],
    ["adjourned, exactly 14 days ahead", "adjourned", 30, "2026-12-01T00:00:00Z", "48 hours", FORTY_EIGHT_HOURS, false, null, false],
    ["adjourned, published 10 days ahead", "adjourned", 14, "2026-12-04T15:00:00Z", "48 hours", FORTY_EIGHT_HOURS, false, null, true],
    ["adjourned, exactly 48 hours ahead", "adjourned", 14, "2026-12-13T00:00:00Z", "48 hours", FORTY_EIGHT_HOURS, false, null, true],
    ["adjourned, the day before", "adjourned", 14, "2026-12-13T15:00:00Z", "48 hours", FORTY_EIGHT_HOURS, true, null, true],
  ] satisfies [string, MembersMeetingKind, number, string, string, string, boolean, string | null, boolean][])(
    "%s",
    (_label, kind, noticeDays, publishAt, period, website, late, delivery, mayNeedFourteenDays) => {
      const result = membersDeadline(kind, publishAt, { noticeDays });
      expect({
        period: result.period,
        websiteDeadline: iso(result.websiteDeadline),
        late: result.late,
        deliveryDeadline: iso(result.deliveryDeadline),
        mayNeedFourteenDays: result.mayNeedFourteenDays,
        setBy: result.setBy,
      }).toEqual({ period, websiteDeadline: website, late, deliveryDeadline: delivery, mayNeedFourteenDays, setBy: [] });
    },
  );

  it.each([
    ["three weeks ahead", "2026-11-23T15:00:00Z"],
    ["the day before", "2026-12-13T15:00:00Z"],
    ["after it started", "2026-12-15T01:00:00Z"],
  ])("an adjourned meeting announced before adjournment has no deadline, published %s", (_label, publishAt) => {
    expect(membersDeadline("adjourned", publishAt, { announced: true })).toEqual({
      period: null,
      websiteDeadline: null,
      late: false,
      lateWarning: false,
      noticedEarlier: false,
      setBy: [],
      deliveryDeadline: null,
      mayNeedFourteenDays: false,
      none: "announced_before_adjournment",
    });
  });

  it("ignores an announcement for an annual or special meeting, which always needs its Notice", () => {
    for (const kind of ["annual", "special"] as const) {
      const result = membersDeadline(kind, "2026-12-04T15:00:00Z", { announced: true });
      expect(result).toMatchObject({ period: "14 days", late: true });
    }
  });

  it.each([
    // The autumn change falls inside both periods: the same clock time comes an hour first.
    ["just after clocks go back", "2026-11-10", "19:00", "2026-10-27T23:00:00.000Z", "2026-10-11T23:00:00.000Z"],
    // The spring change: the elapsed hours come an hour first.
    ["just after clocks go forward", "2026-03-20", "19:00", "2026-03-06T23:00:00.000Z", "2026-02-18T23:00:00.000Z"],
  ])("counts by clock time %s, never short of the full period", (_label, date, time, website, delivery) => {
    const result = membersDeadline("annual", "2026-01-01T00:00:00Z", { date, time, noticeDays: 30 });
    expect(iso(result.websiteDeadline)).toBe(website);
    expect(iso(result.deliveryDeadline)).toBe(delivery);
    const start = localInstant(date, time, EASTERN).getTime();
    expect(start - result.websiteDeadline!.getTime()).toBeGreaterThanOrEqual(14 * 24 * 60 * 60 * 1000);
    expect(start - result.deliveryDeadline!.getTime()).toBeGreaterThanOrEqual(30 * 24 * 60 * 60 * 1000);
  });
});

// ---------------------------------------------------------------------------
// Noticed earlier on the previous website (D-144)
// ---------------------------------------------------------------------------

describe("a meeting noticed earlier on the previous website (D-144, D-236)", () => {
  // Monday 14 December 2026 at 6:30 pm EST: a Board Meeting due on the website by
  // Saturday the 12th at 6:30 pm (23:30Z), and an annual Members' Meeting due by
  // Monday 30 November at 7:00 pm (00:00Z on 1 December).
  const firstPosted = new Date("2026-11-20T14:00:00Z");
  const board = (publishAt: string, firstPostedOnPreviousWebsite: Date | null) =>
    noticeDeadline({
      meetingType: "board_meeting",
      meetingKind: "regular",
      agenda: [PLAIN],
      startsAt: localInstant("2026-12-14", "18:30", EASTERN),
      timeZone: EASTERN,
      settings: SETTINGS,
      publishAt: new Date(publishAt),
      firstPostedOnPreviousWebsite,
    });

  it.each([
    // publish time, earlier posting recorded, late, warning, note
    ["on time, nothing recorded", "2026-12-10T15:00:00Z", null, false, false, false],
    ["on time, with an earlier posting", "2026-12-10T15:00:00Z", firstPosted, false, false, false],
    ["late, nothing recorded", "2026-12-13T15:00:00Z", null, true, true, false],
    ["late, with an earlier posting", "2026-12-13T15:00:00Z", firstPosted, true, false, true],
    ["a second late, with an earlier posting", "2026-12-12T23:30:01Z", firstPosted, true, false, true],
    ["exactly at the deadline, with an earlier posting", "2026-12-12T23:30:00Z", firstPosted, false, false, false],
  ] satisfies [string, string, Date | null, boolean, boolean, boolean][])(
    "a Board Meeting published %s",
    (_label, publishAt, earlier, late, lateWarning, noticedEarlier) => {
      expect(board(publishAt, earlier)).toMatchObject({ late, lateWarning, noticedEarlier });
    },
  );

  // Each published late here; only an earlier posting there by the deadline stands in for the warning.
  it.each([
    // earlier posting, warning, note
    ["before the deadline", "2026-12-12T15:00:00Z", false, true],
    ["exactly at the deadline", "2026-12-12T23:30:00Z", false, true],
    ["a second after the deadline", "2026-12-12T23:30:01Z", true, false],
    ["24 hours before the meeting", "2026-12-13T23:30:00Z", true, false],
  ] satisfies [string, string, boolean, boolean][])(
    "a late Board Meeting first posted on the previous website %s",
    (_label, earlier, lateWarning, noticedEarlier) => {
      expect(board("2026-12-14T15:00:00Z", new Date(earlier))).toMatchObject({ late: true, lateWarning, noticedEarlier });
    },
  );

  it("keeps the late check on the Mercurius HOA publish time: the deadline doesn't move", () => {
    const without = board("2026-12-13T15:00:00Z", null);
    const withEarlier = board("2026-12-13T15:00:00Z", firstPosted);
    expect(withEarlier.websiteDeadline).toEqual(without.websiteDeadline);
    expect(withEarlier.late).toBe(true);
  });

  it("applies to a Members' Meeting's 14 days on the website", () => {
    const result = noticeDeadline({
      meetingType: "members_meeting",
      meetingKind: "annual",
      announcedBeforeAdjournment: false,
      startsAt: localInstant("2026-12-14", "19:00", EASTERN),
      timeZone: EASTERN,
      settings: SETTINGS,
      publishAt: new Date("2026-12-04T15:00:00Z"),
      firstPostedOnPreviousWebsite: firstPosted,
    });
    expect(result).toMatchObject({ period: "14 days", late: true, lateWarning: false, noticedEarlier: true });
  });

  it("changes nothing for an emergency, which has no deadline", () => {
    const result = noticeDeadline({
      meetingType: "board_meeting",
      meetingKind: "emergency",
      agenda: [PLAIN],
      startsAt: localInstant("2026-12-14", "18:30", EASTERN),
      timeZone: EASTERN,
      settings: SETTINGS,
      publishAt: new Date("2026-12-15T00:00:00Z"),
      firstPostedOnPreviousWebsite: firstPosted,
    });
    expect(result).toMatchObject({ late: false, lateWarning: false, noticedEarlier: false });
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

describe("a condominium's deadlines (§ 718.112(2)(c)–(e), § 718.111(12)(g)2.m, D-264)", () => {
  const CONDO: NoticeSettings = { ...SETTINGS, governingChapter: "718" };
  const startsAt = localInstant("2026-12-14", "18:30", EASTERN);
  const FORTY_EIGHT = "2026-12-12T23:30:00.000Z";
  const FOURTEEN = "2026-11-30T23:30:00.000Z";
  const board = (agenda: Partial<AgendaFlags>) =>
    noticeDeadline({
      meetingType: "board_meeting",
      meetingKind: "regular",
      agenda: [{ ...PLAIN, ...agenda }],
      startsAt,
      timeZone: EASTERN,
      settings: CONDO,
      publishAt: new Date("2000-01-01T00:00:00Z"),
    });
  const owners = (meetingKind: "annual" | "special" | "adjourned", settings: Partial<NoticeSettings> = {}, announced = false) =>
    noticeDeadline({
      meetingType: "members_meeting",
      meetingKind,
      announcedBeforeAdjournment: announced,
      startsAt,
      timeZone: EASTERN,
      settings: { ...CONDO, ...settings },
      publishAt: new Date("2000-01-01T00:00:00Z"),
    });

  it.each<[string, Partial<AgendaFlags>, string, string[]]>([
    ["no flag", {}, FORTY_EIGHT, []],
    ["a special assessment", { assessment: "special" }, FOURTEEN, ["special_assessment"]],
    ["a unit-use rule change", { parcelUseRuleChange: true }, FOURTEEN, ["parcel_use_rule_change"]],
    ["a proposed annual budget", { proposedBudget: true }, FOURTEEN, ["proposed_budget"]],
    ["an owner petition, which keeps the 48 hours", { petitionReceivedOn: "2026-11-02" }, FORTY_EIGHT, []],
  ])("gives a Board Meeting with %s its period", (_label, flags, expected, setBy) => {
    const result = board(flags);
    expect(result.websiteDeadline?.toISOString()).toBe(expected);
    expect(result.setBy).toEqual(setBy);
  });

  it("ignores the budget flag for Chapter 720, and keeps its petition rule", () => {
    const hoa = (flags: Partial<AgendaFlags>) =>
      deadline("2026-12-14", "18:30", EASTERN, undefined, { agenda: [{ ...PLAIN, ...flags }] });
    expect(hoa({ proposedBudget: true }).setBy).toEqual([]);
    expect(hoa({ petitionReceivedOn: "2026-11-02" }).setBy).toEqual(["owner_petition"]);
  });

  it("puts every Unit Owners' Meeting on the website 14 days ahead", () => {
    for (const kind of ["annual", "special", "adjourned"] as const) {
      const result = owners(kind);
      expect(result.period).toBe("14 days");
      expect(result.websiteDeadline?.toISOString()).toBe(FOURTEEN);
      expect(result.mayNeedFourteenDays).toBe(false);
    }
  });

  it("delivers an annual meeting's notice 14 days ahead whatever the bylaws say, and any other by the bylaws", () => {
    expect(owners("annual", { membersMeetingNoticeDays: 30 }).deliveryDeadline?.toISOString()).toBe(FOURTEEN);
    expect(owners("special", { membersMeetingNoticeDays: 30 }).deliveryDeadline?.toISOString()).toBe(
      "2026-11-14T23:30:00.000Z",
    );
    expect(owners("adjourned", { membersMeetingNoticeDays: 14 }).deliveryDeadline?.toISOString()).toBe(FOURTEEN);
  });

  it("has none for an adjourned meeting announced before adjournment (L-46)", () => {
    expect(owners("adjourned", {}, true)).toMatchObject({ period: null, none: "announced_before_adjournment" });
  });
});
