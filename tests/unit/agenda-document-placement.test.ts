import { describe, expect, it } from "vitest";

import { wordsFor } from "@/lib/words";
import { localInstant } from "@/server/clock/calendar";
import type { AgendaItemKind, MeetingType } from "@/server/db/schema.generated";
import { documentDeadline } from "@/server/notices/deadline";
import {
  documentRequired,
  flagsProblem,
  kindProblem,
  placement,
  placementProblem,
  placementRule,
} from "@/server/notices/document-placement";

/**
 * Where an Agenda Item's documents go (D-080), which items a meeting may carry
 * (D-076), and a posted document's own deadline: the Notice's on a Board
 * Meeting ((4)(b)1.m), 7 days before a Members' Meeting ((4)(b)1.l), by clock
 * time (L-23).
 */

const EASTERN = "America/New_York";

describe("where a document goes by default", () => {
  it.each<[MeetingType, AgendaItemKind, { posted: boolean; inBoardPacket: boolean }]>([
    // A Board Meeting's documents go in the Board Packet only unless the Manager posts them.
    ["board_meeting", "business", { posted: false, inBoardPacket: true }],
    ["board_meeting", "bid_request", { posted: false, inBoardPacket: true }],
    // Conflict documents are always posted (L-18).
    ["board_meeting", "manager_conflict", { posted: true, inBoardPacket: true }],
    // Closed-session documents are never posted, only put in the Board Packet (L-24).
    ["board_meeting", "closed_session", { posted: false, inBoardPacket: true }],
    // A Members' Meeting has no Board Packet, and its documents are posted.
    ["members_meeting", "business", { posted: true, inBoardPacket: false }],
    ["members_meeting", "bid_request", { posted: true, inBoardPacket: false }],
    ["members_meeting", "governing_document_amendment", { posted: true, inBoardPacket: false }],
  ])("%s, %s item", (meetingType, kind, expected) => {
    expect(placement(placementRule(meetingType, kind), {})).toEqual(expected);
  });
});

describe("what the Manager may choose", () => {
  it("posts a Board Meeting document, keeping it in the Board Packet or not", () => {
    const rule = placementRule("board_meeting", "business");
    expect(placement(rule, { posted: true })).toEqual({ posted: true, inBoardPacket: true });
    expect(placementProblem(rule, { posted: true, inBoardPacket: false }, wordsFor("720"))).toBeNull();
    expect(placement(rule, { posted: true, inBoardPacket: false })).toEqual({ posted: true, inBoardPacket: false });
  });

  it("refuses a Board Meeting document that goes nowhere", () => {
    expect(placementProblem(placementRule("board_meeting", "bid_request"), { posted: false, inBoardPacket: false }, wordsFor("720"))).toBe(
      "A document goes in the Board Packet, is posted to the Owner Area, or both.",
    );
  });

  it("never posts a closed-session document, nor takes it out of the Board Packet", () => {
    const rule = placementRule("board_meeting", "closed_session");
    expect(placementProblem(rule, { posted: true }, wordsFor("720"))).toMatch(/never posted/);
    expect(placementProblem(rule, { inBoardPacket: false }, wordsFor("720"))).toMatch(/always goes in the Board Packet/);
    expect(placement(rule, { posted: true })).toEqual({ posted: false, inBoardPacket: true });
  });

  it("always posts conflict documents and full-text amendments", () => {
    expect(placementProblem(placementRule("board_meeting", "manager_conflict"), { posted: false }, wordsFor("720"))).toMatch(/always posted/);
    expect(placementProblem(placementRule("members_meeting", "governing_document_amendment"), { posted: false }, wordsFor("720"))).toMatch(
      /always posted/,
    );
    // A conflict document may still leave the Board Packet: it is posted.
    expect(placementProblem(placementRule("board_meeting", "manager_conflict"), { inBoardPacket: false }, wordsFor("720"))).toBeNull();
  });

  it("keeps a Members' Meeting document out of a Board Packet it doesn't have, and lets the Manager not post it", () => {
    const rule = placementRule("members_meeting", "business");
    expect(placementProblem(rule, { inBoardPacket: true }, wordsFor("720"))).toBe("A Members' Meeting has no Board Packet.");
    expect(placementProblem(rule, { posted: false }, wordsFor("720"))).toBeNull();
  });
});

describe("which items a meeting carries", () => {
  it("puts a governing-document amendment on a Members' Meeting only", () => {
    expect(kindProblem("members_meeting", "governing_document_amendment", wordsFor("720"))).toBeNull();
    expect(kindProblem("board_meeting", "governing_document_amendment", wordsFor("720"))).toMatch(/§ 720.306\(1\)\(e\)/);
  });

  it("holds closed sessions at a Board Meeting only", () => {
    expect(kindProblem("board_meeting", "closed_session", wordsFor("720"))).toBeNull();
    expect(kindProblem("members_meeting", "closed_session", wordsFor("720"))).toMatch(/§ 720.303\(2\)\(b\)/);
  });

  it("takes a Bid Request item at either", () => {
    expect(kindProblem("board_meeting", "bid_request", wordsFor("720"))).toBeNull();
    expect(kindProblem("members_meeting", "bid_request", wordsFor("720"))).toBeNull();
  });

  it.each([
    ["no flag", { assessment: null, parcelUseRuleChange: false, petitionReceivedOn: null, proposedBudget: false }, false],
    ["an assessment", { assessment: "regular", parcelUseRuleChange: false, petitionReceivedOn: null, proposedBudget: false }, true],
    ["a parcel-use rule change", { assessment: null, parcelUseRuleChange: true, petitionReceivedOn: null, proposedBudget: false }, true],
    ["an owner petition", { assessment: null, parcelUseRuleChange: false, petitionReceivedOn: "2026-11-02", proposedBudget: false }, true],
  ] as const)("takes %s at a Board Meeting, and only no flag at a Members' Meeting", (_label, flags, refused) => {
    expect(flagsProblem("board_meeting", flags, wordsFor("720"))).toBeNull();
    const problem = flagsProblem("members_meeting", flags, wordsFor("720"));
    if (refused) expect(problem).toMatch(/Board Meeting's agenda \(§ 720.303\(2\)\(c\)2, \(2\)\(d\)\)/);
    else expect(problem).toBeNull();
  });

  it("requires documents on conflict and amendment items only", () => {
    const words = wordsFor("720");
    expect(documentRequired("manager_conflict", words)).toMatch(/§ 468.4335\(3\)/);
    expect(documentRequired("governing_document_amendment", words)).toMatch(/full text .*\(§ 720.306\(1\)\(e\)\)\.$/);
    for (const kind of ["business", "bid_request", "closed_session", "owner_questions"] as const) {
      expect(documentRequired(kind, words)).toBeNull();
    }
  });
});

describe("a posted document's deadline", () => {
  const startsAt = localInstant("2026-12-14", "18:30", EASTERN);
  const board = (publishAt: Date, options: { emergency?: boolean; special?: boolean } = {}) =>
    documentDeadline({
      meetingType: "board_meeting",
      meetingKind: options.emergency ? "emergency" : "regular",
      agenda: [{ assessment: options.special ? "special" : null, parcelUseRuleChange: false, petitionReceivedOn: null, proposedBudget: false }],
      startsAt,
      timeZone: EASTERN,
      settings: { governingChapter: "720", membersMeetingNoticeDays: 14, boardMeetingBylawsOwnRule: false },
      publishAt,
    });

  it("carries the Notice's deadline on a Board Meeting: 48 hours, or 14 days when flagged", () => {
    expect(board(new Date("2026-12-12T23:30:00Z"))).toEqual({
      websiteDeadline: new Date("2026-12-12T23:30:00Z"),
      late: false,
    });
    expect(board(new Date("2026-12-12T23:31:00Z")).late).toBe(true);
    expect(board(new Date("2026-12-01T15:00:00Z"), { special: true })).toEqual({
      websiteDeadline: new Date("2026-11-30T23:30:00Z"),
      late: true,
    });
  });

  it("has none in an emergency", () => {
    expect(board(new Date("2026-12-14T18:00:00Z"), { emergency: true })).toEqual({ websiteDeadline: null, late: false });
  });

  it("is 7 days before a Members' Meeting, by clock time", () => {
    const members = (publishAt: Date) => documentDeadline({ meetingType: "members_meeting", startsAt, timeZone: EASTERN, publishAt });
    // Monday 7 December at 6:30 pm EST.
    expect(members(new Date("2026-12-07T23:30:00Z"))).toEqual({ websiteDeadline: new Date("2026-12-07T23:30:00Z"), late: false });
    expect(members(new Date("2026-12-08T12:00:00Z")).late).toBe(true);
  });

  it("takes the earlier reading across a clock change", () => {
    // 7 days before 6:30 pm EST on Monday 2 November is 6:30 pm EDT on Monday 26 October.
    const deadline = documentDeadline({
      meetingType: "members_meeting",
      startsAt: localInstant("2026-11-02", "18:30", EASTERN),
      timeZone: EASTERN,
      publishAt: new Date("2026-10-01T00:00:00Z"),
    });
    expect(deadline.websiteDeadline).toEqual(new Date("2026-10-26T22:30:00Z"));
  });
});
