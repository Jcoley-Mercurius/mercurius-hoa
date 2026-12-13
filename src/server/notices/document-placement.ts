import type { AgendaItemKind, MeetingType } from "@/server/db/schema.generated";
import type { AgendaFlags } from "./deadline";
import type { Words } from "@/lib/words";

/**
 * The Agenda Item rules that depend on the meeting (pure, no I/O): which kinds
 * of item a meeting may carry (D-076), which must have documents, and where an
 * item's documents go (D-080).
 *
 * Each document has two settings: posted to the Owner Area, and included in the
 * Board Packet. Whether each can be chosen, and its default, follow D-080:
 *
 * - A Members' Meeting has no Board Packet (D-054), and its documents are posted
 *   by default.
 * - A Board Meeting's documents go in the Board Packet only, unless the Manager
 *   posts them. Each goes to one place at least.
 * - Manager conflict documents (L-18) and full-text amendments are always posted.
 * - Closed-session documents are never posted, only put in the Board Packet (L-24).
 */

/** How a setting is decided for one kind of item at one kind of meeting. */
export type SettingRule = "always" | "never" | { chosen: true; byDefault: boolean };

export interface PlacementRule {
  posted: SettingRule;
  inBoardPacket: SettingRule;
}

export function placementRule(meetingType: MeetingType, kind: AgendaItemKind): PlacementRule {
  const inBoardPacket: SettingRule = meetingType === "members_meeting" ? "never" : chosen(true);
  switch (kind) {
    case "closed_session":
      return { posted: "never", inBoardPacket: "always" };
    case "manager_conflict":
    case "governing_document_amendment":
      return { posted: "always", inBoardPacket };
    case "business":
    case "bid_request":
    case "owner_questions":
      return { posted: chosen(meetingType === "members_meeting"), inBoardPacket };
  }
}

function chosen(byDefault: boolean): SettingRule {
  return { chosen: true, byDefault };
}

/** The Manager's choices for a document; one left out takes its default. */
export interface PlacementChoice {
  posted?: boolean;
  inBoardPacket?: boolean;
}

export interface Placement {
  posted: boolean;
  inBoardPacket: boolean;
}

/**
 * Where a document goes: each fixed setting as the rule says, each chosen one as
 * the Manager chose it or by default.
 */
export function placement(rule: PlacementRule, choice: PlacementChoice): Placement {
  return {
    posted: decide(rule.posted, choice.posted),
    inBoardPacket: decide(rule.inBoardPacket, choice.inBoardPacket),
  };
}

function decide(rule: SettingRule, choice: boolean | undefined): boolean {
  if (rule === "always") return true;
  if (rule === "never") return false;
  return choice ?? rule.byDefault;
}

/**
 * Why a placement can't stand, or null. A Board Meeting's document goes in the
 * Board Packet, the Owner Area or both; a fixed setting can't be changed.
 */
export function placementProblem(rule: PlacementRule, choice: PlacementChoice, words: Words): string | null {
  if (choice.posted !== undefined && !isChosen(rule.posted) && choice.posted !== (rule.posted === "always")) {
    return rule.posted === "always"
      ? "This item's documents are always posted to the Owner Area."
      : "A closed-session document is never posted to the Owner Area. It goes in the Board Packet only.";
  }
  if (
    choice.inBoardPacket !== undefined &&
    !isChosen(rule.inBoardPacket) &&
    choice.inBoardPacket !== (rule.inBoardPacket === "always")
  ) {
    return rule.inBoardPacket === "always"
      ? "A closed-session document always goes in the Board Packet."
      : `A ${words.membersMeeting} has no Board Packet.`;
  }
  const { posted, inBoardPacket } = placement(rule, choice);
  if (rule.inBoardPacket !== "never" && !posted && !inBoardPacket) {
    return "A document goes in the Board Packet, is posted to the Owner Area, or both.";
  }
  return null;
}

export function isChosen(rule: SettingRule): rule is { chosen: true; byDefault: boolean } {
  return typeof rule === "object";
}

// ---------------------------------------------------------------------------
// Item kinds by meeting (D-076)
// ---------------------------------------------------------------------------

/**
 * Why a kind of item can't go on this meeting's agenda, or null. Closed sessions
 * are for a Board Meeting; a governing-document amendment item is for a
 * Members' Meeting (§ 720.306(1)(e)) or a Unit Owners' Meeting. An Owner
 * questions item is a condominium Board Meeting's (§ 718.112(2)(c), D-274).
 */
export function kindProblem(meetingType: MeetingType, kind: AgendaItemKind, words: Words): string | null {
  const condominium = words.chapter === "718";
  if (kind === "governing_document_amendment" && meetingType !== "members_meeting") {
    return `A governing-document amendment item goes on a ${words.membersMeeting}'s agenda${condominium ? "." : " (§ 720.306(1)(e))."}`;
  }
  if (kind === "closed_session" && meetingType !== "board_meeting") {
    return `Only a Board Meeting can hold a closed session${condominium ? "." : " (§ 720.303(2)(b))."}`;
  }
  if (kind === "owner_questions") {
    if (!condominium) return "An Owner questions item is for a condominium's Board Meeting (§ 718.112(2)(c)).";
    if (meetingType !== "board_meeting") {
      return "An Owner questions item goes on a Board Meeting's agenda: it is the opportunity for Unit Owners to ask questions of the Board (§ 718.112(2)(c)).";
    }
  }
  return null;
}

/**
 * Why an item's flags can't go on this meeting's agenda, or null. The
 * Assessment, Parcel-use rule change and Owner petition flags are the Board
 * Meeting rules of § 720.303(2)(c)2 and (2)(d) (D-076); a Members' Meeting's
 * deadline never depends on them. In a condominium they are the Board Meeting
 * rules of § 718.112(2)(c)1., and the Proposed annual budget flag, a
 * condominium's only, may go on either meeting (§ 718.112(2)(e)1., D-273).
 */
export function flagsProblem(meetingType: MeetingType, flags: AgendaFlags, words: Words): string | null {
  const condominium = words.chapter === "718";
  if (flags.proposedBudget && !condominium) {
    return "The Proposed annual budget flag is for a condominium's meetings (§ 718.112(2)(e)1.).";
  }
  if (meetingType === "board_meeting") return null;
  if (flags.assessment !== null || flags.parcelUseRuleChange || flags.petitionReceivedOn !== null) {
    return `The Assessment, ${words.parcel}-use rule change and Owner petition flags are for a Board Meeting's agenda (${
      condominium ? "§ 718.112(2)(c)1." : "§ 720.303(2)(c)2, (2)(d)"
    }).`;
  }
  return null;
}

/** The kinds of item that are saved only with a document attached, and keep one. */
export function documentRequired(kind: AgendaItemKind, words: Words): string | null {
  switch (kind) {
    case "manager_conflict":
      return "Attach a copy of every contract and transactional document for the proposed activity (§ 468.4335(3)).";
    case "governing_document_amendment":
      return words.chapter === "718"
        ? "Attach the full text of the proposed amendment."
        : "Attach the full text of the proposed amendment, with additions underlined and deletions struck through, or a “Substantial rewording” notation (§ 720.306(1)(e)).";
    default:
      return null;
  }
}
