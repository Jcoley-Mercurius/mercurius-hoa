import type { UploadSection } from "@/lib/association-documents";
import type { GoverningChapter } from "@/server/associations/governing-chapter";

/**
 * Contracts (D-047, D-049, D-086, D-096): the j and k flags and the sections
 * they list a Contract in, and the warning a renewal records (D-049, D-284).
 * Pure, and shared by the Workspace, the Owner Area and the commands.
 */

/** A Contract's j and k flags (D-096). */
export interface ContractFlags {
  directorOfficerInterest: boolean;
  conflictOfInterest: boolean;
}

export const CONTRACT_FLAGS = [
  {
    flag: "directorOfficerInterest",
    section: "director_officer_contracts",
    label: "Director or officer interest (j)",
    hint: "A director or officer has a financial interest in the other party (§ 720.303(4)(b)1.j).",
  },
  {
    flag: "conflictOfInterest",
    section: "conflict_documents",
    label: "Conflict of interest (k)",
    hint: "The Contract is a document about a conflict of interest (§ 720.303(4)(b)1.k).",
  },
] as const satisfies readonly {
  flag: keyof ContractFlags;
  section: UploadSection;
  label: string;
  hint: string;
}[];

/**
 * The flags as the chapter names them: Chapter 720's j and k, or a
 * condominium's k and l (§ 718.111(12)(g)2.k–l; D-266). They list a Contract in
 * the same two sections.
 */
export function contractFlagsFor(chapter: GoverningChapter): readonly { flag: keyof ContractFlags; section: UploadSection; label: string; hint: string }[] {
  if (chapter !== "718") return CONTRACT_FLAGS;
  return [
    {
      flag: "directorOfficerInterest",
      section: "director_officer_contracts",
      label: "Director or officer interest (k)",
      hint: "The other party is a director or officer, or an entity in which a director is a director or officer and has a financial interest (§ 718.111(12)(g)2.k).",
    },
    {
      flag: "conflictOfInterest",
      section: "conflict_documents",
      label: "Conflict of interest (l)",
      hint: "The Contract is a conflict-of-interest contract or document (§ 718.111(12)(g)2.l).",
    },
  ];
}

/** The j and k sections a Contract is listed in as well as the executory-contracts list. */
export function flaggedSections(flags: ContractFlags): UploadSection[] {
  return CONTRACT_FLAGS.filter(({ flag }) => flags[flag]).map(({ section }) => section);
}

/** Whether a Contract is flagged for a section: j or k. */
export function isFlaggedFor(flags: ContractFlags, section: UploadSection): boolean {
  return CONTRACT_FLAGS.some((entry) => entry.section === section && flags[entry.flag]);
}

/**
 * Recorded with a renewal that has no 30-day cancellation right (D-049). It
 * never stops the renewal: whether competitive Bids are needed stays the
 * Manager's and the Board's call (§ 720.3055(2)(a)2).
 */
export const RENEWAL_WITHOUT_CANCELLATION_WARNING =
  "This renewal doesn't let the Board cancel on 30 days' notice, so competitive Bids may be needed before " +
  "renewing (§ 720.3055(2)(a)2). The renewal is recorded with this warning.";

/**
 * Recorded with every condominium renewal (D-284): § 718.3026 has no renewal
 * exemption, so the 30-day cancellation right doesn't spare one (L-50). It
 * never stops the renewal either.
 */
export const CONDOMINIUM_RENEWAL_WARNING =
  "Chapter 718 has no exemption for renewals, so competitive Bids may be needed before renewing (§ 718.3026). " +
  "The renewal is recorded with this warning.";

/** The warning a renewal records, or null when it records none. */
export function renewalWarning(chapter: GoverningChapter, thirtyDayCancellation: boolean): string | null {
  if (chapter === "718") return CONDOMINIUM_RENEWAL_WARNING;
  return thirtyDayCancellation ? null : RENEWAL_WITHOUT_CANCELLATION_WARNING;
}
