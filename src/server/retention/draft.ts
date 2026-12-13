import { formatCalendarDate } from "@/lib/format";
import { BID_RETENTION_YEARS, MINIMUM_RETENTION_YEARS, retentionYears } from "./disposal-dates";

/**
 * The app's draft of the records retention rules (D-090; § 720.303(4)(c)),
 * pure. It is built from the official records § 720.303(4)(a) lists, as
 * recorded in docs/legal/florida-720-sources.md, and is a starting point for
 * the Board and its counsel: a working reading, not legal advice. The Manager
 * edits it as plain text, paragraphs separated by a blank line, and the Board
 * adopts it.
 *
 * Only a Chapter 720 Association has a retention rules section: Chapter 718
 * asks a condominium to post no retention rules (§ 718.111(12)(g)2.), so this
 * draft speaks Chapter 720's words.
 */

export const RETENTION_RULES_TITLE = "Records retention rules";

export interface DraftFacts {
  /** The Association's legal name. */
  associationName: string;
  /** "Governing documents require longer retention: __ years", from the Association record (D-089). */
  longerRetentionYears: number | null;
}

/** The app's starting draft, as editable text. */
export function retentionRulesDraft({ associationName, longerRetentionYears }: DraftFacts): string {
  const years = retentionYears(longerRetentionYears);
  const period =
    years > MINIMUM_RETENTION_YEARS
      ? `${years} years, the period the Association's governing documents require,`
      : `${years} years`;
  return [
    `These rules are adopted by the Board of Directors of ${associationName} under section 720.303(4)(c), Florida Statutes. They set how long the Association keeps its official records, which section 720.303(4)(a) lists.`,
    `1. Keeping period. Unless a rule below says otherwise, the Association keeps each official record for at least ${period} after it stops being current. A record stops being current when it is replaced, when it expires or ends, or, for a record of one fiscal year, when that year ends, whichever is latest.`,
    "2. Records covered. This includes plans, specifications, permits and warranties for improvements to the common areas; the articles of incorporation, bylaws and declaration of covenants, with each amendment; the rules; minutes of all Board and members' meetings; the roster of members; insurance policies; contracts to which the Association is a party, including any management agreement or lease; financial and accounting records; the disclosure summary under section 720.401; and all other written records of the Association related to its operation.",
    `3. Bids. Bids received by the Association for work to be performed are kept for at least ${BID_RETENTION_YEARS} year from the close of bidding.`,
    "4. Voting records. Ballots, sign-in sheets, voting proxies and other papers relating to voting by members are kept for at least 1 year.",
    "5. Electronic notice. A member's e-mail address for notices is removed when the member revokes consent to receive notices by e-mail.",
    "6. Disposal. No official record is disposed of before its keeping period ends. After that, a record is disposed of only as the Board directs.",
    "7. Availability. These rules are made available to parcel owners on the Association's website.",
  ].join("\n\n");
}

/** The rules' paragraphs: split at blank lines, with each paragraph's own line breaks and spacing run together. */
export function rulesParagraphs(text: string): string[] {
  return text
    .split(/\r?\n\s*\r?\n/)
    .map((paragraph) => paragraph.replace(/\s+/g, " ").trim())
    .filter((paragraph) => paragraph !== "");
}

/** The adopted rules' last line, naming when the Board adopted them. */
export function adoptionLine(associationName: string, adoptedOn: string): string {
  return `Adopted by the Board of Directors of ${associationName} on ${formatCalendarDate(adoptedOn)}.`;
}
