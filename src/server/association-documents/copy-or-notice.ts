import { addCalendarDays, earlierDate, laterDate } from "@/lib/calendar-date";
import { formatCalendarDate } from "@/lib/format";
import { fiscalYearEndsOn, fiscalYearStartsOn } from "@/server/associations/fiscal-year";
import type { GoverningChapter } from "@/server/associations/governing-chapter";

/**
 * Copy-or-notice duties (D-097, D-139 C1–C3; L-26), pure. Adding an amendment,
 * an adopted budget or a financial report puts a line on the Workspace
 * checklist: the copies or notice go to each member separately, so posting in
 * the Owner Area never meets the duty. Each line is ticked "done on <date>" and
 * never blocks anything.
 *
 * - An amendment: copies or notice of adoption to members within 30 days of its
 *   recorded date (§ 720.306(1)(b)). Statutory requirement.
 * - An adopted budget: a copy, or notice that it is available, to each member
 *   (§ 720.303(6)(a)). The statute sets no date: due at the start of its fiscal
 *   year, or 30 days after it is added if that is later (product choice, D-139).
 * - A financial report: a copy, or notice that it is available, to each member
 *   within 21 days of completion and no later than 120 days after its fiscal
 *   year ends (§ 720.303(7)). Completion is read as the day it is added (D-139).
 *
 * A condominium (D-283) has the financial report's duty only: Chapter 718 has
 * no duty to send copies of an adopted amendment or budget (§ 718.110;
 * § 718.112(2)(e)–(f)). Its copy, or notice, goes to each unit owner within 21
 * days of the report's own date, completed or received, and no later than 180
 * days after its fiscal year ends, proved by an officer's or director's
 * affidavit (§ 718.111(13)).
 *
 * Both limits, 120 and 180 days, ignore the bylaws' "other date": the bylaws
 * date the Association holds is the preparation date, not a delivery date
 * (D-285, L-51).
 */

export type CopyOrNoticeKind = "amendment" | "budget" | "financial_report";

/** Whether the chapter has a duty of this kind: a condominium has the financial report's only (D-283). */
export function hasCopyOrNoticeDuty(kind: CopyOrNoticeKind, chapter: GoverningChapter): boolean {
  return chapter === "720" || kind === "financial_report";
}

/** A condominium's financial report duty is ticked done with the delivery affidavit (§ 718.111(13); D-283). */
export function needsDeliveryAffidavit(kind: CopyOrNoticeKind, chapter: GoverningChapter): boolean {
  return chapter === "718" && kind === "financial_report";
}

export interface CopyOrNoticeFacts {
  kind: CopyOrNoticeKind;
  /** The document's own date: an amendment's recorded date, a financial report's completion or receipt. YYYY-MM-DD. */
  documentDate: string;
  /** A budget's or financial report's fiscal year. */
  fiscalYear: number | null;
  /** The day the document was added, on the Association's calendar. */
  addedOn: string;
  fiscalYearStartMonth: number;
  /**
   * The chapter whose clock applies. An amendment's and a budget's are Chapter
   * 720's whatever it says: a condominium keeps one only as ticked before a
   * correction (D-283).
   */
  chapter: GoverningChapter;
}

export interface CopyOrNoticeDuty {
  /** What has to go to members, as the checklist says it, with its date. */
  description: string;
  citation: string;
  /** YYYY-MM-DD. On the day itself it is still on time. */
  dueOn: string;
}

export function copyOrNoticeDuty(facts: CopyOrNoticeFacts): CopyOrNoticeDuty {
  switch (facts.kind) {
    case "amendment": {
      const dueOn = addCalendarDays(facts.documentDate, 30);
      return {
        description: `Copies or notice of adoption to members by ${formatCalendarDate(dueOn)}`,
        citation: "§ 720.306(1)(b)",
        dueOn,
      };
    }
    case "budget": {
      const dueOn = laterDate(
        fiscalYearStartsOn(fiscalYear(facts), facts.fiscalYearStartMonth),
        addCalendarDays(facts.addedOn, 30),
      );
      return {
        description: `Copy, or notice that it is available, to each member by ${formatCalendarDate(dueOn)}`,
        citation: "§ 720.303(6)(a)",
        dueOn,
      };
    }
    case "financial_report": {
      const yearEnds = fiscalYearEndsOn(fiscalYear(facts), facts.fiscalYearStartMonth);
      if (facts.chapter === "718") {
        const latest = addCalendarDays(yearEnds, 180);
        return {
          description: `Copy, or notice that it is available, to each Unit Owner within 21 days of the report's date and by ${formatCalendarDate(latest)}, proved by an officer's or director's affidavit`,
          citation: "§ 718.111(13)",
          dueOn: earlierDate(addCalendarDays(facts.documentDate, 21), latest),
        };
      }
      const latest = addCalendarDays(yearEnds, 120);
      const dueOn = earlierDate(addCalendarDays(facts.addedOn, 21), latest);
      return {
        description: `Copy, or notice that it is available, to each member within 21 days of completion and by ${formatCalendarDate(latest)}`,
        citation: "§ 720.303(7)",
        dueOn,
      };
    }
  }
}

function fiscalYear(facts: CopyOrNoticeFacts): number {
  if (facts.fiscalYear === null) throw new RangeError(`A ${facts.kind} duty needs its fiscal year.`);
  return facts.fiscalYear;
}
