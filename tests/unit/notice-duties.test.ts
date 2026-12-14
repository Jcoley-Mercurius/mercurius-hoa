import { describe, expect, it } from "vitest";

import { wordsFor } from "@/lib/words";
import type { AgendaFlags } from "@/server/notices/deadline";
import { dutyStatus, noticeDuties, type DutyMeeting, type DutySettings } from "@/server/notices/duties";

/**
 * The notice duty checklist (D-079, D-135; L-5, L-12, L-13, L-14, L-15): which
 * lines a published Notice has, set by the notice settings, each due by the
 * same clock-time reading as the Notice's deadline.
 */

const ZONE = "America/New_York";
const HOA = wordsFor("720");
/** Monday 14 December 2026 at 7:00 pm EST. */
const STARTS_AT = new Date("2026-12-15T00:00:00Z");
const FORTY_EIGHT_HOURS = new Date("2026-12-13T00:00:00Z");
const FOURTEEN_DAYS = new Date("2026-12-01T00:00:00Z");
const TEN_DAYS = new Date("2026-12-05T00:00:00Z");

const PLAIN: AgendaFlags = { assessment: null, parcelUseRuleChange: false, petitionReceivedOn: null, proposedBudget: false };
const STATUTE: DutySettings = {
  governingChapter: "720",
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
  noticeDuties(meeting, { ...STATUTE, ...settings }, ZONE, wordsFor(settings.governingChapter ?? "720")).map(
    ({ duty, dueAt }) => [duty, dueAt.toISOString()],
  );

describe("a regular Board Meeting's lines (§ 720.303(2)(c), L-5)", () => {
  it("is posted in the community 48 hours before, or mailed 7 days before, when the (2)(c)1 rule isn't adopted", () => {
    expect(duties(board())).toEqual([["board_posting", FORTY_EIGHT_HOURS.toISOString()]]);
    const [line] = noticeDuties(board(), STATUTE, ZONE, HOA);
    expect(line!.text).toContain("conspicuous place in the community at least 48 hours before");
    expect(line!.text).toContain("mail or deliver it to owners at least 7 days before");
    expect(line!.citation).toBe("§ 720.303(2)(c)1; L-5");
  });

  it("is the hyperlinked e-mail instead once the (2)(c)1 rule is adopted", () => {
    expect(duties(board(), { websiteNoticeRuleAdopted: true })).toEqual([
      ["hyperlinked_email", FORTY_EIGHT_HOURS.toISOString()],
    ]);
    // Chapter 720's line is untouched by the condominium rule (D-287).
    const [line] = noticeDuties(board(), { ...STATUTE, websiteNoticeRuleAdopted: true }, ZONE, HOA);
    expect(line!.text).toBe("E-mail the notice, with a hyperlink to it on the website, to owners with a consented notice e-mail.");
    expect(line!.citation).toBe("§ 720.303(2)(c)1; L-5");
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
    expect(noticeDuties(board(), { ...STATUTE, ...settings }, ZONE, HOA)[0]!.text).toBe(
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
    expect(noticeDuties(members("annual"), STATUTE, ZONE, HOA)[0]!.text).toContain("Publishing on the website doesn't do this.");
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
  const [posting] = noticeDuties(board(), STATUTE, ZONE, HOA);
  const [, affidavit] = noticeDuties(members("annual"), STATUTE, ZONE, HOA);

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

describe("a condominium's lines (§ 718.112(2)(c)–(e), D-264)", () => {
  const CONDO: Partial<DutySettings> = { governingChapter: "718" };
  const flagged = (flags: Partial<AgendaFlags>) => ({ agenda: [{ ...PLAIN, ...flags }] });
  const lines = (meeting: DutyMeeting) => noticeDuties(meeting, { ...STATUTE, ...CONDO }, ZONE, wordsFor("718"));

  it("posts a regular Board Meeting on the condominium property 48 continuous hours before, with no affidavit", () => {
    expect(duties(board(), CONDO)).toEqual([["board_posting", FORTY_EIGHT_HOURS.toISOString()]]);
    const [line] = lines(board());
    expect(line!.text).toContain("at the place on the condominium property your Board's rule designates, at least 48 continuous hours before");
    expect(line!.text).toContain("Posting on the website doesn't do this.");
    expect(line!.citation).toBe("§ 718.112(2)(c)1.–2.");
  });

  it("ignores the Chapter 720 bylaws settings", () => {
    const settings = { ...CONDO, boardMeetingBylawsRule: "Posted 3 days ahead." };
    expect(duties(board(), settings)).toEqual([["board_posting", FORTY_EIGHT_HOURS.toISOString()]]);
  });

  describe("with the § 718.112(2)(c)2. website-notice rule adopted (D-287)", () => {
    const RULE: Partial<DutySettings> = { ...CONDO, websiteNoticeRuleAdopted: true };

    it("adds the hyperlinked e-mail to a Board Meeting beside the posting, by the same deadline", () => {
      expect(duties(board(), RULE)).toEqual([
        ["board_posting", FORTY_EIGHT_HOURS.toISOString()],
        ["hyperlinked_email", FORTY_EIGHT_HOURS.toISOString()],
      ]);
      const [, email] = noticeDuties(board(), { ...STATUTE, ...RULE }, ZONE, wordsFor("718"));
      expect(email!.text).toBe(
        "E-mail the notice, with a hyperlink to it on the website, to each unit owner whose e-mail address is in the official records.",
      );
      expect(email!.citation).toBe("§ 718.112(2)(c)2.");
    });

    it("adds it to a 14-day Board Meeting too, without asking for a second affidavit", () => {
      expect(duties(board(flagged({ assessment: "special", proposedBudget: true })), RULE)).toEqual([
        ["fourteen_day", FOURTEEN_DAYS.toISOString()],
        ["hyperlinked_email", FOURTEEN_DAYS.toISOString()],
        ["budget_notice", FOURTEEN_DAYS.toISOString()],
        ["affidavit", STARTS_AT.toISOString()],
      ]);
      const affidavit = noticeDuties(
        board(flagged({ assessment: "special", proposedBudget: true })),
        { ...STATUTE, ...RULE },
        ZONE,
        wordsFor("718"),
      ).at(-1)!;
      expect(affidavit.citation).toBe("§ 718.112(2)(c)1.; § 718.112(2)(e)1.; § 718.111(12)(g)2.r");
    });

    it("leaves a Unit Owners' Meeting as it is (L-52)", () => {
      for (const kind of ["annual", "special", "adjourned"]) {
        expect(duties(members(kind), RULE)).toEqual(duties(members(kind), CONDO));
      }
    });

    it("leaves an emergency Board Meeting with none", () => {
      expect(duties(board({ meetingKind: "emergency" }), RULE)).toEqual([]);
    });

    it("never cites Chapter 720", () => {
      const all = [board(), board(flagged({ assessment: "special" })), members("annual")].flatMap((meeting) =>
        noticeDuties(meeting, { ...STATUTE, ...RULE }, ZONE, wordsFor("718")),
      );
      expect(all.map((line) => line.citation).join(" ")).not.toContain("720");
    });
  });

  it.each([
    ["a special assessment", { assessment: "special" as const }],
    ["a unit-use rule change", { parcelUseRuleChange: true }],
  ])("mails and posts %s 14 days before, with an affidavit by the meeting", (_label, flags) => {
    expect(duties(board(flagged(flags)), CONDO)).toEqual([
      ["fourteen_day", FOURTEEN_DAYS.toISOString()],
      ["affidavit", STARTS_AT.toISOString()],
    ]);
    const [, affidavit] = lines(board(flagged(flags)));
    expect(affidavit!.citation).toBe("§ 718.112(2)(c)1.; § 718.111(12)(g)2.r");
    expect(affidavit!.text).toContain("Published to the Owner Area under Affidavits");
  });

  it("keeps the 48 hours for an owner petition: § 718.112(2)(c)1. sets no 14 days for it", () => {
    expect(duties(board(flagged({ petitionReceivedOn: "2026-11-02" })), CONDO)).toEqual([
      ["board_posting", FORTY_EIGHT_HOURS.toISOString()],
    ]);
  });

  it("delivers a proposed budget 14 days before, with an affidavit, beside the posting", () => {
    expect(duties(board(flagged({ proposedBudget: true })), CONDO)).toEqual([
      ["board_posting", FOURTEEN_DAYS.toISOString()],
      ["budget_notice", FOURTEEN_DAYS.toISOString()],
      ["affidavit", STARTS_AT.toISOString()],
    ]);
    const [, budget, affidavit] = lines(board(flagged({ proposedBudget: true })));
    expect(budget!.text).toContain("the notice and a copy of the proposed annual budget, at least 14 days before");
    expect(affidavit!.citation).toBe("§ 718.112(2)(e)1.; § 718.111(12)(g)2.r");
  });

  it("asks for one affidavit however many rules need it", () => {
    const both = board(flagged({ assessment: "special", proposedBudget: true }));
    expect(duties(both, CONDO).map(([duty]) => duty)).toEqual(["fourteen_day", "budget_notice", "affidavit"]);
    expect(lines(both).at(-1)!.citation).toBe("§ 718.112(2)(c)1.; § 718.112(2)(e)1.; § 718.111(12)(g)2.r");
  });

  it("mails and posts an annual Unit Owners' Meeting 14 days before, whatever the bylaws say, with an affidavit", () => {
    expect(duties(members("annual"), { ...CONDO, membersMeetingNoticeDays: 10, membersMeetingBylawsOwnRule: true })).toEqual([
      ["actual_notice", FOURTEEN_DAYS.toISOString()],
      ["affidavit", STARTS_AT.toISOString()],
    ]);
    const [notice, affidavit] = lines(members("annual"));
    expect(notice!.text).toContain("with its agenda, to every unit owner");
    expect(notice!.text).toContain("for at least 14 continuous days");
    expect(affidavit!.text).toContain("United States Postal Service certificate of mailing");
    expect(affidavit!.citation).toBe("§ 718.112(2)(d)4.; § 718.111(12)(g)2.r");
  });

  it("mails a special or adjourned Unit Owners' Meeting by the bylaws' timeframe", () => {
    for (const kind of ["special", "adjourned"]) {
      expect(duties(members(kind), { ...CONDO, membersMeetingNoticeDays: 10 })).toEqual([
        ["actual_notice", TEN_DAYS.toISOString()],
        ["affidavit", STARTS_AT.toISOString()],
      ]);
    }
  });

  it("adds the budget mailing to a Unit Owners' Meeting that considers the budget", () => {
    expect(duties(members("special", flagged({ proposedBudget: true })), CONDO).map(([duty]) => duty)).toEqual([
      "actual_notice",
      "budget_notice",
      "affidavit",
    ]);
  });

  it("has none for an emergency, or an adjourned meeting announced before adjournment", () => {
    expect(duties(board({ meetingKind: "emergency" }), CONDO)).toEqual([]);
    expect(duties(members("adjourned", { announcedBeforeAdjournment: true }), CONDO)).toEqual([]);
  });
});
