import { describe, expect, it } from "vitest";

import { refusalExplanation } from "@/lib/access-requests";
import { agendaStatements, type AgendaItemMarks } from "@/lib/agenda";
import { boardMeetingName, meetingName, meetingTypeName } from "@/lib/meetings";
import { countParcels, wordsFor } from "@/lib/words";
import { recordFieldLabel } from "@/app/workspace/associations/[associationId]/record-fields";
import { documentRequired, flagsProblem, kindProblem, placementProblem, placementRule } from "@/server/notices/document-placement";
import { bulkInviteTemplate } from "@/server/owner-area/bulk-invite-csv";
import { accessRequestStatement } from "@/server/owner-area/access-requests";
import { ownershipStatement } from "@/server/owner-area/statement";
import { parseRoster, rosterCsv, rosterTemplate, type RosterContents } from "@/server/roster/roster-csv";

/**
 * A condominium's copy says Unit, Unit Owner and Unit Owners' Meeting where a
 * Chapter 720 Association's says Parcel, Parcel Owner and Members' Meeting
 * (D-257). The words are chosen in one place, wordsFor; these tests hold each
 * chapter to its own words on the surfaces that use them.
 */

const HOA = wordsFor("720");
const CONDO = wordsFor("718");

describe("wordsFor", () => {
  it("gives a Chapter 720 Association the Parcel words", () => {
    expect(HOA).toEqual({
      chapter: "720",
      parcel: "Parcel",
      parcels: "Parcels",
      parcelOwner: "Parcel Owner",
      parcelOwners: "Parcel Owners",
      membersMeeting: "Members' Meeting",
      membersMeetings: "Members' Meetings",
    });
  });

  it("gives a condominium the Unit words", () => {
    expect(CONDO).toEqual({
      chapter: "718",
      parcel: "Unit",
      parcels: "Units",
      parcelOwner: "Unit Owner",
      parcelOwners: "Unit Owners",
      membersMeeting: "Unit Owners' Meeting",
      membersMeetings: "Unit Owners' Meetings",
    });
  });

  it("counts in the chapter's word", () => {
    expect(countParcels(HOA, 1)).toBe("1 Parcel");
    expect(countParcels(HOA, 118)).toBe("118 Parcels");
    expect(countParcels(CONDO, 1)).toBe("1 Unit");
    expect(countParcels(CONDO, 40)).toBe("40 Units");
  });
});

describe("meeting names", () => {
  const annual = { meetingType: "members_meeting", meetingKind: "annual" } as const;
  const emergency = { meetingType: "board_meeting", meetingKind: "emergency" } as const;

  it("names the owners' meeting in each chapter's words", () => {
    expect(meetingTypeName("members_meeting", HOA)).toBe("Members' Meeting");
    expect(meetingTypeName("members_meeting", CONDO)).toBe("Unit Owners' Meeting");
    expect(meetingName(annual, HOA)).toBe("Annual Members' Meeting");
    expect(meetingName(annual, CONDO)).toBe("Annual Unit Owners' Meeting");
  });

  it("keeps Board Meeting the same in both", () => {
    for (const words of [HOA, CONDO]) {
      expect(meetingTypeName("board_meeting", words)).toBe("Board Meeting");
      expect(meetingName(emergency, words)).toBe("Board Meeting (Emergency meeting)");
    }
    expect(boardMeetingName("regular")).toBe("Board Meeting");
  });
});

describe("agenda statements", () => {
  const item: AgendaItemMarks = {
    kind: "business",
    closedSessionSubject: null,
    assessment: null,
    assessmentNature: null,
    parcelUseRuleChange: true,
    ownerPetition: false,
    proposedBudget: false,
    conflictDisclosure: null,
  };

  it("says parcel use for a Chapter 720 Association and unit use for a condominium", () => {
    expect(agendaStatements(item, HOA)).toEqual([
      { label: "Parcel-use rules", text: "An amendment to rules regarding parcel use will be considered." },
    ]);
    expect(agendaStatements(item, CONDO)).toEqual([
      { label: "Unit-use rules", text: "An amendment to rules regarding unit use will be considered." },
    ]);
  });
});

describe("agenda refusals", () => {
  it("names the chapter's owners' meeting", () => {
    const rule = placementRule("members_meeting", "business");
    expect(placementProblem(rule, { inBoardPacket: true }, HOA)).toBe("A Members' Meeting has no Board Packet.");
    expect(placementProblem(rule, { inBoardPacket: true }, CONDO)).toBe("A Unit Owners' Meeting has no Board Packet.");
    expect(kindProblem("board_meeting", "governing_document_amendment", CONDO)).toMatch(/^A governing-document amendment item goes on a Unit Owners' Meeting's agenda/);
  });

  it("cites Chapter 718, never Chapter 720, for a condominium (D-264)", () => {
    expect(kindProblem("board_meeting", "governing_document_amendment", CONDO)).not.toMatch(/720/);
    expect(kindProblem("members_meeting", "closed_session", CONDO)).toBe("Only a Board Meeting can hold a closed session.");
    expect(kindProblem("members_meeting", "closed_session", HOA)).toMatch(/§ 720.303\(2\)\(b\)/);
    const flags = { assessment: "special" as const, parcelUseRuleChange: false, petitionReceivedOn: null, proposedBudget: false };
    expect(flagsProblem("members_meeting", flags, CONDO)).toMatch(/\(§ 718.112\(2\)\(c\)1\.\)\.$/);
    expect(documentRequired("governing_document_amendment", CONDO)).not.toMatch(/720/);
  });

  it("offers Owner questions on a condominium's Board Meeting only (D-274)", () => {
    expect(kindProblem("board_meeting", "owner_questions", CONDO)).toBeNull();
    expect(kindProblem("members_meeting", "owner_questions", CONDO)).toMatch(/goes on a Board Meeting's agenda/);
    expect(kindProblem("board_meeting", "owner_questions", HOA)).toMatch(/for a condominium's Board Meeting/);
  });

  it("takes the Proposed annual budget flag at either condominium meeting, and never in Chapter 720 (D-273)", () => {
    const budget = { assessment: null, parcelUseRuleChange: false, petitionReceivedOn: null, proposedBudget: true };
    expect(flagsProblem("board_meeting", budget, CONDO)).toBeNull();
    expect(flagsProblem("members_meeting", budget, CONDO)).toBeNull();
    expect(flagsProblem("board_meeting", budget, HOA)).toMatch(/for a condominium's meetings/);
  });

  it("names the chapter's use-rule flag", () => {
    const flags = { assessment: null, parcelUseRuleChange: true, petitionReceivedOn: null, proposedBudget: false };
    expect(flagsProblem("members_meeting", flags, HOA)).toMatch(/Parcel-use rule change/);
    expect(flagsProblem("members_meeting", flags, CONDO)).toMatch(/Unit-use rule change/);
  });
});

describe("Owner Area access", () => {
  it("states ownership of a Parcel or a Unit", () => {
    expect(accessRequestStatement("Test Lakes", HOA)).toBe(
      "I own the Parcel at this property address and request access to the Test Lakes Owner Area.",
    );
    expect(accessRequestStatement("Bay Towers", CONDO)).toBe(
      "I own the Unit at this property address and request access to the Bay Towers Owner Area.",
    );
    expect(ownershipStatement({ associationName: "Bay Towers", onBehalfOf: null, parcelIds: ["4B", "5C"], words: CONDO })).toBe(
      "I own Units 4B and 5C and request access to the Bay Towers Owner Area.",
    );
    expect(ownershipStatement({ associationName: "Heron Reach", onBehalfOf: null, parcelIds: ["A"], words: HOA })).toBe(
      "I own Parcel A and request access to the Heron Reach Owner Area.",
    );
  });

  it("explains a refusal in the chapter's words", () => {
    expect(refusalExplanation("tenant_or_resident", HOA)).toBe(
      "The Owner Area is for Parcel Owners. Tenants and other residents who don't own a Parcel can't have access.",
    );
    expect(refusalExplanation("tenant_or_resident", CONDO)).toBe(
      "The Owner Area is for Unit Owners. Tenants and other residents who don't own a Unit can't have access.",
    );
  });
});

describe("Roster and bulk-invite CSVs", () => {
  const TODAY = "2026-11-16";
  const body = "\r\nA1,1 Egret Run,Maria Mendez,1 Egret Run";

  it("names the ID column for the chapter", () => {
    expect(rosterTemplate(HOA)).toMatch(/^Parcel ID,Property address,/);
    expect(rosterTemplate(CONDO)).toMatch(/^Unit ID,Property address,/);
    expect(bulkInviteTemplate(HOA)).toBe("Parcel ID,Owner name,E-mail\r\n");
    expect(bulkInviteTemplate(CONDO)).toBe("Unit ID,Owner name,E-mail\r\n");
  });

  it("reads either ID header in either chapter", () => {
    for (const words of [HOA, CONDO]) {
      for (const header of ["Parcel ID", "Unit ID"]) {
        const parsed = parseRoster(`${header},Property address,Owner name,Mailing address${body}`, { today: TODAY, words });
        expect(parsed.problems, `${header} in ${words.parcel}`).toEqual([]);
        expect(parsed.roster?.parcels.map((parcel) => parcel.parcelId)).toEqual(["A1"]);
      }
    }
  });

  it("exports with the chapter's header", () => {
    const roster: RosterContents = {
      parcels: [{ parcelId: "A1", propertyAddress: "1 Egret Run", owners: ["Maria Mendez"] }],
      owners: [{ name: "Maria Mendez", mailingAddress: "1 Egret Run", noticeEmail: null, telephone: null, representatives: [] }],
    };
    expect(rosterCsv(roster, { includeContacts: false, words: HOA })).toMatch(/^Parcel ID,/);
    expect(rosterCsv(roster, { includeContacts: false, words: CONDO })).toMatch(/^Unit ID,/);
  });
});

describe("the Association record and its records", () => {
  it("labels the chapter-worded fields", () => {
    expect(recordFieldLabel("declaredParcelCount", HOA)).toBe("Declared parcel count");
    expect(recordFieldLabel("declaredParcelCount", CONDO)).toBe("Declared unit count");
    expect(recordFieldLabel("membersMeetingNoticeDays", HOA)).toBe("Members' Meeting notice period");
    expect(recordFieldLabel("membersMeetingNoticeDays", CONDO)).toBe("Unit Owners' Meeting notice period");
  });
});
