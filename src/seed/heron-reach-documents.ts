import type { UploadSection } from "@/lib/association-documents";
import { fictionalPdf } from "./pdf";

/**
 * Heron Reach's Association documents (D-154): short, watermarked, fictional
 * PDFs, tagged and with text, for sections a, b, c, d and h and for Other
 * documents. The articles, bylaws and declaration each carry their amendments,
 * recorded as amendments (D-087). The rules posted at launch are replaced after
 * it with the revised rules the Board adopted at R−200, so owners see them
 * "Updated". The general liability policy expires at R+20 (S5). Budgets,
 * financial reports, director certifications, Contracts and the retention rules
 * come with their own tickets; j and k are confirmed "None as of R−100".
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

/** When Dana uploads the founding documents and confirms j and k, before launch. */
export const HERON_REACH_DOCUMENTS_UPLOADED = -100;

/** A seed document's PDF, or its replacement's. */
export function seedDocumentPdf(document: Pick<SeedDocument, "title" | "paragraphs">): Uint8Array {
  return fictionalPdf({
    title: `Heron Reach Homeowners' Association, Inc.: ${document.title}`,
    paragraphs: document.paragraphs,
  });
}
