import { describe, expect, it } from "vitest";

import {
  boardMeetingNoticedIn,
  ownerQuestionsWarning,
  previousQuarter,
  quarterlyMeetingsApply,
  quarterOf,
  type NoticedBoardMeeting,
} from "@/server/notices/quarterly";

/**
 * The quarterly Board Meeting rule (§ 718.112(2)(c), D-267): calendar quarters
 * (L-45), for a condominium of more than 10 units, warning and reminding only.
 */

describe("quarters", () => {
  it.each([
    ["2027-01-01", "2027-Q1", "2027-01-01", "2027-03-31", "January to March 2027"],
    ["2027-05-15", "2027-Q2", "2027-04-01", "2027-06-30", "April to June 2027"],
    ["2027-09-30", "2027-Q3", "2027-07-01", "2027-09-30", "July to September 2027"],
    ["2026-12-31", "2026-Q4", "2026-10-01", "2026-12-31", "October to December 2026"],
  ])("puts %s in %s", (date, id, firstDay, lastDay, name) => {
    expect(quarterOf(date)).toEqual({ id, firstDay, lastDay, name });
  });

  it("goes back across a year", () => {
    expect(previousQuarter(quarterOf("2027-02-10")).id).toBe("2026-Q4");
    expect(previousQuarter(quarterOf("2027-08-10")).id).toBe("2027-Q2");
  });
});

describe("whether the rule applies", () => {
  it.each<[string, "720" | "718", number | null, number | null, boolean]>([
    ["a condominium of 11 Units", "718", 11, null, true],
    ["a condominium of 10 Units", "718", 10, null, false],
    ["a condominium with 11 on the Roster and none declared", "718", null, 11, true],
    ["a condominium whose declared count wins over the Roster", "718", 10, 40, false],
    ["a condominium with no count", "718", null, null, false],
    ["a Chapter 720 Association", "720", 120, 120, false],
  ])("%s", (_label, chapter, declared, onRoster, applies) => {
    expect(quarterlyMeetingsApply(chapter, { declared, onRoster })).toBe(applies);
  });
});

describe("the owner-questions warning", () => {
  const notice = {
    id: "notice-1",
    meetingType: "board_meeting" as const,
    meetingKind: "regular" as const,
    meetingDate: "2027-02-10",
    agendaKinds: ["business" as const],
  };
  const other = (meetingDate: string, kinds: NoticedBoardMeeting["agendaKinds"], noticeId = "notice-2"): NoticedBoardMeeting => ({
    noticeId,
    meetingType: "board_meeting",
    meetingDate,
    agendaKinds: kinds,
  });

  it("warns for a Board Meeting with no Owner questions item in a quarter with none", () => {
    expect(ownerQuestionsWarning({ applies: true, notice, others: [] })?.id).toBe("2027-Q1");
    expect(ownerQuestionsWarning({ applies: true, notice, others: [other("2027-04-10", ["owner_questions"])] })?.id).toBe(
      "2027-Q1",
    );
  });

  it("doesn't warn when the agenda has one, or another Board Meeting in the quarter does", () => {
    expect(ownerQuestionsWarning({ applies: true, notice: { ...notice, agendaKinds: ["owner_questions"] }, others: [] })).toBeNull();
    expect(ownerQuestionsWarning({ applies: true, notice, others: [other("2027-03-31", ["owner_questions"])] })).toBeNull();
  });

  it("doesn't count the Notice's own published version", () => {
    expect(
      ownerQuestionsWarning({ applies: true, notice, others: [other("2027-02-10", ["owner_questions"], "notice-1")] })?.id,
    ).toBe("2027-Q1");
  });

  it("doesn't warn for an emergency, a Unit Owners' Meeting, or where the rule doesn't apply", () => {
    expect(ownerQuestionsWarning({ applies: true, notice: { ...notice, meetingKind: "emergency" }, others: [] })).toBeNull();
    expect(
      ownerQuestionsWarning({ applies: true, notice: { ...notice, meetingType: "members_meeting", meetingKind: "annual" }, others: [] }),
    ).toBeNull();
    expect(ownerQuestionsWarning({ applies: false, notice, others: [] })).toBeNull();
  });

  it("counts only Board Meetings as noticed in a quarter", () => {
    const q1 = quarterOf("2027-01-15");
    expect(boardMeetingNoticedIn(q1, [{ meetingType: "members_meeting", meetingDate: "2027-01-20" }])).toBe(false);
    expect(boardMeetingNoticedIn(q1, [{ meetingType: "board_meeting", meetingDate: "2027-03-31" }])).toBe(true);
  });
});
