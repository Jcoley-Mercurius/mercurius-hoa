import type { AgendaItemKind, ClosedSessionSubject } from "@/server/db/schema.generated";
import type { Words } from "./words";

/**
 * What an Agenda Item's kind and flags print on its Notice (D-076), on the
 * Notices Page and in the Workspace alike. A closed session names its subject and
 * nothing privileged (L-24); a petition item's received date and a conflict
 * item's two-thirds rule are for the Workspace only.
 */

export interface AgendaItemMarks {
  kind: AgendaItemKind;
  closedSessionSubject: ClosedSessionSubject | null;
  assessment: "regular" | "special" | null;
  assessmentNature: string | null;
  parcelUseRuleChange: boolean;
  ownerPetition: boolean;
  /** A condominium's proposed annual budget (§ 718.112(2)(e)1.). */
  proposedBudget: boolean;
  conflictDisclosure: string | null;
}

export interface AgendaStatement {
  label: string;
  text: string;
}

export const CLOSED_SESSION_SUBJECTS = {
  attorney_litigation: "A meeting with the Association's attorney about proposed or pending litigation.",
  personnel: "Personnel matters.",
} as const satisfies Record<ClosedSessionSubject, string>;

/** The speaking right on a petitioned item (§ 720.303(2)(d)). */
export const PETITION_SPEAKING_RIGHT =
  "Placed on the agenda by petition of the members. Each member may speak on this item for at least 3 minutes " +
  "after signing the sign-up sheet or making a written request to speak before the meeting.";

/** A condominium's petitioned item (§ 718.112(2)(c)1.). */
export const CONDOMINIUM_PETITION =
  "Placed on the agenda by petition of at least 20 percent of the voting interests.";

/** An Owner questions item's default title, which the Manager may edit (D-274). */
export const OWNER_QUESTIONS_TITLE = "Unit Owners' questions to the Board";

/** A Bid Request item's default title, which the Manager may edit (D-076). */
export function bidRequestItemTitle(bidRequestTitle: string): string {
  return `Consider Bids for ${bidRequestTitle} and make a Selection`;
}

/** The statements an item carries, in the order the Notice prints them. */
export function agendaStatements(item: AgendaItemMarks, words: Words): AgendaStatement[] {
  const statements: AgendaStatement[] = [];
  if (item.kind === "closed_session" && item.closedSessionSubject) {
    statements.push({ label: "Closed session", text: CLOSED_SESSION_SUBJECTS[item.closedSessionSubject] });
  }
  if (item.kind === "manager_conflict" && item.conflictDisclosure) {
    statements.push({ label: "Possible conflict of interest", text: item.conflictDisclosure });
  }
  // "A statement that assessments will be considered and the nature of any such assessments" ((2)(c)2), or in a
  // condominium "that assessments will be considered" with "the estimated cost and description of the purposes"
  // (§ 718.112(2)(c)3.).
  if (item.assessment && item.assessmentNature) {
    const what = item.assessment === "special" ? "A special assessment will be considered." : "Assessments will be considered.";
    const nature =
      words.chapter === "718"
        ? "Estimated cost and purposes:"
        : item.assessment === "special"
          ? "Nature of the assessment:"
          : "Nature of the assessments:";
    statements.push({ label: "Assessment", text: `${what} ${nature} ${item.assessmentNature}` });
  }
  if (item.proposedBudget) {
    statements.push({ label: "Proposed annual budget", text: "The proposed annual budget will be considered." });
  }
  if (item.parcelUseRuleChange) {
    statements.push({
      label: `${words.parcel}-use rules`,
      text: `An amendment to rules regarding ${words.parcel.toLowerCase()} use will be considered.`,
    });
  }
  if (item.ownerPetition) {
    statements.push({
      label: "Owner petition",
      text: words.chapter === "718" ? CONDOMINIUM_PETITION : PETITION_SPEAKING_RIGHT,
    });
  }
  return statements;
}
