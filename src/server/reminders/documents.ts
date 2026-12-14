import { describeNone, type NoneAnswer } from "@/lib/association-documents";
import { addCalendarDays, addCalendarYears } from "@/lib/calendar-date";
import { formatCalendarDate } from "@/lib/format";
import { hasCopyOrNoticeDuty, type CopyOrNoticeKind } from "@/server/association-documents/copy-or-notice";
import {
  certificateDueOn,
  describeMissing,
  renewalDueOn,
  writtenRenewalDueOn,
  type CertificationDocument,
} from "@/server/association-documents/director-certification";
import {
  noneStandsUntil,
  type ChecklistSection,
  type FiscalCalendar,
  type SectionStatus,
} from "@/server/association-documents/section-status";
import {
  financialReportDueOn,
  fiscalYearMonths,
  fiscalYearOfDate,
  fiscalYearStartsOn,
} from "@/server/associations/fiscal-year";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import type { CondominiumLaunchLine } from "@/lib/condominium-launch-lines";
import { localDate } from "@/server/clock/calendar";
import type { CatalogueLine, RaisedReminder, ReminderRecord, ReminderSnapshot } from "./reminders";

/**
 * The D-139 catalogue lines for Association documents (S1–S10, plus S11 from
 * D-147 and a condominium's S12 from D-266), copy-or-notice duties (C1–C3) and
 * launch (L1, L2, and a condominium's L3 and L4 from D-269), pure. The Reminders module runs them with the rest of the
 * catalogue. The documents lines read the sections of the Association's own
 * catalog, so a condominium has no S2 or S5 (D-266).
 *
 * The documents lines and the launch lines start at launch and stand while the
 * site is live (D-138, D-139). Before launch, or while the site is offline,
 * nothing can be Published (D-071), and the launch checklist heading the Needs
 * attention list stands for them. The Unsorted tray (S11) and the copy-or-notice
 * duties (C1–C3) don't wait for the website, so they apply whatever its state.
 *
 * Yearly and expiry lines appear 30 days before they are due (D-136).
 */

/** Yearly and expiry lines appear this many days before their due date (D-136). */
export const YEARLY_LEAD_DAYS = 30;

/** L2 is due this many days after the launch that recorded a previous website (D-147). */
export const PREVIOUS_WEBSITE_DUE_DAYS = 7;

/** A serving director's entry, with the certificates added to it (D-093). Directors no longer serving are left out. */
export interface SnapshotDirector {
  id: string;
  name: string;
  /** YYYY-MM-DD. */
  tookOfficeOn: string;
  /**
   * The completion date of the latest education certificate added, or null
   * while pending. A condominium's counts only if dated no more than 1 year
   * before the director took office (D-282).
   */
  educationOn: string | null;
  /** A condominium's latest written certification added that counts, as the education certificate does; null otherwise (D-282). */
  writtenOn: string | null;
  /** The completion date of the latest education or continuing-education certificate added, or null. */
  lastCertificateOn: string | null;
}

/** What the documents, copy-or-notice and launch lines look at. */
export interface SnapshotDocuments {
  /** The Association's governing chapter (D-258). */
  chapter: GoverningChapter;
  /** The day staff last corrected the chapter to 718, while it is 718; null otherwise. S6 is due no sooner than 90 days after it (D-282). */
  correctedTo718On: string | null;
  /** The launch the site is live from; null before launch and while it is offline (D-071). */
  launch: {
    /** The launch's site status event. */
    id: string;
    at: Date;
    /** The Previous website recorded with it: an address, "none", or null when left unanswered (D-147, D-181). */
    previousWebsite: string | null;
    /** L2 has been ticked done, or closed as Not done, for this launch. */
    previousWebsiteClosed: boolean;
  } | null;
  calendar: FiscalCalendar;
  /** Each statutory section with its status as owners see it now (D-094). */
  sections: readonly { section: ChecklistSection; heading: string; status: SectionStatus }[];
  /** The fiscal years whose adopted budget is in the Owner Area. */
  budgetYears: readonly number[];
  /** The fiscal years whose financial report is in the Owner Area. */
  reportYears: readonly number[];
  /** Each insurance policy as owners see it, with its expiry date. */
  policies: readonly { documentId: string; title: string; expiresOn: string }[];
  directors: readonly SnapshotDirector[];
  /**
   * The sections confirmed again every 12 months where nothing counts as posted
   * and a confirmation stands: Chapter 720's j and k (D-094), a condominium's k,
   * l, o, p and q (D-266).
   */
  noneConfirmed: readonly { section: ChecklistSection; heading: string; noneAsOf: string; answer: NoneAnswer }[];
  /**
   * A condominium's documents whose latest version isn't Published, in its
   * catalog's statutory sections (D-266). Each is to be posted within 30 days of
   * its own date: received, created or, for minutes, approved (§ 718.111(12)(g)1.;
   * L-39).
   */
  awaitingPosting: readonly { documentId: string; title: string; documentDate: string }[];
  /** Contracts flagged j or k, on the executory-contracts list today, whose current document isn't Published (D-096). */
  flaggedContracts: readonly {
    id: string;
    party: string;
    subject: string;
    /** The section headings it is flagged for. */
    headings: readonly string[];
    /** When it became a gap: flagged, and on the list. */
    neededSince: Date;
  }[];
  /** Files in the Unsorted tray (D-141). */
  unsortedCount: number;
  /** Copy-or-notice duties neither ticked done nor closed as Not done (D-097). */
  openDuties: readonly { documentId: string; title: string; kind: CopyOrNoticeKind; dueOn: string }[];
  /** L1 is ticked (D-099). */
  contractsTicked: boolean;
  /** A condominium's launch lines that are ticked (D-269). */
  condominiumLinesTicked: readonly CondominiumLaunchLine[];
}

/** The day L2 is due: 7 days after the launch, on the Association's calendar (D-147). */
export function previousWebsiteDueOn(launchedAt: Date, timeZone: string): string {
  return addCalendarDays(localDate(launchedAt, timeZone), PREVIOUS_WEBSITE_DUE_DAYS);
}

/** "the previous website" as recorded: an address, or nothing to retire. */
export function previousWebsiteAddress(previousWebsite: string | null): string | null {
  return previousWebsite === null || previousWebsite === "none" ? null : previousWebsite;
}

function sectionRecord(section: ChecklistSection, heading: string): ReminderRecord {
  return { kind: "document_section", id: section, name: heading };
}

function today(snapshot: ReminderSnapshot, now: Date): string {
  return localDate(now, snapshot.timeZone);
}

/** Whether a line due on `dueOn` with a 30-day lead has appeared by `today`. */
function hasAppeared(dueOn: string, today: string): boolean {
  return addCalendarDays(dueOn, -YEARLY_LEAD_DAYS) <= today;
}

/** A line that stands only while the site is live. */
function whileLive(raise: (snapshot: ReminderSnapshot, now: Date, launchedAt: Date) => RaisedReminder[]) {
  return (snapshot: ReminderSnapshot, now: Date) => {
    const launch = snapshot.documents.launch;
    return launch ? raise(snapshot, now, launch.at) : [];
  };
}

const BASE_DOCUMENT_SECTIONS: readonly ChecklistSection[] = ["articles", "bylaws", "declaration", "rules"];

/**
 * S1: a base governing document (a–d) Missing: nothing counting for the section
 * is in the Owner Area, and, for Chapter 720's rules, no "None as of" stands
 * (D-094). A condominium's approved minutes count too: those of the past 12
 * months are required (D-266). It appears at launch and is due then, so it is
 * Overdue at once; it clears once Published.
 */
const S1: CatalogueLine = {
  code: "S1",
  kind: "condition",
  noActionNeeded: false,
  raise: whileLive(({ documents }, _now, launchedAt) =>
    documents.sections
      .filter(
        ({ section, status }) =>
          (BASE_DOCUMENT_SECTIONS.includes(section) || (documents.chapter === "718" && section === "minutes")) &&
          status.kind === "missing",
      )
      .map(({ section, heading }) => ({
        record: sectionRecord(section, heading),
        title: missingTitle(section, documents.chapter),
        due: { kind: "instant", at: launchedAt },
        raisedAt: launchedAt,
      })),
  ),
};

function missingTitle(section: ChecklistSection, chapter: GoverningChapter): string {
  if (section === "minutes") return "Missing: publish the approved minutes of the past 12 months";
  if (section === "rules") {
    return chapter === "718" ? "Missing: publish the rules" : "Missing: publish the rules, or confirm there are none";
  }
  return "Missing: publish the base document";
}

/** S2: no records retention rules in the Owner Area (§ 720.303(4)(c)). It appears at launch, with no deadline. */
const S2: CatalogueLine = {
  code: "S2",
  kind: "condition",
  noActionNeeded: false,
  raise: whileLive(({ documents }, _now, launchedAt) =>
    documents.sections
      .filter(({ section, status }) => section === "retention_rules" && status.kind === "missing")
      .map(({ section, heading }) => ({
        record: sectionRecord(section, heading),
        title: "Adopt and publish the records retention rules",
        due: null,
        raisedAt: launchedAt,
      })),
  ),
};

/**
 * S3: the budget for the fiscal year starting within 30 days, or already
 * started, not in the Owner Area as adopted. Due on the first day of that fiscal
 * year; it clears once Published.
 */
const S3: CatalogueLine = {
  code: "S3",
  kind: "condition",
  noActionNeeded: false,
  raise: whileLive((snapshot, now) => {
    const { calendar, budgetYears, sections } = snapshot.documents;
    const year = budgetYearDue(today(snapshot, now), calendar);
    if (budgetYears.some((posted) => posted >= year)) return [];
    const heading = sections.find((line) => line.section === "budgets")?.heading ?? "Budgets";
    return [
      {
        record: sectionRecord("budgets", heading),
        title: `Publish the adopted budget for fiscal year ${year} (${fiscalYearMonths(year, calendar.fiscalYearStartMonth)})`,
        due: { kind: "date", on: fiscalYearStartsOn(year, calendar.fiscalYearStartMonth) },
        raisedAt: null,
      },
    ];
  }),
};

/** The fiscal year whose budget S3 asks for today: the one starting within 30 days, or else the current one. */
export function budgetYearDue(today: string, calendar: FiscalCalendar): number {
  return fiscalYearOfDate(addCalendarDays(today, YEARLY_LEAD_DAYS), calendar.fiscalYearStartMonth);
}

/**
 * S4: the preceding fiscal year's financial report not in the Owner Area. It
 * appears 30 days before its due date, which is 90 days after the year ends or
 * the bylaws' date (§ 720.303(7)); so 60 days after the year ends unless the
 * bylaws set their own. A condominium's due date is the same (§ 718.111(13);
 * D-283). It clears once Published.
 */
const S4: CatalogueLine = {
  code: "S4",
  kind: "condition",
  noActionNeeded: false,
  raise: whileLive((snapshot, now) => {
    const { calendar, reportYears, sections } = snapshot.documents;
    const year = reportYearDue(today(snapshot, now), calendar);
    if (reportYears.some((posted) => posted >= year)) return [];
    const heading = sections.find((line) => line.section === "financial_reports")?.heading ?? "Financial reports";
    return [
      {
        record: sectionRecord("financial_reports", heading),
        title: `Publish the financial report for fiscal year ${year} (${fiscalYearMonths(year, calendar.fiscalYearStartMonth)})`,
        due: { kind: "date", on: reportDueOn(year, calendar) },
        raisedAt: null,
      },
    ];
  }),
};

function reportDueOn(year: number, calendar: FiscalCalendar): string {
  return financialReportDueOn(year, calendar.fiscalYearStartMonth, calendar.financialReportBylawsDate);
}

/** The latest ended fiscal year whose financial report S4 asks for today: its 30-day lead has begun. */
export function reportYearDue(today: string, calendar: FiscalCalendar): number {
  let year = fiscalYearOfDate(today, calendar.fiscalYearStartMonth) - 1;
  while (!hasAppeared(reportDueOn(year, calendar), today)) year -= 1;
  return year;
}

/**
 * S5: an insurance policy in the Owner Area expiring within 30 days, or
 * expired. Due on its expiry date, the last day it covers; it clears once a
 * replacement version with a later expiry is Published, or it leaves the Owner
 * Area.
 */
const S5: CatalogueLine = {
  code: "S5",
  kind: "condition",
  noActionNeeded: false,
  raise: whileLive((snapshot, now) =>
    snapshot.documents.policies
      .filter((policy) => hasAppeared(policy.expiresOn, today(snapshot, now)))
      .map((policy) => ({
        record: { kind: "association_document", id: policy.documentId, name: policy.title },
        title: `Publish the replacement policy: it expires ${formatCalendarDate(policy.expiresOn)}`,
        due: { kind: "date", on: policy.expiresOn },
        raisedAt: null,
      })),
  ),
};

function directorRecord(director: SnapshotDirector): ReminderRecord {
  return { kind: "director", id: director.id, name: `${director.name}, director` };
}

/**
 * S6: a serving director with no education certificate added. It appears with
 * the entry, due on the 90-day date (§ 720.3033(1)(a)); it clears once a
 * certificate is added, or the director is marked no longer serving.
 *
 * A condominium's names whatever is missing of the written certification and
 * the education certificate, each counting only if dated no more than 1 year
 * before the director took office. It is due 90 days after the director took
 * office, or after staff corrected the chapter to 718 if that is later, and
 * once overdue says the director is suspended from the board until they file;
 * the app never changes the director's status (§ 718.112(2)(d)5.b.; D-282).
 */
const S6: CatalogueLine = {
  code: "S6",
  kind: "condition",
  noActionNeeded: false,
  raise: whileLive((snapshot, now) => {
    const { chapter, correctedTo718On, directors } = snapshot.documents;
    return directors.flatMap((director) => {
      if (chapter !== "718") {
        if (director.educationOn !== null) return [];
        return [
          {
            record: directorRecord(director),
            title: "Add the director's education certificate",
            due: { kind: "date", on: certificateDueOn(director.tookOfficeOn) },
            raisedAt: null,
          },
        ];
      }
      const missing: CertificationDocument[] = [
        ...(director.writtenOn === null ? (["written_certification"] as const) : []),
        ...(director.educationOn === null ? (["education"] as const) : []),
      ];
      if (missing.length === 0) return [];
      const dueOn = certificateDueOn(director.tookOfficeOn, correctedTo718On);
      const suspended =
        dueOn < today(snapshot, now)
          ? `: the director is suspended from the board until they file ${missing.length > 1 ? "both" : "it"}`
          : "";
      return [
        {
          record: directorRecord(director),
          title: `Add the director's ${describeMissing(missing)}${suspended}`,
          due: { kind: "date", on: dueOn },
          raisedAt: null,
        },
      ];
    });
  }),
};

/**
 * S7: a serving director's education certificate 4 years old within 30 days, or
 * older (§ 720.3033(1)(a)). Due 4 years after its completion date; it clears
 * once a newer education certificate is added.
 *
 * A condominium's written certification and education certificate are each
 * valid for 7 years from their own date, for a director serving without a break
 * too (§ 718.112(2)(d)5.b.; D-282, D-286, L-49). Its S7 names whichever is 7
 * years old within 30 days, or both, and is due on the earlier date; a newer
 * document of the same kind clears its part.
 */
const S7: CatalogueLine = {
  code: "S7",
  kind: "condition",
  noActionNeeded: false,
  raise: whileLive((snapshot, now) =>
    snapshot.documents.directors.flatMap((director) => {
      const { chapter } = snapshot.documents;
      const held: { document: CertificationDocument; on: string; dueOn: string }[] = [];
      if (chapter === "718" && director.writtenOn !== null) {
        held.push({ document: "written_certification", on: director.writtenOn, dueOn: writtenRenewalDueOn(director.writtenOn) });
      }
      if (director.educationOn !== null) {
        held.push({ document: "education", on: director.educationOn, dueOn: renewalDueOn(director.educationOn, chapter) });
      }
      const expiring = held.filter(({ dueOn }) => hasAppeared(dueOn, today(snapshot, now)));
      if (expiring.length === 0) return [];
      const dates = [...new Set(expiring.map(({ on }) => formatCalendarDate(on)))].join(" and ");
      const from = expiring.length > 1 ? `the ones from ${dates} are` : `the one from ${dates} is`;
      return [
        {
          record: directorRecord(director),
          title: `Add a new ${describeMissing(expiring.map(({ document }) => document))}: ${from} valid for ${chapter === "718" ? 7 : 4} years`,
          due: { kind: "date", on: expiring.map(({ dueOn }) => dueOn).reduce((a, b) => (a < b ? a : b)) },
          raisedAt: null,
        },
      ];
    }),
  ),
};

/**
 * S8: a serving director's annual continuing education (L-27). It appears 30
 * days before the anniversary of their latest certificate of either kind, due on
 * that anniversary; it clears once another certificate is added. A condominium's
 * keeps that timing, and asks for the hour on recent changes to Chapter 718
 * (§ 718.112(2)(d)5.b.; D-219, D-282).
 */
const S8: CatalogueLine = {
  code: "S8",
  kind: "condition",
  noActionNeeded: false,
  raise: whileLive((snapshot, now) =>
    snapshot.documents.directors.flatMap((director) => {
      if (director.lastCertificateOn === null) return [];
      const dueOn = addCalendarYears(director.lastCertificateOn, 1);
      if (!hasAppeared(dueOn, today(snapshot, now))) return [];
      return [
        {
          record: directorRecord(director),
          title:
            snapshot.documents.chapter === "718"
              ? "Add this year's continuing-education certificate: 1 hour on recent changes to Chapter 718"
              : "Add this year's continuing-education certificate",
          due: { kind: "date", on: dueOn },
          raisedAt: null,
        },
      ];
    }),
  ),
};

/**
 * S9: j or k confirmed "None as of" a date that is 12 months old within 30 days,
 * or older (D-094); for a condominium, k, l, o, p or q answered "None exists" or
 * "Not applicable" (D-266). Due 12 months after the confirmation; it clears once
 * confirmed again, or once something is Published there.
 */
const S9: CatalogueLine = {
  code: "S9",
  kind: "condition",
  noActionNeeded: false,
  raise: whileLive((snapshot, now) =>
    snapshot.documents.noneConfirmed.flatMap(({ section, heading, noneAsOf, answer }) => {
      const dueOn = noneStandsUntil(noneAsOf);
      if (!hasAppeared(dueOn, today(snapshot, now))) return [];
      return [
        {
          record: sectionRecord(section, heading),
          title: `Confirm again that there is nothing to post: “${describeNone({ answer, asOf: noneAsOf, reason: null })}” lasts 12 months`,
          due: { kind: "date", on: dueOn },
          raisedAt: null,
        },
      ];
    }),
  ),
};

/**
 * S10: a Contract flagged j or k, on the executory-contracts list, whose current
 * document isn't Published (D-096). Due when it was flagged and on the list, so
 * Overdue at once; it clears once Published.
 */
const S10: CatalogueLine = {
  code: "S10",
  kind: "condition",
  noActionNeeded: false,
  raise: whileLive(({ documents }) =>
    documents.flaggedContracts.map((contract) => ({
      record: { kind: "contract", id: contract.id, name: `${contract.party}: ${contract.subject}` },
      title: `Publish its document: it is flagged for ${contract.headings.join(" and ")}`,
      due: { kind: "instant", at: contract.neededSince },
      raisedAt: contract.neededSince,
    })),
  ),
};

/**
 * S11: files in the Unsorted tray (D-141, D-147), before or after launch. No
 * deadline; it clears once every file is sorted into a section.
 */
const S11: CatalogueLine = {
  code: "S11",
  kind: "condition",
  noActionNeeded: false,
  raise({ associationId, documents: { unsortedCount } }) {
    if (unsortedCount === 0) return [];
    return [
      {
        record: { kind: "unsorted", id: associationId, name: "Unsorted tray" },
        title: `${unsortedCount} unsorted ${unsortedCount === 1 ? "document" : "documents"}: sort each into its section`,
        due: null,
        raisedAt: null,
      },
    ];
  },
};

/** A condominium posts a record within this many days of receiving or creating it (§ 718.111(12)(g)1.). */
export const POSTING_DAYS = 30;

/**
 * S12: a condominium's document not yet Published, due 30 days after its own
 * date: when the record was received or created, or, for minutes, approved
 * (§ 718.111(12)(g)1.; D-266, L-39). It stands while the site is live: one added
 * before launch is due at launch if its 30 days had already run, so Overdue at
 * once, as S1 is. It clears once Published.
 */
const S12: CatalogueLine = {
  code: "S12",
  kind: "condition",
  noActionNeeded: false,
  raise: whileLive(({ documents, timeZone }, _now, launchedAt) =>
    documents.chapter !== "718"
      ? []
      : documents.awaitingPosting.map((document) => {
          const dueOn = addCalendarDays(document.documentDate, POSTING_DAYS);
          const beforeLaunch = dueOn < localDate(launchedAt, timeZone);
          return {
            record: { kind: "association_document", id: document.documentId, name: document.title },
            title: `Publish it: a condominium posts a record within ${POSTING_DAYS} days of its date, ${formatCalendarDate(document.documentDate)}`,
            due: beforeLaunch ? { kind: "instant", at: launchedAt } : { kind: "date", on: dueOn },
            raisedAt: beforeLaunch ? launchedAt : null,
          };
        }),
  ),
};

/**
 * C1–C3: a copy-or-notice duty not yet ticked done (D-097, L-26), before or
 * after launch. A checklist line, due by the duty's date: an amendment's 30
 * days from its recorded date (§ 720.306(1)(b)); a budget's start of its fiscal
 * year, or 30 days after it was added if later (product choice); a financial
 * report's 21 days after it was added and no later than 120 days after its year
 * ends (§ 720.303(7)). It clears once ticked, or closed as Not done once overdue.
 *
 * A condominium has C3 only: 21 days after the report's own date and no later
 * than 180 days after its year ends, ticked with the delivery affidavit
 * (§ 718.111(13); D-283).
 */
function copyOrNotice(code: "C1" | "C2" | "C3", kind: CopyOrNoticeKind, title: (chapter: GoverningChapter) => string): CatalogueLine {
  return {
    code,
    kind: "checklist",
    noActionNeeded: false,
    raise: ({ documents }) =>
      !hasCopyOrNoticeDuty(kind, documents.chapter)
        ? []
        : documents.openDuties
            .filter((duty) => duty.kind === kind)
            .map((duty) => ({
              record: { kind: "association_document", id: duty.documentId, name: duty.title },
              title: title(documents.chapter),
              due: { kind: "date", on: duty.dueOn },
              raisedAt: null,
            })),
  };
}

const C1 = copyOrNotice("C1", "amendment", () => "Send members copies or notice of the amendment's adoption, then tick it done");
const C2 = copyOrNotice("C2", "budget", () => "Send each member a copy of the budget, or notice it is available, then tick it done");
const C3 = copyOrNotice("C3", "financial_report", (chapter) =>
  chapter === "718"
    ? "Send each Unit Owner a copy of the financial report, or notice it is available, then tick it done with the delivery affidavit"
    : "Send each member a copy of the financial report, or notice it is available, then tick it done",
);

/**
 * L1: "Current contracts entered (including the management agreement)" still
 * unticked after launch (D-099). Before launch it is on the launch checklist. A
 * checklist line with no deadline; it clears once ticked.
 */
const L1: CatalogueLine = {
  code: "L1",
  kind: "checklist",
  noActionNeeded: false,
  raise: whileLive(({ associationId, documents }, _now, launchedAt) =>
    documents.contractsTicked
      ? []
      : [
          {
            record: { kind: "contracts", id: associationId, name: "Contracts" },
            title: "Tick that the current contracts are entered, including the management agreement",
            due: null,
            raisedAt: launchedAt,
          },
        ],
  ),
};

/**
 * L2: "Retire or redirect the previous website", for a launch that recorded its
 * address (D-147). A checklist line, due 7 days after the launch: it clears once
 * ticked, or closed as Not done once overdue. A judgement call too: No action
 * needed covers that launch only.
 */
const L2: CatalogueLine = {
  code: "L2",
  kind: "checklist",
  noActionNeeded: true,
  raise({ associationId, timeZone, documents: { launch } }) {
    const address = previousWebsiteAddress(launch?.previousWebsite ?? null);
    if (!launch || !address || launch.previousWebsiteClosed) return [];
    return [
      {
        record: { kind: "site", id: associationId, name: "Public Site" },
        title: `Retire or redirect the previous website, ${address}`,
        due: { kind: "date", on: previousWebsiteDueOn(launch.at, timeZone) },
        raisedAt: launch.at,
        occurrence: launch.id,
      },
    ];
  },
};

/**
 * A condominium's launch line still unticked after launch (D-269). Before
 * launch it is on the launch checklist. As L1: a checklist line with no
 * deadline, on the Public Site, that clears once ticked. A Chapter 720
 * Association has neither.
 */
function condominiumLaunchLine(code: "L3" | "L4", line: CondominiumLaunchLine, title: string): CatalogueLine {
  return {
    code,
    kind: "checklist",
    noActionNeeded: false,
    raise: whileLive(({ associationId, documents }, _now, launchedAt) =>
      documents.chapter !== "718" || documents.condominiumLinesTicked.includes(line)
        ? []
        : [{ record: { kind: "site", id: associationId, name: "Public Site" }, title, due: null, raisedAt: launchedAt }],
    ),
  };
}

/** The Reminder each of a condominium's launch lines raises while unticked after launch (D-269). */
export const CONDOMINIUM_LAUNCH_LINE_CODES = { division_account: "L3", notice_location_rule: "L4" } as const satisfies Record<
  CondominiumLaunchLine,
  "L3" | "L4"
>;

/** L3: the website address entered in the Division online account (§ 718.501(2)(d), (3)(a)7.). */
const L3 = condominiumLaunchLine(CONDOMINIUM_LAUNCH_LINE_CODES.division_account, "division_account", "Tick that the website address is entered in the association's online account with the Division");

/** L4: the Board's notice-location rule (§ 718.112(2)(c)2.). */
const L4 = condominiumLaunchLine(
  CONDOMINIUM_LAUNCH_LINE_CODES.notice_location_rule,
  "notice_location_rule",
  "Tick that a Board rule designates where notices are posted on the condominium property, and the website posting procedure",
);

/** The documents, copy-or-notice and launch lines, in the order D-139, D-147 and D-269 list them. */
export const DOCUMENTS_CATALOGUE: readonly CatalogueLine[] = [S1, S2, S3, S4, S5, S6, S7, S8, S9, S10, S11, S12, C1, C2, C3, L1, L2, L3, L4];

/** The documents and copy-or-notice lines (S1–S12, C1–C3), which the Association documents page gathers. */
export function isDocumentsLine(code: string): boolean {
  return /^[SC]\d+$/.test(code);
}
