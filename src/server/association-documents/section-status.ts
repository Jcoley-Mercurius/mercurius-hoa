import { noneAnswerLabel, sectionInfo, sectionsFor, type NoneAnswer, type UploadSection } from "@/lib/association-documents";
import { addCalendarYears, earlierDate } from "@/lib/calendar-date";
import { formatCalendarDate } from "@/lib/format";
import {
  financialReportDueOn,
  fiscalYearOfDate,
  fiscalYearStartsOn,
  type MonthDay,
} from "@/server/associations/fiscal-year";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { certificationOf, describeMissing, type CertificationDocument, type EntryCertificate } from "./director-certification";

export { certificateDueOn, renewalDueOn } from "./director-certification";

/**
 * The section status module (pure, no I/O): where each statutory section of
 * Association documents stands, for the Workspace's one checklist (D-094). It
 * never blocks anything.
 *
 * - Posted: at least one document counting for the section is in the Owner
 *   Area. For the articles, bylaws and declaration (a–c) that is a base
 *   document: amendments alone don't count. For budgets it is an adopted
 *   budget: a proposed one doesn't count. For j and k, a Contract flagged for
 *   the section whose document is Published counts too (D-096).
 * - None as of <date>: nothing is posted, and the Manager confirmed there is
 *   nothing to post since anything was last posted there: "None as of" for the
 *   rules, j and k under Chapter 720 (D-094); "None exists" or "Not
 *   applicable", with a reason, for a condominium's k, l, o, p and q (D-266).
 * - Missing: nothing is posted and nothing is confirmed; or, for j and k, a
 *   flagged Contract on the executory-contracts list has no Published document,
 *   naming it.
 * - Out of date: a date-driven rule says what is posted no longer covers the
 *   section, naming why:
 *   - Insurance: a posted policy is past its expiry date.
 *   - Budgets: from the first day of a fiscal year until that year's adopted
 *     budget is posted.
 *   - Financial reports: from the day after a fiscal year's report is due (90
 *     days after the year ends, or the bylaws' date) until it is posted.
 *   - Director certifications: a serving director with no posted education
 *     certificate is past the 90-day date, or a director's latest posted
 *     certificate is more than 4 years old (§ 720.3033(1)(a)). A condominium
 *     director needs a posted written certification too, and their education
 *     certificate is valid for 7 years (§ 718.112(2)(d)5.b.; D-282).
 *   - j and k: a flagged Contract's document isn't Published while something
 *     else is (D-096); or "None as of" was confirmed more than 12 months ago
 *     and hasn't been confirmed again (D-094). A condominium's answers are
 *     confirmed again every 12 months in the same way.
 *
 * Each chapter's checklist is its own catalog's required sections. Contracts
 * and bids is generated, so it is never missing; Other documents are voluntary.
 * Neither is on the checklist, nor are a condominium's recordings, other bid
 * summaries and affidavits, which exist only when there is something to post.
 */

export type SectionStatus =
  | { kind: "posted" }
  | { kind: "none_as_of"; date: string; answer: NoneAnswer; reason: string | null }
  | { kind: "missing"; reason?: string }
  | { kind: "out_of_date"; reason: string };

/** A section on the checklist: a statutory upload section. */
export type ChecklistSection = Exclude<UploadSection, "other_documents">;

/** The chapter's checklist: its catalog's required sections, in order. */
export function checklistSectionsFor(chapter: GoverningChapter): ChecklistSection[] {
  return sectionsFor(chapter)
    .filter((info) => info.required)
    .map((info) => info.section as ChecklistSection);
}

/** Chapter 720's checklist. */
export const CHECKLIST_SECTIONS = checklistSectionsFor("720");

/** Every section either chapter puts on its checklist. */
export const ALL_CHECKLIST_SECTIONS = [...new Set([...checklistSectionsFor("720"), ...checklistSectionsFor("718")])];

/** A posted insurance policy, for the expiry rule. */
export interface PostedPolicy {
  title: string;
  /** YYYY-MM-DD: the last day the policy covers. */
  expiresOn: string;
}

/** The Association's fiscal calendar, from its record (D-069). */
export interface FiscalCalendar {
  /** 1–12. */
  fiscalYearStartMonth: number;
  /** The bylaws' own financial-report date, if they set one. */
  financialReportBylawsDate: MonthDay | null;
}

/** A serving director, for the certificate rules. Directors no longer serving are left out. */
export interface ServingDirector {
  name: string;
  /** YYYY-MM-DD: the day they were elected or appointed. */
  tookOfficeOn: string;
  /** Their certificates in the Owner Area. */
  certificates: readonly EntryCertificate[];
}

/** A Contract flagged j or k that is on the executory-contracts list today (D-096). */
export interface FlaggedContract {
  party: string;
  subject: string;
  /** YYYY-MM-DD. */
  startsOn: string;
  /** Its current signed file's document is in the Owner Area. */
  published: boolean;
}

export interface SectionFacts {
  /**
   * How many of the section's documents counting for it are in the Owner Area
   * now: base documents only for a–c, adopted budgets only for f, every
   * document elsewhere.
   */
  postedCount: number;
  /**
   * The latest "None as of" confirmation still standing: made after anything was
   * last Published in the section. YYYY-MM-DD, or null.
   */
  noneAsOf: string | null;
  /** A condominium's answer for that confirmation, with its reason (D-266). Absent for Chapter 720's "None as of". */
  noneAnswer?: { answer: NoneAnswer; reason: string | null };
  /** Insurance only: each policy in the Owner Area, with its expiry date. */
  policies?: readonly PostedPolicy[];
  /** Budgets and financial reports only: the fiscal years of those in the Owner Area, and the calendar. */
  fiscalYears?: { posted: readonly number[]; calendar: FiscalCalendar };
  /** Director certifications only: each serving director. */
  directors?: readonly ServingDirector[];
  /** Director certifications only: the day staff last corrected the chapter to 718, if it is 718 now (D-282). */
  correctedTo718On?: string | null;
  /** j and k only: each Contract flagged for the section that is on the executory-contracts list today. */
  flaggedContracts?: readonly FlaggedContract[];
}

/**
 * The sections whose "None as of" is confirmed again every 12 months: j and k
 * under Chapter 720 (D-094), and all five of a condominium's (D-266).
 */
export function reconfirmsNone(section: ChecklistSection, chapter: GoverningChapter): boolean {
  if (chapter === "718") return sectionInfo(section, chapter).noneAllowed;
  return section === "director_officer_contracts" || section === "conflict_documents";
}

/** The last day a j or k "None as of" stands: 12 months after it was confirmed (D-094). */
export function noneStandsUntil(noneAsOf: string): string {
  return addCalendarYears(noneAsOf, 1);
}

/**
 * A policy is past its expiry once its expiry date has gone by on the
 * Association's calendar: on the expiry date itself it still covers.
 */
export function isExpired(expiresOn: string, today: string): boolean {
  return expiresOn < today;
}

/** The fiscal year whose adopted budget should be posted today: the one today falls in. */
export function budgetRequiredYear(today: string, calendar: FiscalCalendar): number {
  return fiscalYearOfDate(today, calendar.fiscalYearStartMonth);
}

/** The latest fiscal year whose financial report is past its due date today. */
export function financialReportRequiredYear(today: string, calendar: FiscalCalendar): number {
  let year = fiscalYearOfDate(today, calendar.fiscalYearStartMonth) - 1;
  while (financialReportDueOn(year, calendar.fiscalYearStartMonth, calendar.financialReportBylawsDate) >= today) year -= 1;
  return year;
}

/** Where a section stands today (YYYY-MM-DD, on the Association's calendar), under the chapter's catalog. */
export function sectionStatus(
  section: ChecklistSection,
  facts: SectionFacts,
  today: string,
  chapter: GoverningChapter,
): SectionStatus {
  const flagged = facts.flaggedContracts ?? [];
  const unpublished = flagged.filter((contract) => !contract.published);
  if (facts.postedCount + flagged.length - unpublished.length > 0) {
    const reasons = outOfDateReasons(section, facts, today, chapter);
    return reasons.length > 0 ? { kind: "out_of_date", reason: reasons.join("; ") } : { kind: "posted" };
  }
  if (unpublished.length > 0) return { kind: "missing", reason: unpublished.map(unpublishedReason).join("; ") };
  if (sectionInfo(section, chapter).noneAllowed && facts.noneAsOf !== null) {
    const { answer, reason } = facts.noneAnswer ?? { answer: "none_as_of" as const, reason: null };
    if (reconfirmsNone(section, chapter) && noneStandsUntil(facts.noneAsOf) < today) {
      return {
        kind: "out_of_date",
        reason: `“${noneAnswerLabel(answer)}${answer === "none_as_of" ? "" : ", as of"} ${formatCalendarDate(facts.noneAsOf)}” is more than 12 months old: confirm it again`,
      };
    }
    return { kind: "none_as_of", date: facts.noneAsOf, answer, reason };
  }
  return { kind: "missing" };
}

function unpublishedReason(contract: FlaggedContract): string {
  return `${contract.party}'s contract (${contract.subject}) is flagged here, and its document isn't published`;
}

/** Why what is posted no longer covers the section, earliest first; empty when it does. */
function outOfDateReasons(section: ChecklistSection, facts: SectionFacts, today: string, chapter: GoverningChapter): string[] {
  const dated: { on: string; text: string }[] = [];
  const reason = (on: string, text: string) => dated.push({ on, text });

  for (const policy of facts.policies ?? []) {
    if (isExpired(policy.expiresOn, today)) reason(policy.expiresOn, `${policy.title} expired ${formatCalendarDate(policy.expiresOn)}`);
  }

  if (facts.fiscalYears) {
    const { posted, calendar } = facts.fiscalYears;
    const latest = Math.max(...posted);
    if (section === "budgets") {
      const year = budgetRequiredYear(today, calendar);
      if (latest < year) {
        const began = fiscalYearStartsOn(year, calendar.fiscalYearStartMonth);
        reason(began, `No budget posted for fiscal year ${year}, which began ${formatCalendarDate(began)}`);
      }
    }
    if (section === "financial_reports") {
      const year = financialReportRequiredYear(today, calendar);
      if (latest < year) {
        const due = financialReportDueOn(year, calendar.fiscalYearStartMonth, calendar.financialReportBylawsDate);
        reason(due, `No financial report posted for fiscal year ${year}, due ${formatCalendarDate(due)}`);
      }
    }
  }

  for (const contract of facts.flaggedContracts ?? []) {
    if (!contract.published) reason(contract.startsOn, unpublishedReason(contract));
  }

  for (const director of facts.directors ?? []) {
    const { dueOn, missing, renewalDueOn, writtenRenewalDueOn } = certificationOf(director, chapter, facts.correctedTo718On ?? null);
    if (missing.length > 0) {
      const what = chapter === "718" ? `${describeMissing(missing)} ${missing.length > 1 ? "were" : "was"}` : "certificate was";
      if (dueOn < today) reason(dueOn, `${director.name}'s ${what} due ${formatCalendarDate(dueOn)}`);
      continue;
    }
    // Each document renews on its own; the reason names whichever has lapsed, dated by the earlier (D-286, D-288).
    const lapsed: { document: CertificationDocument; on: string }[] = [];
    if (writtenRenewalDueOn !== null && writtenRenewalDueOn < today) lapsed.push({ document: "written_certification", on: writtenRenewalDueOn });
    if (renewalDueOn !== null && renewalDueOn < today) lapsed.push({ document: "education", on: renewalDueOn });
    if (lapsed.length === 0) continue;
    const on = lapsed.map((renewal) => renewal.on).reduce(earlierDate);
    const what =
      chapter === "718"
        ? `${describeMissing(lapsed.map((renewal) => renewal.document))} ${lapsed.length > 1 ? "renewals were" : "renewal was"}`
        : "certificate renewal was";
    reason(on, `${director.name}'s ${what} due ${formatCalendarDate(on)}`);
  }

  return dated.toSorted((a, b) => a.on.localeCompare(b.on) || a.text.localeCompare(b.text)).map(({ text }) => text);
}
