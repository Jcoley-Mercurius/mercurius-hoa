import { describe, expect, it } from "vitest";

import { wordsFor } from "@/lib/words";
import { agendaStatements, PETITION_SPEAKING_RIGHT, type AgendaItemMarks } from "@/lib/agenda";

/**
 * What an Agenda Item's kind and flags print on its Notice (D-076): the
 * assessment statement ((2)(c)2), the parcel-use rule change, the petition
 * speaking right ((2)(d)), the § 468.4335(3) disclosure and a closed session's
 * subject (L-24).
 */

const PLAIN: AgendaItemMarks = {
  kind: "business",
  closedSessionSubject: null,
  assessment: null,
  assessmentNature: null,
  parcelUseRuleChange: false,
  ownerPetition: false,
  proposedBudget: false,
  conflictDisclosure: null,
};

describe("the statements an Agenda Item prints", () => {
  it.each([
    ["a plain item", PLAIN, []],
    [
      "a regular assessment",
      { ...PLAIN, assessment: "regular", assessmentNature: "$640 per parcel each quarter." },
      [{ label: "Assessment", text: "Assessments will be considered. Nature of the assessments: $640 per parcel each quarter." }],
    ],
    [
      "a special assessment",
      { ...PLAIN, assessment: "special", assessmentNature: "$1,250 per parcel for the seawall." },
      [
        {
          label: "Assessment",
          text: "A special assessment will be considered. Nature of the assessment: $1,250 per parcel for the seawall.",
        },
      ],
    ],
    [
      "a parcel-use rule change",
      { ...PLAIN, parcelUseRuleChange: true },
      [{ label: "Parcel-use rules", text: "An amendment to rules regarding parcel use will be considered." }],
    ],
    ["an owner petition", { ...PLAIN, ownerPetition: true }, [{ label: "Owner petition", text: PETITION_SPEAKING_RIGHT }]],
    [
      "a closed session with the attorney",
      { ...PLAIN, kind: "closed_session", closedSessionSubject: "attorney_litigation" },
      [{ label: "Closed session", text: "A meeting with the Association's attorney about proposed or pending litigation." }],
    ],
    [
      "a closed session on personnel",
      { ...PLAIN, kind: "closed_session", closedSessionSubject: "personnel" },
      [{ label: "Closed session", text: "Personnel matters." }],
    ],
    [
      "a Manager conflict item",
      { ...PLAIN, kind: "manager_conflict", conflictDisclosure: "The Manager owns the vendor." },
      [{ label: "Possible conflict of interest", text: "The Manager owns the vendor." }],
    ],
    [
      "a petitioned special assessment that changes parcel-use rules, in the Notice's order",
      { ...PLAIN, assessment: "special", assessmentNature: "$300.", parcelUseRuleChange: true, ownerPetition: true },
      [
        { label: "Assessment", text: "A special assessment will be considered. Nature of the assessment: $300." },
        { label: "Parcel-use rules", text: "An amendment to rules regarding parcel use will be considered." },
        { label: "Owner petition", text: PETITION_SPEAKING_RIGHT },
      ],
    ],
  ] satisfies [string, AgendaItemMarks, unknown[]][])("%s", (_label, item, expected) => {
    expect(agendaStatements(item, wordsFor("720"))).toEqual(expected);
  });

  it("states the 3-minute speaking right", () => {
    expect(PETITION_SPEAKING_RIGHT).toContain("at least 3 minutes");
  });
});

describe("a condominium's statements (§ 718.112(2)(c)1., 3., (2)(e)1.)", () => {
  const CONDO = wordsFor("718");

  it("states an assessment's estimated cost and purposes", () => {
    const item = { ...PLAIN, assessment: "special" as const, assessmentNature: "$1,250 per unit to repair the garage" };
    expect(agendaStatements(item, CONDO)).toEqual([
      {
        label: "Assessment",
        text: "A special assessment will be considered. Estimated cost and purposes: $1,250 per unit to repair the garage",
      },
    ]);
  });

  it("states a proposed annual budget, and a petitioned item without Chapter 720's speaking right", () => {
    expect(agendaStatements({ ...PLAIN, proposedBudget: true, ownerPetition: true }, CONDO)).toEqual([
      { label: "Proposed annual budget", text: "The proposed annual budget will be considered." },
      { label: "Owner petition", text: "Placed on the agenda by petition of at least 20 percent of the voting interests." },
    ]);
  });
});
