import type { CertificateKind, UploadSection } from "@/lib/association-documents";
import { formatCalendarDate } from "@/lib/format";
import { formatDollars } from "@/lib/money";
import { fiscalYearMonths } from "@/server/associations/fiscal-year";
import { fictionalPdf } from "./pdf";

/**
 * Heron Reach's Association documents (D-154): short, watermarked, fictional
 * PDFs, tagged and with text, for sections a, b, c, d and h and for Other
 * documents. The articles, bylaws and declaration each carry their amendments,
 * recorded as amendments (D-087). The rules posted at launch are replaced after
 * it with the revised rules the Board adopted at R−200, so owners see them
 * "Updated". The general liability policy expires at R+20 (S5). j and k are
 * confirmed "None as of R−100". Budgets for Y−2 to Y and the financial reports
 * already due come from heronReachFiscalDocuments, and the directors' entries
 * from HERON_REACH_SEED_DIRECTORS (D-154). Contracts and the retention rules
 * come with their own tickets.
 *
 * A date is either fixed (the founding documents and their amendments) or in
 * days from R.
 */

export interface SeedDocument {
  section: UploadSection;
  title: string;
  /** The document's own date: YYYY-MM-DD, or days from R. */
  date: string | number;
  /** When Dana posts it, in days from R. Founding documents go up the day the site launches. */
  posted: number;
  paragraphs: string[];
  /** An amendment: the title of the base document it is filed under, listed before it here. */
  amends?: string;
  /** An insurance policy: the last day it covers, in days from R. */
  expires?: number;
  /** A later version Dana uploads with Replace and publishes the same day (D-087). */
  replacement?: { date: number; replaced: number; paragraphs: string[] };
  /** A budget or financial report: its fiscal year (D-098). */
  fiscalYear?: number;
}

/** The day Dana replaces the rules posted at launch with the revised rules, after the owner logins. */
export const HERON_REACH_RULES_REPLACED = -42;

/** The day the Board met before the past Board Meeting at R−35, which approved its minutes. */
const EARLIER_BOARD_MEETING = -63;

export const HERON_REACH_DOCUMENTS: readonly SeedDocument[] = [
  {
    section: "articles",
    title: "Articles of Incorporation",
    date: "2004-03-15",
    posted: -90,
    paragraphs: [
      "Article I. Name. The name of the corporation is Heron Reach Homeowners' Association, Inc., a Florida corporation not for profit.",
      "Article II. Purpose. The Association is formed to own, operate and maintain the common areas of Heron Reach, Lee County, Florida, and to enforce the Declaration of Covenants.",
      "Article III. Members. Every owner of a parcel in Heron Reach is a member. Membership passes with title to the parcel.",
      "Article IV. Board of Directors. The affairs of the Association are managed by a Board of five directors elected by the members.",
    ],
  },
  {
    section: "articles",
    title: "Amendment to the Articles of Incorporation",
    date: "2011-06-09",
    posted: -90,
    amends: "Articles of Incorporation",
    paragraphs: [
      "Article IV is amended to read: The affairs of the Association are managed by a Board of five directors, elected by the members for staggered two-year terms.",
      "Adopted by the members at the annual meeting on June 9, 2011, and filed with the Florida Department of State.",
    ],
  },
  {
    section: "bylaws",
    title: "Bylaws",
    date: "2004-03-15",
    posted: -90,
    paragraphs: [
      "Section 1. Annual meeting. The members meet each year in the first quarter, at a time and place the Board sets.",
      "Section 2. Board meetings. The Board meets at least quarterly. Notice is posted as Florida law requires.",
      "Section 3. Fiscal year. The fiscal year is the calendar year.",
      "Section 4. Officers. The Board elects a President, a Vice President, a Secretary and a Treasurer from among the directors.",
    ],
  },
  {
    section: "bylaws",
    title: "First Amendment to the Bylaws",
    date: "2015-02-19",
    posted: -90,
    amends: "Bylaws",
    paragraphs: [
      "Section 2 is amended to read: The Board meets at least quarterly. Notice is posted as Florida law requires, and members may attend and speak on any item on the agenda.",
      "Adopted by the members at the annual meeting on February 19, 2015.",
    ],
  },
  {
    section: "bylaws",
    title: "Second Amendment to the Bylaws",
    date: "2022-03-10",
    posted: -90,
    amends: "Bylaws",
    paragraphs: [
      "A new Section 5 is added: Meetings by video conference. A meeting of the Board or of the members may be held by video conference, with a physical location where members may attend in person.",
      "Adopted by the members at the annual meeting on March 10, 2022.",
    ],
  },
  {
    section: "declaration",
    title: "Declaration of Covenants, Conditions and Restrictions",
    date: "2004-04-02",
    posted: -90,
    paragraphs: [
      "Recorded in the Official Records of Lee County, Florida.",
      "Article 1. Common areas. The lakes, the clubhouse, the gate and the landscaped common areas are owned and maintained by the Association.",
      "Article 2. Assessments. Each parcel pays an equal share of the annual budget, in quarterly installments.",
      "Article 3. Architectural review. No exterior change to a home is made without the written approval of the Board.",
    ],
  },
  {
    section: "declaration",
    title: "First Amendment to the Declaration of Covenants",
    date: "2009-11-05",
    posted: -90,
    amends: "Declaration of Covenants, Conditions and Restrictions",
    paragraphs: [
      "Recorded in the Official Records of Lee County, Florida, as fictional Instrument No. 2009-0000-4471.",
      "Article 2 is amended to add: An assessment unpaid 30 days after its due date bears a late fee of $25.",
    ],
  },
  {
    section: "declaration",
    title: "Second Amendment to the Declaration of Covenants",
    date: "2019-05-16",
    posted: -90,
    amends: "Declaration of Covenants, Conditions and Restrictions",
    paragraphs: [
      "Recorded in the Official Records of Lee County, Florida, as fictional Instrument No. 2019-0000-1186.",
      "A new Article 4 is added: Leasing. A home may be leased for a term of at least seven months, and a copy of each lease is given to the Association.",
    ],
  },
  {
    section: "rules",
    title: "Rules and Regulations",
    date: -730,
    posted: -90,
    paragraphs: [
      "1. Quiet hours are 10 pm to 7 am.",
      "2. The clubhouse may be reserved by owners for private events, on the rental form, at least 14 days ahead.",
      "3. No boats or motorised craft on the lakes. Catch-and-release fishing from the banks only.",
      "4. Trash and recycling containers go out after 6 pm the evening before collection and are put away the same day.",
    ],
    replacement: {
      date: -200,
      replaced: HERON_REACH_RULES_REPLACED,
      paragraphs: [
        "As revised by the Board.",
        "1. Quiet hours are 10 pm to 7 am.",
        "2. The clubhouse may be reserved by owners for private events, on the rental form, at least 14 days ahead.",
        "3. No boats or motorised craft on the lakes. Catch-and-release fishing from the banks only.",
        "4. Trash and recycling containers go out after 6 pm the evening before collection and are put away the same day.",
        "5. Dogs are kept on a leash in the common areas, and owners pick up after them.",
      ],
    },
  },
  {
    section: "insurance",
    title: "Commercial general liability policy",
    date: -345,
    posted: -90,
    expires: 20,
    paragraphs: [
      "Named insured: Heron Reach Homeowners' Association, Inc.",
      "Coverage: commercial general liability, $1,000,000 each occurrence and $2,000,000 aggregate.",
      "Policy period: twelve months from the effective date.",
    ],
  },
  {
    section: "insurance",
    title: "Fidelity and crime policy",
    date: -215,
    posted: -90,
    expires: 150,
    paragraphs: [
      "Named insured: Heron Reach Homeowners' Association, Inc.",
      "Covers loss of Association funds through theft or dishonesty by directors, officers, employees or the management company.",
      "Limit: $500,000.",
    ],
  },
  {
    section: "insurance",
    title: "Directors and officers liability policy",
    date: -165,
    posted: -90,
    expires: 200,
    paragraphs: [
      "Named insured: Heron Reach Homeowners' Association, Inc., and its directors, officers and committee members.",
      "Limit of liability: $1,000,000 each claim and in the aggregate.",
    ],
  },
  {
    section: "other_documents",
    title: "Clubhouse rental form",
    date: -120,
    posted: -42,
    paragraphs: [
      "Owner's name, parcel and property address.",
      "Date and hours requested, the occasion and the number of guests (at most 60).",
      "Return the form to Bayline Community Management at least 14 days before the event, with the $150 refundable deposit.",
    ],
  },
  {
    section: "other_documents",
    title: "Approved minutes of the Board Meeting",
    date: EARLIER_BOARD_MEETING,
    posted: -34,
    paragraphs: [
      "Present: Marjorie Keane (President), Luis Ortega, Priya Natarajan and Gene Holloway. A quorum was present. Dana Whitfield attended for Bayline Community Management.",
      "The meeting was called to order at 6:30 pm at the Heron Reach Clubhouse.",
      "The Board reviewed the monthly financial statement and asked the manager to gather renewal quotes for the insurance policies that expire next quarter.",
      "Owner comments: two owners asked about the fountain in the north lake. The manager will report on its repair.",
      "The meeting was adjourned at 7:40 pm. Approved by the Board at its next meeting.",
    ],
  },
];

/** The sections Dana confirms "None as of R−100" (D-094). */
export const HERON_REACH_NONE_SECTIONS: readonly UploadSection[] = ["director_officer_contracts", "conflict_documents"];

/**
 * The one file Dana brought across with Upload several and left in the Unsorted
 * tray (D-141, D-154: S11): a scan with no text layer and no tags, so it shows
 * the accessibility warning once it is sorted (D-159).
 */
export const HERON_REACH_UNSORTED_FILE = {
  fileName: "scan_0042.pdf",
  title: "Scanned page",
  paragraphs: ["Pool and spa rules, posted at the pool gate. Scanned from the management firm's paper files."],
} as const;

/** When Dana uploads the founding documents and confirms j and k, before launch. */
export const HERON_REACH_DOCUMENTS_UPLOADED = -100;

/** How many days after a budget is adopted, or a report completed, Dana posts it. */
export const FISCAL_DOCUMENT_POSTED_AFTER = 7;

/** How many days after its own date the copies or notice of a seeded document went to members (D-097). */
export function copiesSentAfter(document: Pick<SeedDocument, "amends">): number {
  return document.amends === undefined ? 5 : 14;
}

/**
 * Heron Reach's budgets for fiscal years Y−2, Y−1 and Y, and its financial
 * reports for Y−2 and Y−1, where Y is R's year and the fiscal year is the
 * calendar year (D-154). Each budget is adopted on 9 December before its year
 * and each report completed on 12 March after it, before its 90-day date. Which
 * of them exist by R, and when Dana posts them, the seed works out from R.
 */
export function heronReachFiscalDocuments(
  year: number,
  budgets: readonly { fiscalYear: number; amountCents: number }[],
): Omit<SeedDocument, "posted">[] {
  const amount = (fiscalYear: number) => budgets.find((budget) => budget.fiscalYear === fiscalYear)!.amountCents;
  const budget = (fiscalYear: number): Omit<SeedDocument, "posted"> => {
    const adopted = `${fiscalYear - 1}-12-09`;
    return {
      section: "budgets",
      fiscalYear,
      title: `Annual budget, fiscal year ${fiscalYear}`,
      date: adopted,
      paragraphs: [
        `Adopted by the Board on ${formatCalendarDate(adopted)}, for the fiscal year ${fiscalYearMonths(fiscalYear, 1)}.`,
        `Total annual budget, including reserves: ${formatDollars(amount(fiscalYear))}.`,
        "Operating: landscape maintenance, lake maintenance, pool service, gate monitoring, insurance, management and utilities.",
        "Reserves: contributions for the clubhouse roof, pool resurfacing and the private roads.",
      ],
    };
  };
  const report = (fiscalYear: number): Omit<SeedDocument, "posted"> => {
    const completed = `${fiscalYear + 1}-03-12`;
    return {
      section: "financial_reports",
      fiscalYear,
      title: `Annual financial report, fiscal year ${fiscalYear}`,
      date: completed,
      paragraphs: [
        `For the fiscal year ${fiscalYearMonths(fiscalYear, 1)}, completed ${formatCalendarDate(completed)}.`,
        `Assessments received: ${formatDollars(amount(fiscalYear))}. Expenses were within the adopted budget.`,
        "Prepared by a fictional accounting firm for this demonstration.",
      ],
    };
  };
  return [budget(year - 2), budget(year - 1), budget(year), report(year - 2), report(year - 1)];
}

/** A director's entry in section i (D-093), with the certificates added to it. Days are from R. */
export interface SeedDirector {
  name: string;
  tookOffice: number;
  tookOfficeBy: "elected" | "appointed";
  certificates: readonly { kind: CertificateKind; completed: number }[];
}

/**
 * Heron Reach's director certifications (D-154): four directors with education
 * certificates, Marjorie Keane also with a continuing-education certificate,
 * and Tasha Brooks, appointed at R−40, pending with her 90-day date at R+50
 * (S6). Every certificate is less than a year old or followed by a later one,
 * so no renewal or continuing-education date falls before R+30.
 */
export const HERON_REACH_SEED_DIRECTORS: readonly SeedDirector[] = [
  {
    name: "Marjorie Keane",
    tookOffice: -1030,
    tookOfficeBy: "elected",
    certificates: [
      { kind: "education", completed: -990 },
      { kind: "continuing_education", completed: -200 },
    ],
  },
  { name: "Luis Ortega", tookOffice: -300, tookOfficeBy: "elected", certificates: [{ kind: "education", completed: -262 }] },
  { name: "Priya Natarajan", tookOffice: -300, tookOfficeBy: "elected", certificates: [{ kind: "education", completed: -241 }] },
  { name: "Gene Holloway", tookOffice: -300, tookOfficeBy: "elected", certificates: [{ kind: "education", completed: -276 }] },
  { name: "Tasha Brooks", tookOffice: -40, tookOfficeBy: "appointed", certificates: [] },
];

/** A seeded certificate's title, as the Workspace form suggests it. */
export function seedCertificateTitle(name: string, kind: CertificateKind): string {
  return kind === "education" ? `${name}: director education certificate` : `${name}: continuing-education certificate`;
}

/** A seeded certificate's PDF: fictional, from a fictional provider. */
export function seedCertificatePdf(name: string, kind: CertificateKind, completedOn: string): Uint8Array {
  return fictionalPdf({
    title: `Heron Reach Homeowners' Association, Inc.: ${seedCertificateTitle(name, kind)}`,
    paragraphs: [
      kind === "education"
        ? `This certifies that ${name} completed the director education curriculum for homeowners' association directors.`
        : `This certifies that ${name} completed continuing education for homeowners' association directors.`,
      `Completed ${formatCalendarDate(completedOn)}.`,
      "Provider: a fictional education provider, for this demonstration.",
    ],
  });
}

/** A seed document's PDF, or its replacement's. */
export function seedDocumentPdf(document: Pick<SeedDocument, "title" | "paragraphs">): Uint8Array {
  return fictionalPdf({
    title: `Heron Reach Homeowners' Association, Inc.: ${document.title}`,
    paragraphs: document.paragraphs,
  });
}
