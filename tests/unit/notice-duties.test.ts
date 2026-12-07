import { describe, expect, it } from "vitest";

import type { AgendaFlags } from "@/server/notices/deadline";
import { dutyStatus, noticeDuties, type DutyMeeting, type DutySettings } from "@/server/notices/duties";

/**
 * The notice duty checklist (D-079, D-135; L-5, L-12, L-13, L-14, L-15): which
 * lines a published Notice has, set by the notice settings, each due by the
 * same clock-time reading as the Notice's deadline.
 */

const ZONE = "America/New_York";
/** Monday 14 December 2026 at 7:00 pm EST. */
const STARTS_AT = new Date("2026-12-15T00:00:00Z");
const FORTY_EIGHT_HOURS = new Date("2026-12-13T00:00:00Z");
const FOURTEEN_DAYS = new Date("2026-12-01T00:00:00Z");
const TEN_DAYS = new Date("2026-12-05T00:00:00Z");

const PLAIN: AgendaFlags = { assessment: null, parcelUseRuleChange: false, petitionReceivedOn: null };
const STATUTE: DutySettings = {
  membersMeetingNoticeDays: 14,
  membersMeetingBylawsOwnRule: false,
  boardMeetingBylawsRule: null,
  websiteNoticeRuleAdopted: false,
};

const board = (meeting: Partial<DutyMeeting> = {}): DutyMeeting => ({
  meetingType: "board_meeting",
  meetingKind: "regular",
  agenda: [PLAIN],
  announcedBeforeAdjournment: false,
  startsAt: STARTS_AT,
  ...meeting,
});
const members = (meetingKind: string, meeting: Partial<DutyMeeting> = {}): DutyMeeting =>
  board({ meetingType: "members_meeting", meetingKind, ...meeting });
const duties = (meeting: DutyMeeting, settings: Partial<DutySettings> = {}) =>
  noticeDuties(meeting, { ...STATUTE, ...settings }, ZONE).map(({ duty, dueAt }) => [duty, dueAt.toISOString()]);

describe("a regular Board Meeting's lines (§ 720.303(2)(c), L-5)", () => {
  it("is posted in the community 48 hours before, or mailed 7 days before, when the (2)(c)1 rule isn't adopted", () => {
    expect(duties(board())).toEqual([["board_posting", FORTY_EIGHT_HOURS.toISOString()]]);
    const [line] = noticeDuties(board(), STATUTE, ZONE);
    expect(line!.text).toContain("conspicuous place in the community at least 48 hours before");
    expect(line!.text).toContain("mail or deliver it to owners at least 7 days before");
    expect(line!.citation).toBe("§ 720.303(2)(c)1; L-5");
  });

  it("is the hyperlinked e-mail instead once the (2)(c)1 rule is adopted", () => {
    expect(duties(board(), { websiteNoticeRuleAdopted: true })).toEqual([
      ["hyperlinked_email", FORTY_EIGHT_HOURS.toISOString()],
    ]);
  });

  it("is mailing and posting 14 days before when a flag needs 14 days, whichever rule is adopted", () => {
    for (const flags of [
      { ...PLAIN, assessment: "special" as const },
      { ...PLAIN, parcelUseRuleChange: true },
      { ...PLAIN, petitionReceivedOn: "2026-11-01" },
    ]) {
      expect(duties(board({ agenda: [PLAIN, flags] }))).toEqual([["fourteen_day", FOURTEEN_DAYS.toISOString()]]);
      expect(duties(board({ agenda: [flags] }), { websiteNoticeRuleAdopted: true })).toEqual([
        ["fourteen_day", FOURTEEN_DAYS.toISOString()],
      ]);
    }
    // A regular assessment needs only its statement, not 14 days.
    expect(duties(board({ agenda: [{ ...PLAIN, assessment: "regular" }] }))).toEqual([
      ["board_posting", FORTY_EIGHT_HOURS.toISOString()],
    ]);
  });

  it("is the bylaws' own rule in place of every statutory line, due by the calculated deadline", () => {
    const settings = { boardMeetingBylawsRule: "Posted on the clubhouse board 72 hours ahead.", websiteNoticeRuleAdopted: true };
    expect(duties(board(), settings)).toEqual([["bylaws_rule", FORTY_EIGHT_HOURS.toISOString()]]);
    expect(duties(board({ agenda: [{ ...PLAIN, parcelUseRuleChange: true }] }), settings)).toEqual([
      ["bylaws_rule", FOURTEEN_DAYS.toISOString()],
    ]);
    expect(noticeDuties(board(), { ...STATUTE, ...settings }, ZONE)[0]!.text).toBe(
      "Follow your bylaws' notice rule: Posted on the clubhouse board 72 hours ahead.",
    );
  });

  it("has none in an emergency (D-078)", () => {
    expect(duties(board({ meetingKind: "emergency" }))).toEqual([]);
  });
});

describe("a Members' Meeting's lines (§ 720.306(5), L-12, L-14, L-15)", () => {
  it("gives actual notice by the bylaws' delivery deadline, and asks for the affidavit by the meeting when the bylaws are silent", () => {
    for (const kind of ["annual", "special"]) {
      expect(duties(members(kind), { membersMeetingNoticeDays: 10 })).toEqual([
        ["actual_notice", TEN_DAYS.toISOString()],
        ["affidavit", STARTS_AT.toISOString()],
      ]);
    }
    expect(noticeDuties(members("annual"), STATUTE, ZONE)[0]!.text).toContain("Publishing on the website doesn't do this.");
  });

  it("leaves the affidavit off when the bylaws set their own notice rule", () => {
    expect(duties(members("annual"), { membersMeetingBylawsOwnRule: true })).toEqual([
      ["actual_notice", FOURTEEN_DAYS.toISOString()],
    ]);
  });

  it("follows the Board Meeting posting rules for an adjourned meeting (§ 720.306(7), L-13), never the bylaws' Board Meeting rule", () => {
    expect(duties(members("adjourned"), { boardMeetingBylawsRule: "Our own rule." })).toEqual([
      ["board_posting", FORTY_EIGHT_HOURS.toISOString()],
    ]);
    expect(duties(members("adjourned"), { websiteNoticeRuleAdopted: true })).toEqual([
      ["hyperlinked_email", FORTY_EIGHT_HOURS.toISOString()],
    ]);
  });

  it("has none for an adjourned meeting announced before adjournment (D-077)", () => {
    expect(duties(members("adjourned", { announcedBeforeAdjournment: true }))).toEqual([]);
  });
});

describe("where a line stands (D-135)", () => {
  const [posting] = noticeDuties(board(), STATUTE, ZONE);
  const [, affidavit] = noticeDuties(members("annual"), STATUTE, ZONE);

  it("is open until its due time, and overdue after it", () => {
    const at = (iso: string) => dutyStatus(posting!, undefined, { now: new Date(iso), affidavitUploadedAt: null });
    expect(at(FORTY_EIGHT_HOURS.toISOString())).toEqual({ outcome: "open", overdue: false });
    expect(at("2026-12-13T00:00:00.001Z")).toEqual({ outcome: "open", overdue: true });
  });

  it("is what was recorded against it", () => {
    const record = { outcome: "done" as const, doneOn: "2026-12-10", recordedAt: TEN_DAYS, recordedBy: "A Manager", noticeVersion: 1 };
    expect(dutyStatus(posting!, record, { now: STARTS_AT, affidavitUploadedAt: null })).toBe(record);
  });

  it("is met by an upload for the affidavit, even after it was closed as Not done", () => {
    const notDone = { outcome: "not_done" as const, reason: "Lost.", recordedAt: STARTS_AT, recordedBy: "A Manager", noticeVersion: 1 };
    expect(dutyStatus(affidavit!, notDone, { now: STARTS_AT, affidavitUploadedAt: TEN_DAYS })).toEqual({
      outcome: "uploaded",
      uploadedAt: TEN_DAYS,
    });
  });
});
