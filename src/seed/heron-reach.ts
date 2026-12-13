import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { TZDate } from "@date-fns/tz";

import {
  createAssociation,
  editAssociationRecord,
  launchSite,
  tickLaunchContracts,
  recordBudget,
  setHomepagePhoto,
} from "@/server/associations/commands";
import { formatCalendarDate } from "@/lib/format";
import { wordsFor } from "@/lib/words";
import { addDays, localDate } from "@/server/clock/calendar";
import type { FakeClock } from "@/server/clock/clock";
import { createCommandRunner, type Actor } from "@/server/commands/command";
import type { Database } from "@/server/db/database";
import { createFileStore, type FileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { REDACTION_CHECKLIST } from "@/lib/association-documents";
import {
  addAmendment,
  addAssociationDocument,
  addDirectorCertificate,
  addDirectorEntry,
  adoptRetentionRulesDraft,
  confirmNoneAsOf,
  publishToOwnerArea,
  replaceAssociationDocument,
  saveRetentionRulesDraft,
  tickCopyOrNotice,
  uploadUnsorted,
} from "@/server/association-documents/commands";
import { addCalendarDays, addCalendarYears } from "@/lib/calendar-date";
import { financialReportDueOn } from "@/server/associations/fiscal-year";
import { getLaunchChecklist } from "@/server/associations/launch-checklist";
import { makeReferralRequest } from "@/server/referrals/referral-requests";
import { attachScopeDocument, recordBid, type BidForm, type ScopeLineMarkInput } from "@/server/bid-requests/bids";
import { addCandidate, rebidContract, setCandidateOutcome } from "@/server/bid-requests/commands";
import { enterContract, publishContractDocument } from "@/server/contracts/commands";
import { writeComparisonNote } from "@/server/bid-requests/notes";
import {
  addAgendaItem,
  createNotice,
  editNotice,
  publishNotice,
  uploadNoticeAffidavit,
} from "@/server/notices/commands";
import { tickNoticeDuty } from "@/server/notices/duty-commands";
import { accessRequestStatement, submitAccessRequest } from "@/server/owner-area/access-requests";
import { acceptOwnerInvitation, inviteOwner, viewOwnerInvitation } from "@/server/owner-area/invitations";
import { suspendOwnerLogin } from "@/server/owner-area/logins";
import { acceptManagerInvitation, addFictionalManager, inviteManager } from "@/server/people/invitations";
import { retentionRulesDraft } from "@/server/retention/draft";
import { applyRosterUpload } from "@/server/roster/commands";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { addFictionalStaffMember } from "@/server/staff-console/logins";
import { recordReferralBid } from "@/server/staff-console/referral-bids";
import { makeReferral } from "@/server/staff-console/referrals";
import { getRoster, getRosterOwner } from "@/server/roster/queries";
import {
  fictionalEmail,
  HERON_REACH_DIRECTORS,
  heronReachRosterCsv,
  heronReachRosterRows,
  PAT_ALVAREZ,
  PAT_ALVAREZ_EMAIL,
  SANDPIPER_HOLDINGS,
  TWO_PARCEL_OWNERS,
} from "./heron-reach-roster";
import {
  copiesSentAfter,
  FISCAL_DOCUMENT_POSTED_AFTER,
  HERON_REACH_DOCUMENTS,
  HERON_REACH_DOCUMENTS_UPLOADED,
  HERON_REACH_NONE_SECTIONS,
  HERON_REACH_RULES_REPLACED,
  HERON_REACH_SEED_DIRECTORS,
  HERON_REACH_UNSORTED_FILE,
  heronReachFiscalDocuments,
  seedCertificatePdf,
  seedCertificateTitle,
  seedDocumentPdf,
  type SeedDirector,
  type SeedDocument,
} from "./heron-reach-documents";
import { fictionalPdf } from "./pdf";
import { DEMO_REFERRAL_TIMELINE, DEMO_VENDORS, seedDemoReferralSide } from "./heron-reach-vendors";
import {
  GULFLINE_CONTRACT_PARTY,
  HERON_REACH_CONTRACTS,
  seedContractFileName,
  seedContractPdf,
  type SeedContract,
} from "./heron-reach-contracts";

/**
 * The Heron Reach demo seed (D-148, D-153). It runs the app's own commands as
 * named actors with the clock fake set to each moment in the story, so every
 * record and audit entry is real. Every date is relative to the reset moment R
 * in US Eastern time; the fiscal year is the calendar year.
 *
 * The landscape Bid Request's Referrals are made, and Palmetto Edge's Bid
 * recorded, through the Staff Console as Morgan Reyes (D-153 to D-155).
 */

/**
 * A file the seed uploads, by its path from the project root. Not
 * `new URL(..., import.meta.url)`: inside the app, where a demo reset runs the
 * seed (D-157), the bundler turns that into a URL Node can't read. The reset's
 * pages ship these files through outputFileTracingIncludes in next.config.ts.
 */
function seedFile(name: string): string {
  return path.join(process.cwd(), "src", "seed", "files", name);
}

export const HERON_REACH_TIME_ZONE = "America/New_York";
export const HERON_REACH_SUBDOMAIN = "heronreach-demo";

/** The fictional Manager (D-150). She holds the Manager role but can never sign in. */
export const DANA_WHITFIELD: Actor = {
  kind: "manager",
  id: "6d0a3c55-1f7e-4c1e-9a52-0d1a1d5e0001",
  name: "Dana Whitfield",
};
export const DANA_WHITFIELD_EMAIL = "dana.whitfield@bayline.example.com";

/**
 * A real person's Manager login on the demo, for presenting it (D-150). They
 * enrol an authenticator at their first sign-in, like any Manager.
 */
export interface Presenter {
  name: string;
  email: string;
  password: string;
  camLicenceNumber?: string;
}

/**
 * The fictional Mercurius Staff member (D-152): a staff identity with no password
 * and sign-in disabled, so an actor only. Like every fictional address, hers is
 * at example.com (D-151), which no staff login can sign in with either.
 */
export const MORGAN_REYES: Actor = {
  kind: "staff",
  id: "6d0a3c55-1f7e-4c1e-9a52-0d1a1d5e0002",
  name: "Morgan Reyes",
};
export const MORGAN_REYES_EMAIL = "morgan.reyes@mercurius.example.com";

/** The President, the usual typed authorising director (D-153). */
export const MARJORIE_KEANE = "Marjorie Keane";

export const HERON_REACH = {
  legalName: "Heron Reach Homeowners' Association, Inc.",
  displayName: "Heron Reach",
  county: "Lee",
  /** The community's ZIP, which Dana gives on the Referral Request (D-103). */
  communityZip: "33913",
  declaredParcelCount: 120,
  budgetCents: 412_000_00,
  previousYearBudgetCents: 398_500_00,
  /** Y−2's budget: only in its posted document, not on the Association record. */
  twoYearsAgoBudgetCents: 385_000_00,
  firm: {
    firmName: "Bayline Community Management",
    firmAddress: "4100 Bayline Commons Drive, Suite 210\nFort Myers, FL 33912",
    firmPhone: "(239) 555-0142",
    firmEmail: "office@bayline.example.com",
  },
  homepageDescription:
    "Heron Reach is a community of 120 homes around two lakes in Lee County. " +
    "This website carries the Association's meeting notices and, for parcel owners, its official documents.",
  /** An illustration, not a photograph: Heron Reach is fictional. */
  homepagePhoto: {
    file: seedFile("heron-reach-homepage.jpg"),
    contentType: "image/jpeg",
    altText: "Illustration of a heron standing in the lake at sunrise, with homes and palms along the far shore.",
  },
} as const;

/** The story's milestones, in days from R. */
export const HERON_REACH_TIMELINE = {
  created: -120,
  recordKept: -119,
  /**
   * Dana uploads the founding documents, rules, insurance policies, budgets,
   * financial reports and four directors' certificates, confirms j and k as
   * none, and enters the five current Contracts (D-154).
   */
  documentsUploaded: HERON_REACH_DOCUMENTS_UPLOADED,
  /** The site launches, and Dana publishes what she uploaded. */
  launched: -90,
  /** The first owner is invited and accepts; one more each day after, ending before R−40. */
  firstOwnerLogin: -89,
  /** The day after launch, Dana publishes the annual Members' Meeting's Notice, 19 days ahead (D-155). */
  pastAnnualMeetingPublished: -89,
  /** Dana mails the notice, signs the affidavit of mailing and uploads it, and ticks the mailing done, the same day (L-15). */
  pastAnnualMeetingAffidavit: -86,
  pastAnnualMeeting: -70,
  /** The Board adopts the records retention rules from the app's draft; Dana records it and publishes them (D-090). */
  retentionRulesAdopted: -60,
  /** Dana posts the clubhouse rental form under Other documents. */
  clubhouseFormPosted: -42,
  /** The same day, Dana replaces the rules posted at launch with the revised rules adopted at R−200 (D-087). */
  rulesReplaced: HERON_REACH_RULES_REPLACED,
  /** The Board appoints Tasha Brooks, and Dana adds her entry, pending (D-154, S6). */
  tashaBrooksAppointed: -40,
  pastBoardMeetingPublished: -40,
  /** Dana corrects the room, posts the corrected Notice at the clubhouse and ticks the posting done. */
  pastBoardMeetingCorrected: -38,
  pastBoardMeeting: -35,
  /** The day after the past Board Meeting approves them, Dana posts the earlier meeting's minutes. */
  minutesPosted: -34,
  landscapeOpened: -30,
  /** Dana asks Mercurius to refer Vendors to the landscape re-bid, sharing its scope document. */
  landscapeReferralRequested: -28,
  /** Gulfline e-mails its "same price as last year" Bid, and Dana records it that day (D-155). */
  gulflineBidRecorded: -12,
  /** Morgan Reyes refers the two demo Vendors from the Staff Console (D-105, D-155). */
  landscapeReferred: -10,
  /** Sunrise Lawn Pros declines to bid, and Dana marks it declined. */
  sunriseDeclined: -8,
  /** Palmetto Edge e-mails its Bid with Mercurius copied, and Morgan records it from the Staff Console (D-108). */
  palmettoBidRecorded: -6,
  /** After a site walk, Palmetto Edge revises its Bid: Morgan records version 2, and Dana notes it (D-053). */
  palmettoBidRevised: -3,
  /** Dana suspends one fictional owner's login (D-153). */
  ownerLoginSuspended: -5,
  /** A tenant asks for Owner Area access on the website's form (D-153). */
  tenantAccessRequest: -3,
  /** An owner with no login yet asks on the form, matching the Roster cleanly (D-153). */
  ownerAccessRequest: -1,
  landscapeBidsDue: -1,
  nextBoardMeetingDrafted: -2,
  nextBoardMeeting: 7,
  /** Gulfline's landscape Contract ends (D-154); the new one is wanted the day after. */
  gulflineContractEnds: 60,
  landscapeDesiredStart: 61,
  /** Gulfline's insurance certificates renew in the spring. */
  gulflineInsuranceExpires: 150,
} as const;

/** Where and when the Board meets (D-155). */
export const HERON_REACH_BOARD_MEETINGS = {
  startTime: "18:30",
  place: "Heron Reach Clubhouse, 4410 Egret Run",
} as const;

/** Where and when the members meet for the annual meeting. */
export const HERON_REACH_ANNUAL_MEETING = {
  startTime: "19:00",
  place: "Heron Reach Clubhouse, 4410 Egret Run",
} as const;

/** The past annual Members' Meeting's agenda: a fictional, ordinary meeting with no documents. */
export const PAST_ANNUAL_MEETING_AGENDA = [
  { title: "Call to order and certification of a quorum" },
  { title: "Proof of notice of the meeting" },
  { title: "Approval of the minutes of the previous annual Members' Meeting" },
  { title: "President's report" },
  { title: "Treasurer's report" },
  { title: "Announcement of the election results" },
  { title: "Owner comments" },
  { title: "Adjournment" },
];

/** The signed affidavit of mailing (§ 720.306(5)): fictional, and never Published (D-092). */
export function annualMeetingAffidavit(mailedOn: string, meetingDate: string) {
  const mailed = formatCalendarDate(mailedOn);
  const meeting = formatCalendarDate(meetingDate);
  return {
    title: "Affidavit of mailing: notice of the annual meeting of members",
    fileName: "Affidavit of mailing - annual meeting.pdf",
    paragraphs: [
      `Heron Reach Homeowners' Association, Inc. Annual meeting of members, ${meeting}.`,
      `I, ${DANA_WHITFIELD.name}, Community Association Manager for the Association, state that on ${mailed} I mailed ` +
        "notice of the annual meeting of members, with its agenda, to each parcel owner at the address on the " +
        "Association's official records, at least 14 days before the meeting, under section 720.306(5), Florida Statutes.",
      `Signed: ${DANA_WHITFIELD.name}, ${mailed}.`,
      "Sworn to and subscribed before a notary public. Fictional: for demonstration only.",
    ],
  };
}

/** The past Board Meeting moved rooms after its Notice was published, so the Notice was corrected (D-155). */
export const PAST_BOARD_MEETING_CORRECTED_PLACE = "Heron Reach Clubhouse, Card Room, 4410 Egret Run";

/** The past Board Meeting's agenda: a fictional, ordinary meeting. */
const PAST_BOARD_MEETING_AGENDA = [
  { title: "Call to order" },
  { title: "Approval of the minutes of the previous Board Meeting" },
  { title: "Monthly financial statement" },
  {
    title: "Property and liability insurance renewal",
    description: "Review of the renewal quotes for the policies that expire next month.",
  },
  { title: "Owner comments" },
  { title: "Adjournment" },
];

/** A document the seed attaches to an Agenda Item, written as a fictional PDF. */
interface SeedAgendaDocument {
  title: string;
  paragraphs: string[];
}

/** An Agenda Item as the seed drafts it: plain business unless it says otherwise. */
interface SeedAgendaItem {
  title: string;
  description?: string;
  kind?: "bid_request";
  bidRequestId?: string;
  /** Attached with the Board Meeting default: the Board Packet only (D-080). */
  documents?: SeedAgendaDocument[];
}

/**
 * The draft Board Meeting's agenda at R+7 (D-155). Item 4 is the landscape Bid
 * Request, under its default title (D-076). The draft minutes of the past Board
 * Meeting and the monthly financial statement go in the Board Packet only, the
 * Board Meeting default (D-080).
 */
function nextBoardMeetingAgenda(
  pastMeetingDate: string,
  statementMonth: string,
  landscapeBidRequestId: string,
): SeedAgendaItem[] {
  const pastMeeting = formatCalendarDate(pastMeetingDate);
  return [
    { title: "Call to order" },
    {
      title: `Approval of the minutes of the ${pastMeeting} Board Meeting`,
      documents: [
        {
          title: `Draft minutes of the ${pastMeeting} Board Meeting`,
          paragraphs: [
            `Minutes of the Board of Directors meeting held ${pastMeeting} at the Heron Reach Clubhouse, Card Room.`,
            "Present: a quorum of the Board. The Community Association Manager attended.",
            "The minutes of the previous Board Meeting were approved as presented.",
            "The Board reviewed the monthly financial statement and the property and liability insurance renewal quotes.",
            "Draft for the Board's approval. Not yet adopted.",
          ],
        },
      ],
    },
    {
      title: "Monthly financial statement",
      documents: [
        {
          title: `Financial statement for ${statementMonth}`,
          paragraphs: [
            `Balance sheet and statement of revenues and expenses for ${statementMonth}, operating and reserve funds.`,
            "Prepared by the management company for the Board's review. Unaudited.",
          ],
        },
      ],
    },
    { title: "", kind: "bid_request", bidRequestId: landscapeBidRequestId },
    {
      title: "Lake and wetland maintenance contract: renewal discussion",
      description: "Whether to renew the Estero Aquatic contract or re-bid the work before it ends.",
    },
    { title: "Owner comments" },
    { title: "Adjournment" },
  ];
}

/** The calendar month before the one `date` is in, as "October 2026". */
function previousMonthName(date: string): string {
  const [year, month] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(year!, month! - 2, 1)),
  );
}

/**
 * The landscape Bid Request (D-008, D-155), with the Bid Comparison prototype's
 * scope description and 8 Scope Lines. Its title names the year the new contract
 * starts in.
 */
export const LANDSCAPE_BID_REQUEST = {
  title: (desiredStartYear: number) => `Common-area landscape maintenance, ${desiredStartYear}`,
  scope:
    "Weekly mowing, edging and blowing of all common areas (Apr–Oct; every two weeks Nov–Mar); shrub and hedge " +
    "trimming; palm trimming twice a year; fertilisation and pest control; monthly irrigation inspection; annual " +
    "mulch of all beds; debris removal.",
  scopeLines: [
    "Mowing, edging, blowing",
    "Shrub and hedge trimming",
    "Palm trimming (2×/yr)",
    "Fertilisation and pest control",
    "Irrigation inspection (monthly)",
    "Irrigation repairs",
    "Annual mulch",
    "Debris removal",
  ],
  competitiveBidsRequired: "yes",
} as const;

/** The scope document Dana attaches when she opens it (D-042): a short watermarked fictional PDF (D-154). */
export const LANDSCAPE_SCOPE_DOCUMENT = {
  title: "Landscape maintenance scope of work",
  file: seedFile("landscape-scope-of-work.pdf"),
} as const;

/**
 * Gulfline's "same price as last year" Bid, e-mailed and recorded at R−12 (D-155):
 * $58,800 a year billed monthly, 12 months, the Board may cancel on 30 days'
 * notice, and every Scope Line included but irrigation repairs at $65 an hour.
 */
export const GULFLINE_BID_FILE = seedFile("gulfline-landscape-bid.pdf");
export const GULFLINE_BID_EXTRA_COST = { scopeLine: "Irrigation repairs", note: "$65/hr" } as const;
export const GULFLINE_BID = {
  channel: "email",
  amountCents: 58_800_00,
  priceBasis: "per_year",
  termMonths: 12,
  thirtyDayCancellation: "yes",
  generalLiability: "on_file",
  workersComp: "on_file",
  priceTerms: "Same price as last year. Billed monthly at $4,900.",
  beyondScope: null,
  otherExclusions: null,
  licencesStated: null,
} as const;

/**
 * Dana's note on Gulfline's Bid, written when she records it (D-053). The overall
 * note is left empty for the presenter to write.
 */
export const DANA_GULFLINE_NOTE =
  "Incumbent since 2023, with few owner complaints this year. Irrigation repairs are billed on top at $65/hr, " +
  "as they are now.";

/**
 * Palmetto Edge's Bid, e-mailed with Mercurius copied, which Morgan records from
 * the Staff Console (D-108, D-155). Version 1 at R−6: $56,900 a year for 12
 * months, every Scope Line included but irrigation repairs at extra cost.
 * Version 2 at R−3, after a site walk: $54,200 a year fixed for 24 months, ended
 * on 60 days' notice, with annual mulch priced separately too. Each is a
 * watermarked fictional PDF (D-154), naming cover on file through R+300.
 */
export const PALMETTO_BID_V1 = {
  channel: "email",
  amountCents: 56_900_00,
  priceBasis: "per_year",
  termMonths: 12,
  thirtyDayCancellation: "yes",
  generalLiability: "on_file",
  workersComp: "on_file",
  priceTerms: "Billed monthly.",
  beyondScope: null,
  otherExclusions: null,
  licencesStated: "Florida certified pest control operator; irrigation contractor licence.",
  extraCost: { "Irrigation repairs": "$60/hr" } as Readonly<Record<string, string>>,
} as const;
export const PALMETTO_BID_V2 = {
  ...PALMETTO_BID_V1,
  amountCents: 54_200_00,
  termMonths: 24,
  thirtyDayCancellation: "no",
  priceTerms: "Fixed at $54,200 a year for 24 months. Either party may end it on 60 days' notice.",
  extraCost: { "Irrigation repairs": "$60/hr", "Annual mulch": "$48 per cubic yard installed" } as Readonly<
    Record<string, string>
  >,
  reason: "Revised after site walk; mulch priced separately",
} as const;

/** Dana's note on Palmetto Edge's Bid, written once version 2 is in (D-053, D-155). */
export const DANA_PALMETTO_NOTE =
  "Referred by Mercurius. Version 2 came after a site walk: lower, and fixed for two years, but mulch is now " +
  "billed on top, and the Board would need to give 60 days' notice to end it.";

/** A fictional Bid from Palmetto Edge, as e-mailed (D-154). */
function palmettoBidPdf(version: 1 | 2): Uint8Array {
  const bid = version === 1 ? PALMETTO_BID_V1 : PALMETTO_BID_V2;
  const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US")}`;
  return fictionalPdf({
    title: `Palmetto Edge Landscaping Inc.: landscape maintenance proposal${version === 2 ? " (revised)" : ""}`,
    paragraphs: [
      `For Heron Reach Homeowners' Association, Inc.: common-area landscape maintenance for ${dollars(bid.amountCents)} ` +
        `a year over ${bid.termMonths} months. ${bid.priceTerms}`,
      "Included: mowing, edging and blowing; shrub and hedge trimming; palm trimming twice a year; fertilisation and " +
        "pest control; monthly irrigation inspection; debris removal" +
        (version === 1 ? "; annual mulch." : "."),
      `Priced separately: ${Object.entries(bid.extraCost)
        .map(([line, price]) => `${line.toLowerCase()} at ${price}`)
        .join("; ")}.`,
      `General liability and workers' compensation certificates attached. ${bid.licencesStated}`,
    ],
  });
}

/**
 * The Candidates Dana adds once it is open (D-155). Gulfline, the Incumbent,
 * comes with the re-bid of its Contract; referred ones come with the Referral side.
 */
export const LANDSCAPE_CANDIDATES = [
  {
    source: "manager",
    businessName: "Caloosa Turf & Tree Co.",
    contactName: "Rosa Delgado",
    email: "estimates@caloosaturf.example.com",
    phone: "(239) 555-0186",
  },
  {
    source: "manager",
    businessName: "Big Cypress Grounds",
    contactName: "Wade Tillman",
    email: "office@bigcypressgrounds.example.com",
    phone: "(239) 555-0137",
  },
] as const;

/**
 * What Morgan confirms on Marketplace for each demo Vendor she refers (D-105):
 * active, all nine checklist items current, and licence and insurance running well
 * past the desired start, in days from R.
 */
export const DEMO_REFERRAL_CHECK = { licenceExpires: 300, insuranceExpires: 300 } as const;

/** Gulfline's contact, which Dana gives when she re-bids its Contract and it becomes the Incumbent. */
export const GULFLINE_CONTACT = {
  contactName: "Terry Okafor",
  email: "accounts@gulflinegrounds.example.com",
  phone: "(239) 555-0164",
} as const;

/** R shifted by whole days in US Eastern time, keeping its wall-clock time. */
export function relativeToR(resetMoment: Date, days: number): Date {
  return addDays(resetMoment, days, HERON_REACH_TIME_ZONE);
}

export async function seedHeronReach({
  database,
  clock,
  resetMoment,
  subdomain = HERON_REACH_SUBDOMAIN,
  presenter,
  patAlvarezPassword = randomBytes(24).toString("base64url"),
  files = createFileStore(),
  onCreated,
}: {
  database: Database;
  clock: FakeClock;
  resetMoment: Date;
  /** Where the seed's files go: the configured Storage unless given. */
  files?: FileStore;
  /** Further demo Associations each take their own subdomain (D-150). */
  subdomain?: string;
  presenter?: Presenter;
  /**
   * Pat Alvarez's password, held by Mercurius (D-150). Without one, Pat's login
   * gets a random password nobody knows.
   */
  patAlvarezPassword?: string;
  /**
   * Told the Association's id as soon as it exists, so a demo reset can archive
   * a seed that fails partway (D-157).
   */
  onCreated?: (associationId: string) => void;
}): Promise<{ associationId: string; presenterId: string | null }> {
  // The seed e-mails nobody: every message it sends stays in memory, and its
  // copy is kept like any other (D-151).
  const mailer = new MemoryTransport();
  const run = createCommandRunner({ database, clock, mailer, files });
  const at = (days: number) => clock.set(relativeToR(resetMoment, days));
  const year = new TZDate(resetMoment, HERON_REACH_TIME_ZONE).getFullYear();

  // Mercurius's side, shared by every demo (D-152): the Demonstration terms and
  // the two demo Vendors that accepted them, made only the first time the seed runs.
  at(DEMO_REFERRAL_TIMELINE.termsPublished);
  await addFictionalStaffMember(database, { ...MORGAN_REYES, email: MORGAN_REYES_EMAIL }, clock.now());
  await seedDemoReferralSide({ database, files, resetMoment, staffId: MORGAN_REYES.id });

  at(HERON_REACH_TIMELINE.created);
  const { associationId } = await run(createAssociation, MORGAN_REYES, {
    legalName: HERON_REACH.legalName,
    county: HERON_REACH.county,
    subdomain,
    demo: true,
    governingChapter: "720",
  });
  onCreated?.(associationId);

  await run(addFictionalManager, MORGAN_REYES, {
    associationId,
    personId: DANA_WHITFIELD.id,
    name: DANA_WHITFIELD.name,
    email: DANA_WHITFIELD_EMAIL,
  });

  at(HERON_REACH_TIMELINE.recordKept);
  await run(editAssociationRecord, DANA_WHITFIELD, {
    associationId,
    changes: {
      displayName: HERON_REACH.displayName,
      timeZone: HERON_REACH_TIME_ZONE,
      fiscalYearStartMonth: 1,
      declaredParcelCount: HERON_REACH.declaredParcelCount,
      ...HERON_REACH.firm,
      homepageDescription: HERON_REACH.homepageDescription,
      membersMeetingNoticeDays: 14,
      membersMeetingBylawsOwnRule: false,
      boardMeetingBylawsOwnRule: false,
      websiteNoticeRuleAdoptedOn: null,
      financialReportBylawsDate: null,
      longerRetentionYears: null,
    },
  });
  // Uploaded the way the browser does it: to a one-time address, then kept.
  const upload = await files.beginUpload(associationId);
  await putUpload(upload.url, await readFile(HERON_REACH.homepagePhoto.file), HERON_REACH.homepagePhoto.contentType);
  await run(setHomepagePhoto, DANA_WHITFIELD, {
    associationId,
    uploadId: upload.uploadId,
    altText: HERON_REACH.homepagePhoto.altText,
  });
  await run(recordBudget, DANA_WHITFIELD, {
    associationId,
    fiscalYear: year - 1,
    amountCents: HERON_REACH.previousYearBudgetCents,
  });
  await run(recordBudget, DANA_WHITFIELD, {
    associationId,
    fiscalYear: year,
    amountCents: HERON_REACH.budgetCents,
  });
  // The Roster, uploaded as a CSV: 120 Parcels, matching the declared count (D-070).
  await run(applyRosterUpload, DANA_WHITFIELD, { associationId, csv: heronReachRosterCsv() });

  // Association documents (D-154): the founding documents, rules, insurance
  // policies, budgets, financial reports and director certificates uploaded
  // before launch, with j and k confirmed as none.
  const calendarDay = (days: number) => localDate(relativeToR(resetMoment, days), HERON_REACH_TIME_ZONE);
  const today = calendarDay(0);
  const daysFromR = (date: string) => Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  // Budgets for Y−2 to Y, and each financial report whose 90-day date has passed
  // by R. Nothing is posted early: one Dana couldn't have had by R−100 goes up
  // on its own day after launch, and one that doesn't exist by R isn't seeded.
  const fiscalDocuments = heronReachFiscalDocuments(year, [
    { fiscalYear: year - 2, amountCents: HERON_REACH.twoYearsAgoBudgetCents },
    { fiscalYear: year - 1, amountCents: HERON_REACH.previousYearBudgetCents },
    { fiscalYear: year, amountCents: HERON_REACH.budgetCents },
  ])
    .filter((document) => document.section !== "financial_reports" || financialReportDueOn(document.fiscalYear!, 1, null) < today)
    .map((document): SeedDocument => {
      const arrives = daysFromR(document.date as string) + FISCAL_DOCUMENT_POSTED_AFTER;
      const posted =
        arrives <= HERON_REACH_TIMELINE.documentsUploaded
          ? HERON_REACH_TIMELINE.launched
          : Math.max(arrives, HERON_REACH_TIMELINE.launched + 1);
      return { ...document, posted };
    })
    .filter((document) => document.posted <= 0);
  const seedDocuments = [...HERON_REACH_DOCUMENTS, ...fiscalDocuments];

  // Each document's id by its title, so an amendment can be filed under its base.
  // An amendment, budget or report also has its copies or notice ticked done (D-097).
  const documentIds = new Map<string, string>();
  const uploadDocument = async (document: SeedDocument) => {
    const baseDocumentId = document.amends === undefined ? undefined : documentIds.get(document.amends);
    const documentId = await addSeedDocument(run, files, associationId, document, calendarDay, baseDocumentId);
    documentIds.set(document.title, documentId);
    if (document.amends !== undefined || document.fiscalYear !== undefined) {
      const date = typeof document.date === "number" ? calendarDay(document.date) : document.date;
      await run(tickCopyOrNotice, DANA_WHITFIELD, {
        associationId,
        documentId,
        doneOn: addCalendarDays(date, copiesSentAfter(document)),
      });
    }
    return documentId;
  };
  const addDirector = (director: SeedDirector) => addSeedDirector(run, files, associationId, director, calendarDay);

  at(HERON_REACH_TIMELINE.documentsUploaded);
  const foundingDocuments = seedDocuments.filter((document) => document.posted === HERON_REACH_TIMELINE.launched);
  const foundingIds: string[] = [];
  for (const document of foundingDocuments) foundingIds.push(await uploadDocument(document));
  for (const director of HERON_REACH_SEED_DIRECTORS.filter((d) => d.tookOffice <= HERON_REACH_TIMELINE.documentsUploaded)) {
    foundingIds.push(...(await addDirector(director)));
  }
  for (const section of HERON_REACH_NONE_SECTIONS) await run(confirmNoneAsOf, DANA_WHITFIELD, { associationId, section });
  // The current Contracts, entered one at a time (D-099, D-154).
  const contractIds = new Map<string, string>();
  for (const contract of HERON_REACH_CONTRACTS) {
    contractIds.set(contract.party, await enterSeedContract(run, files, associationId, contract, calendarDay));
  }
  // One file brought across is left unsorted (D-141, D-154: S11).
  const scan = await files.beginUpload(associationId);
  await putUpload(scan.url, fictionalPdf({
      title: HERON_REACH_UNSORTED_FILE.title,
      paragraphs: [...HERON_REACH_UNSORTED_FILE.paragraphs],
      text: false,
      tagged: false,
    }), "application/pdf");
  await run(uploadUnsorted, DANA_WHITFIELD, {
    associationId,
    files: [{ uploadId: scan.uploadId, fileName: HERON_REACH_UNSORTED_FILE.fileName }],
  });

  // On launch day Dana ticks the contracts line, and the launch checklist is
  // complete, L1 included (D-153). Nothing she uploaded is Published yet.
  at(HERON_REACH_TIMELINE.launched);
  await run(tickLaunchContracts, DANA_WHITFIELD, { associationId });
  const checklist = await getLaunchChecklist(database, associationId, clock.now());
  if (checklist?.gaps !== 0) {
    throw new Error(`Heron Reach should launch with its checklist complete, but ${checklist?.gaps} lines are open.`);
  }
  await run(launchSite, DANA_WHITFIELD, {
    associationId,
    authorisingDirector: MARJORIE_KEANE,
    previousWebsite: { kind: "none" },
  });
  for (const documentId of foundingIds) await publishSeedDocument(run, associationId, documentId);
  for (const contract of HERON_REACH_CONTRACTS.filter((c) => c.published)) {
    await run(publishContractDocument, DANA_WHITFIELD, {
      associationId,
      contractId: contractIds.get(contract.party)!,
      authorisingDirector: MARJORIE_KEANE,
      redactionConfirmed: REDACTION_CHECKLIST,
    });
  }

  // The Board adopts the retention rules from the app's draft, unedited. Dana
  // saves the draft, records the adoption and publishes the rules (D-090).
  const adoptRetentionRules = async () => {
    const { draftId } = await run(saveRetentionRulesDraft, DANA_WHITFIELD, {
      associationId,
      body: retentionRulesDraft({ associationName: HERON_REACH.legalName, longerRetentionYears: null, words: wordsFor("720") }),
    });
    const { documentId } = await run(adoptRetentionRulesDraft, DANA_WHITFIELD, {
      associationId,
      draftId,
      adoptedOn: calendarDay(HERON_REACH_TIMELINE.retentionRulesAdopted),
      adoptionDirector: MARJORIE_KEANE,
    });
    await publishSeedDocument(run, associationId, documentId);
  };

  // The past annual Members' Meeting (D-155): published the day after launch, 19
  // days ahead, so on time, with its affidavit of mailing uploaded a few days later.
  const annualMeetingDate = calendarDay(HERON_REACH_TIMELINE.pastAnnualMeeting);
  let annualMeeting = "";
  const publishAnnualMeeting = async () => {
    ({ noticeId: annualMeeting } = await run(createNotice, DANA_WHITFIELD, {
      associationId,
      meetingType: "members_meeting",
      details: {
        meetingKind: "annual",
        meetingDate: annualMeetingDate,
        ...HERON_REACH_ANNUAL_MEETING,
        authorisingDirector: MARJORIE_KEANE,
      },
    }));
    for (const item of PAST_ANNUAL_MEETING_AGENDA) {
      await run(addAgendaItem, DANA_WHITFIELD, { associationId, noticeId: annualMeeting, ...item });
    }
    await run(publishNotice, DANA_WHITFIELD, { associationId, noticeId: annualMeeting });
  };
  const uploadAnnualMeetingAffidavit = async () => {
    const affidavit = annualMeetingAffidavit(calendarDay(HERON_REACH_TIMELINE.pastAnnualMeetingAffidavit), annualMeetingDate);
    const upload = await files.beginUpload(associationId);
    await putUpload(upload.url, fictionalPdf(affidavit), "application/pdf");
    await run(uploadNoticeAffidavit, DANA_WHITFIELD, {
      associationId,
      noticeId: annualMeeting,
      uploadId: upload.uploadId,
      fileName: affidavit.fileName,
    });
    // The mailing was the actual notice: Dana ticks it done the day she mailed it (D-079, L-14).
    await run(tickNoticeDuty, DANA_WHITFIELD, {
      associationId,
      noticeId: annualMeeting,
      duty: "actual_notice",
      doneOn: calendarDay(HERON_REACH_TIMELINE.pastAnnualMeetingAffidavit),
    });
  };

  // From here the story moves forward day by day. Each step first does what is
  // due by then, each on its own day, so time never runs backwards: a seed
  // document posted, the retention rules adopted, or the annual meeting's Notice
  // published and its affidavit uploaded.
  const due = [
    ...seedDocuments
      .filter((document) => document.posted > HERON_REACH_TIMELINE.launched)
      .map((document) => ({
        day: document.posted,
        step: async () => publishSeedDocument(run, associationId, await uploadDocument(document)),
      })),
    { day: HERON_REACH_TIMELINE.retentionRulesAdopted, step: adoptRetentionRules },
    { day: HERON_REACH_TIMELINE.pastAnnualMeetingPublished, step: publishAnnualMeeting },
    { day: HERON_REACH_TIMELINE.pastAnnualMeetingAffidavit, step: uploadAnnualMeetingAffidavit },
  ].toSorted((a, b) => a.day - b.day);
  const postDue = async (through: number) => {
    while (due.length > 0 && due[0]!.day <= through) {
      const { day, step } = due.shift()!;
      at(day);
      await step();
    }
  };
  const advance = async (days: number) => {
    await postDue(days);
    at(days);
  };

  // Owner Area logins (D-150, D-153): Pat Alvarez, who can sign in, and fictional
  // owners who can't, each invited by Dana and accepted, one a day.
  const owners = await heronReachOwnerLogins(database, associationId);
  const ownerLogins: string[] = [];
  for (const [index, owner] of owners.entries()) {
    await advance(HERON_REACH_TIMELINE.firstOwnerLogin + index);
    const { token } = await run(inviteOwner, DANA_WHITFIELD, {
      associationId,
      person: owner.person,
      email: owner.email,
    });
    // Another demo copy reuses the logins the first one made (D-150): one Pat
    // Alvarez, with access in every demo, keeping the password set first.
    const invitation = (await viewOwnerInvitation(database, associationId, token, clock.now()))!;
    const existing = invitation.existingLoginId;
    const { personId } = await run(acceptOwnerInvitation, { kind: "person", id: existing ?? randomUUID(), name: owner.name }, {
      associationId,
      token,
      statement: invitation.statement,
      newLogin: existing
        ? undefined
        : owner.name === PAT_ALVAREZ
          ? { kind: "password", password: patAlvarezPassword }
          : { kind: "fictional" },
    });
    ownerLogins.push(personId);
  }

  // The clubhouse rental form, posted under Other documents.
  await advance(HERON_REACH_TIMELINE.clubhouseFormPosted);

  // The rules posted at launch were the old ones: Dana replaces them with the
  // revised rules the Board adopted at R−200, and owners see them "Updated".
  await advance(HERON_REACH_TIMELINE.rulesReplaced);
  for (const document of HERON_REACH_DOCUMENTS) {
    if (document.replacement?.replaced !== HERON_REACH_TIMELINE.rulesReplaced) continue;
    const documentId = documentIds.get(document.title)!;
    await replaceSeedDocument(run, files, associationId, documentId, document, calendarDay);
    await publishSeedDocument(run, associationId, documentId);
  }

  // The past Board Meeting, published on time, then corrected for a room change,
  // still on time (D-155): "Corrected" and the earlier version show.
  const pastMeetingDate = calendarDay(HERON_REACH_TIMELINE.pastBoardMeeting);

  // Tasha Brooks is appointed to the Board: Dana adds her entry, pending (S6).
  await advance(HERON_REACH_TIMELINE.tashaBrooksAppointed);
  for (const director of HERON_REACH_SEED_DIRECTORS.filter((d) => d.tookOffice > HERON_REACH_TIMELINE.documentsUploaded)) {
    if (director.tookOffice !== HERON_REACH_TIMELINE.tashaBrooksAppointed) throw new Error(`${director.name} has no day in the story.`);
    await addDirector(director);
  }

  await advance(HERON_REACH_TIMELINE.pastBoardMeetingPublished);
  const past = await draftBoardMeeting(run, associationId, pastMeetingDate, PAST_BOARD_MEETING_AGENDA, files);
  await run(publishNotice, DANA_WHITFIELD, { associationId, noticeId: past });
  await advance(HERON_REACH_TIMELINE.pastBoardMeetingCorrected);
  await run(editNotice, DANA_WHITFIELD, {
    associationId,
    noticeId: past,
    changes: { place: PAST_BOARD_MEETING_CORRECTED_PLACE },
  });
  await run(publishNotice, DANA_WHITFIELD, { associationId, noticeId: past });
  // Dana posts the corrected Notice at the clubhouse that day and ticks it done (D-079, L-5).
  await run(tickNoticeDuty, DANA_WHITFIELD, {
    associationId,
    noticeId: past,
    duty: "board_posting",
    doneOn: calendarDay(HERON_REACH_TIMELINE.pastBoardMeetingCorrected),
  });

  // The earlier meeting's minutes, approved at the past Board Meeting, posted the day after.
  await advance(HERON_REACH_TIMELINE.minutesPosted);

  // The landscape re-bid of Gulfline's Contract, opened a month before R with
  // bids due the day before it (D-049, D-155). Gulfline becomes the Incumbent.
  await advance(HERON_REACH_TIMELINE.landscapeOpened);
  const desiredStart = calendarDay(HERON_REACH_TIMELINE.landscapeDesiredStart);
  const { bidRequestId, scopeLineIds, incumbentCandidateId } = await run(rebidContract, DANA_WHITFIELD, {
    associationId,
    contractId: contractIds.get(GULFLINE_CONTRACT_PARTY)!,
    incumbent: GULFLINE_CONTACT,
    title: LANDSCAPE_BID_REQUEST.title(Number(desiredStart.slice(0, 4))),
    scope: LANDSCAPE_BID_REQUEST.scope,
    scopeLines: [...LANDSCAPE_BID_REQUEST.scopeLines],
    bidDueOn: calendarDay(HERON_REACH_TIMELINE.landscapeBidsDue),
    desiredStartOn: desiredStart,
    incumbentContractEndsOn: calendarDay(HERON_REACH_TIMELINE.gulflineContractEnds),
    competitiveBidsRequired: LANDSCAPE_BID_REQUEST.competitiveBidsRequired,
  });
  const scopeDocument = await files.beginUpload(associationId);
  await putUpload(scopeDocument.url, await readFile(LANDSCAPE_SCOPE_DOCUMENT.file), "application/pdf");
  const { documentId: scopeDocumentId } = await run(attachScopeDocument, DANA_WHITFIELD, {
    associationId,
    bidRequestId,
    uploadId: scopeDocument.uploadId,
    title: LANDSCAPE_SCOPE_DOCUMENT.title,
  });
  const candidateIds = new Map<string, string>([[GULFLINE_CONTRACT_PARTY, incumbentCandidateId]]);
  for (const candidate of LANDSCAPE_CANDIDATES) {
    const { candidateId } = await run(addCandidate, DANA_WHITFIELD, { associationId, bidRequestId, ...candidate });
    candidateIds.set(candidate.businessName, candidateId);
  }

  // Dana asks Mercurius to refer Vendors, sharing the scope document (D-102,
  // D-103). Its alert to the staff address is kept unsent (D-151).
  await advance(HERON_REACH_TIMELINE.landscapeReferralRequested);
  const { referralRequestId } = await run(makeReferralRequest, DANA_WHITFIELD, {
    associationId,
    bidRequestId,
    communityZip: HERON_REACH.communityZip,
    sharedDocumentIds: [scopeDocumentId],
  });

  // Gulfline's Bid, e-mailed and recorded the same day, with its original PDF.
  await advance(HERON_REACH_TIMELINE.gulflineBidRecorded);
  const gulflineBid = await files.beginUpload(associationId);
  await putUpload(gulflineBid.url, await readFile(GULFLINE_BID_FILE), "application/pdf");
  await run(recordBid, DANA_WHITFIELD, {
    associationId,
    bidRequestId,
    candidateId: candidateIds.get("Gulfline Grounds LLC")!,
    uploadId: gulflineBid.uploadId,
    ...GULFLINE_BID,
    receivedOn: calendarDay(HERON_REACH_TIMELINE.gulflineBidRecorded),
    startOn: desiredStart,
    generalLiabilityExpiresOn: calendarDay(HERON_REACH_TIMELINE.gulflineInsuranceExpires),
    workersCompExpiresOn: calendarDay(HERON_REACH_TIMELINE.gulflineInsuranceExpires),
    scopeLines: LANDSCAPE_BID_REQUEST.scopeLines.map(
      (description, index): ScopeLineMarkInput =>
        description === GULFLINE_BID_EXTRA_COST.scopeLine
          ? { scopeLineId: scopeLineIds[index]!, mark: "extra_cost", note: GULFLINE_BID_EXTRA_COST.note }
          : { scopeLineId: scopeLineIds[index]!, mark: "included" },
    ),
  });
  await run(writeComparisonNote, DANA_WHITFIELD, {
    associationId,
    bidRequestId,
    candidateId: candidateIds.get("Gulfline Grounds LLC")!,
    note: DANA_GULFLINE_NOTE,
  });

  // Morgan refers the two demo Vendors from the Staff Console, the real path, as
  // herself (D-105, D-152). Each becomes a Candidate, and its introduction e-mail
  // is kept marked "Not sent: demonstration" (D-107, D-151).
  await advance(HERON_REACH_TIMELINE.landscapeReferred);
  const staffDatabase = createStaffConsoleDatabase();
  try {
    const vendorIds = await staffDatabase.transaction((tx) =>
      tx
        .selectFrom("mercurius.vendor")
        .select(["id", "marketplaceId"])
        .where("demo", "=", true)
        .where("marketplaceId", "in", DEMO_VENDORS.map((vendor) => vendor.marketplaceId))
        .execute(),
    );
    for (const vendor of DEMO_VENDORS) {
      const { candidateId } = await makeReferral({ database: staffDatabase, clock, mailer }, MORGAN_REYES, referralRequestId, {
        vendorId: vendorIds.find((row) => row.marketplaceId === vendor.marketplaceId)!.id,
        marketplaceActive: true,
        checklistCurrent: true,
        licenceExpiresOn: calendarDay(DEMO_REFERRAL_CHECK.licenceExpires),
        insuranceExpiresOn: calendarDay(DEMO_REFERRAL_CHECK.insuranceExpires),
      });
      candidateIds.set(vendor.businessName, candidateId);
    }
  } finally {
    await staffDatabase.close();
  }

  // Sunrise declines to bid, with the reason it gave (D-155, D-242).
  await advance(HERON_REACH_TIMELINE.sunriseDeclined);
  await run(setCandidateOutcome, DANA_WHITFIELD, {
    associationId,
    bidRequestId,
    candidateId: candidateIds.get(DEMO_VENDORS[1]!.businessName)!,
    outcome: "declined",
    reason: "Fully booked for next year",
  });

  // Palmetto Edge's Bid, e-mailed with Mercurius copied: Morgan records it from
  // the Staff Console, the real path (D-108), then its revision. The Manager sees
  // each version entered by Morgan; Dana notes it once version 2 is in.
  const palmetto = candidateIds.get(DEMO_VENDORS[0]!.businessName)!;
  const palmettoBid = async (version: 1 | 2, day: number): Promise<BidForm> => {
    const { extraCost, ...bid } = version === 1 ? PALMETTO_BID_V1 : PALMETTO_BID_V2;
    const upload = await files.beginUpload(associationId);
    await putUpload(upload.url, palmettoBidPdf(version), "application/pdf");
    return {
      ...bid,
      uploadId: upload.uploadId,
      receivedOn: calendarDay(day),
      startOn: desiredStart,
      generalLiabilityExpiresOn: calendarDay(DEMO_REFERRAL_CHECK.insuranceExpires),
      workersCompExpiresOn: calendarDay(DEMO_REFERRAL_CHECK.insuranceExpires),
      scopeLines: LANDSCAPE_BID_REQUEST.scopeLines.map(
        (description, index): ScopeLineMarkInput =>
          extraCost[description]
            ? { scopeLineId: scopeLineIds[index]!, mark: "extra_cost", note: extraCost[description] }
            : { scopeLineId: scopeLineIds[index]!, mark: "included" },
      ),
    };
  };
  const bidDatabase = createStaffConsoleDatabase();
  try {
    const staffSide = { database: bidDatabase, clock, files };
    await advance(HERON_REACH_TIMELINE.palmettoBidRecorded);
    await recordReferralBid(
      staffSide,
      MORGAN_REYES,
      referralRequestId,
      palmetto,
      await palmettoBid(1, HERON_REACH_TIMELINE.palmettoBidRecorded),
    );
    await advance(HERON_REACH_TIMELINE.palmettoBidRevised);
    await recordReferralBid(
      staffSide,
      MORGAN_REYES,
      referralRequestId,
      palmetto,
      await palmettoBid(2, HERON_REACH_TIMELINE.palmettoBidRevised),
    );
  } finally {
    await bidDatabase.close();
  }
  await run(writeComparisonNote, DANA_WHITFIELD, {
    associationId,
    bidRequestId,
    candidateId: palmetto,
    note: DANA_PALMETTO_NOTE,
  });

  // One login suspended (D-153): the last owner to accept, a fictional one.
  await advance(HERON_REACH_TIMELINE.ownerLoginSuspended);
  await run(suspendOwnerLogin, DANA_WHITFIELD, {
    associationId,
    personId: ownerLogins.at(-1)!,
    reason: HERON_REACH_SUSPENSION_REASON,
  });

  // Two waiting Access Requests from the website's form (D-153): a tenant, then
  // an owner who matches the Roster cleanly. Their receipts are kept unsent (D-151).
  const requests = heronReachAccessRequests();
  await advance(HERON_REACH_TIMELINE.tenantAccessRequest);
  await askOnTheForm(run, associationId, requests.tenant);

  // The next Board Meeting, a draft waiting to be published (N1).
  await advance(HERON_REACH_TIMELINE.nextBoardMeetingDrafted);
  await draftBoardMeeting(
    run,
    associationId,
    calendarDay(HERON_REACH_TIMELINE.nextBoardMeeting),
    nextBoardMeetingAgenda(pastMeetingDate, previousMonthName(calendarDay(0)), bidRequestId),
    files,
  );

  await advance(HERON_REACH_TIMELINE.ownerAccessRequest);
  await askOnTheForm(run, associationId, requests.owner);
  await postDue(0);

  let presenterId: string | null = null;
  if (presenter) {
    clock.set(resetMoment);
    presenterId = await addPresenter(run, mailer, associationId, presenter);
  }

  return { associationId, presenterId };
}

/** Why Dana suspended the one suspended login (D-153). */
export const HERON_REACH_SUSPENSION_REASON =
  "The tenant at this Parcel says the owner gave them the login. Suspended until the owner calls the office.";

/** How many directors, and other owners, have fictional Owner Area logins (D-153: about 45 in all). */
export const HERON_REACH_FICTIONAL_OWNER_LOGINS = { directors: 3, others: 42 } as const;

/** Owners who aren't directors, Pat Alvarez or the LLC, in Roster order: the first ones get logins. */
function otherOwnersInRosterOrder(): string[] {
  const skipped = new Set<string>([...HERON_REACH_DIRECTORS, PAT_ALVAREZ, SANDPIPER_HOLDINGS.name]);
  return [...new Set(heronReachRosterRows().map((row) => row.ownerName))].filter((name) => !skipped.has(name));
}

export interface SeedAccessRequest {
  name: string;
  /** As typed on the form: the street only. */
  propertyAddress: string;
  email: string;
}

/**
 * The two waiting Access Requests (D-153): the next owner in Roster order after
 * those with logins, at their own Parcel; and a tenant at the Parcel one of the
 * two-Parcel owners lets.
 */
export function heronReachAccessRequests(): { owner: SeedAccessRequest; tenant: SeedAccessRequest } {
  const rows = heronReachRosterRows();
  const street = (address: string) => address.split(",")[0]!;
  const ownerName = otherOwnersInRosterOrder()[HERON_REACH_FICTIONAL_OWNER_LOGINS.others - 1]!;
  const ownersParcel = rows.find((row) => row.ownerName === ownerName)!;
  const letParcel = rows.filter((row) => row.ownerName === TWO_PARCEL_OWNERS[0]).at(-1)!;
  return {
    owner: { name: ownerName, propertyAddress: street(ownersParcel.propertyAddress), email: fictionalEmail(ownerName) },
    tenant: { name: "Jordan Pike", propertyAddress: street(letParcel.propertyAddress), email: fictionalEmail("Jordan Pike") },
  };
}

/** Someone asks on the website's form, as the form does once its human check has passed. */
async function askOnTheForm(run: ReturnType<typeof createCommandRunner>, associationId: string, request: SeedAccessRequest) {
  await run(submitAccessRequest, { kind: "person", id: randomUUID(), name: request.name }, {
    associationId,
    ...request,
    statement: accessRequestStatement(HERON_REACH.displayName, wordsFor("720")),
  });
}

/**
 * Who has an Owner Area login, in the order they accepted: three directors, Pat
 * Alvarez, Sandpiper's representative, then owners in Roster order, joint and
 * two-Parcel owners among them. Each uses their example.com address.
 */
async function heronReachOwnerLogins(database: Database, associationId: string) {
  const roster = await getRoster(database, associationId);
  const ids = new Map(roster.owners.map((owner) => [owner.name, owner.id]));
  const sandpiper = await getRosterOwner(database, associationId, ids.get(SANDPIPER_HOLDINGS.name)!);
  const directors = HERON_REACH_DIRECTORS.slice(0, HERON_REACH_FICTIONAL_OWNER_LOGINS.directors);
  const others = otherOwnersInRosterOrder().slice(0, HERON_REACH_FICTIONAL_OWNER_LOGINS.others - 1);

  const byOwner = (name: string) => ({ name, email: fictionalEmail(name), person: { ownerId: ids.get(name)! } });
  return [
    ...directors.map(byOwner),
    { ...byOwner(PAT_ALVAREZ), email: PAT_ALVAREZ_EMAIL },
    {
      name: SANDPIPER_HOLDINGS.representative,
      email: fictionalEmail(SANDPIPER_HOLDINGS.representative),
      person: { representativeId: sandpiper!.representatives[0]!.id },
    },
    ...others.map(byOwner),
  ];
}

/**
 * Dana uploads a seed document, its posted copy a watermarked fictional PDF with
 * no separate original: an amendment under its base document, any other
 * document into its section, a policy with its expiry date.
 */
/** Dana adds a director's entry and uploads their certificates (D-093). Returns the certificates' ids, to publish. */
async function addSeedDirector(
  run: ReturnType<typeof createCommandRunner>,
  files: FileStore,
  associationId: string,
  director: SeedDirector,
  calendarDay: (days: number) => string,
): Promise<string[]> {
  const { directorEntryId } = await run(addDirectorEntry, DANA_WHITFIELD, {
    associationId,
    directorName: director.name,
    tookOfficeOn: calendarDay(director.tookOffice),
    tookOfficeBy: director.tookOfficeBy,
  });
  const ids: string[] = [];
  for (const certificate of director.certificates) {
    const completedOn = calendarDay(certificate.completed);
    const title = seedCertificateTitle(director.name, certificate.kind);
    const upload = await files.beginUpload(associationId);
    await putUpload(upload.url, seedCertificatePdf(director.name, certificate.kind, completedOn), "application/pdf");
    const { documentId } = await run(addDirectorCertificate, DANA_WHITFIELD, {
      associationId,
      directorEntryId,
      certificateKind: certificate.kind,
      title,
      documentDate: completedOn,
      postedCopy: { uploadId: upload.uploadId, fileName: `${title}.pdf` },
    });
    ids.push(documentId);
  }
  return ids;
}

async function addSeedDocument(
  run: ReturnType<typeof createCommandRunner>,
  files: FileStore,
  associationId: string,
  document: SeedDocument,
  calendarDay: (days: number) => string,
  baseDocumentId: string | undefined,
): Promise<string> {
  const upload = await files.beginUpload(associationId);
  await putUpload(upload.url, seedDocumentPdf(document), "application/pdf");
  const version = {
    associationId,
    title: document.title,
    documentDate: typeof document.date === "number" ? calendarDay(document.date) : document.date,
    postedCopy: { uploadId: upload.uploadId, fileName: `${document.title}.pdf` },
  };
  if (document.amends !== undefined) {
    if (!baseDocumentId) throw new Error(`“${document.title}” amends “${document.amends}”, which isn't uploaded first.`);
    return (await run(addAmendment, DANA_WHITFIELD, { ...version, baseDocumentId })).documentId;
  }
  const { documentId } = await run(addAssociationDocument, DANA_WHITFIELD, {
    ...version,
    section: document.section,
    expiresOn: document.expires === undefined ? null : calendarDay(document.expires),
    fiscalYear: document.fiscalYear ?? null,
  });
  return documentId;
}

/** Dana replaces a seed document with its later version (D-087). */
async function replaceSeedDocument(
  run: ReturnType<typeof createCommandRunner>,
  files: FileStore,
  associationId: string,
  documentId: string,
  document: SeedDocument,
  calendarDay: (days: number) => string,
) {
  const replacement = document.replacement!;
  const upload = await files.beginUpload(associationId);
  await putUpload(upload.url, seedDocumentPdf({ title: document.title, paragraphs: replacement.paragraphs }), "application/pdf");
  await run(replaceAssociationDocument, DANA_WHITFIELD, {
    associationId,
    documentId,
    title: document.title,
    documentDate: calendarDay(replacement.date),
    postedCopy: { uploadId: upload.uploadId, fileName: `${document.title}.pdf` },
  });
}

/** Dana enters one of the current Contracts with its signed PDF (D-099). */
async function enterSeedContract(
  run: ReturnType<typeof createCommandRunner>,
  files: FileStore,
  associationId: string,
  contract: SeedContract,
  calendarDay: (days: number) => string,
): Promise<string> {
  const startsOn =
    "days" in contract.starts ? calendarDay(contract.starts.days) : addCalendarYears(calendarDay(0), -contract.starts.yearsBefore);
  const upload = await files.beginUpload(associationId);
  await putUpload(upload.url, seedContractPdf(contract), "application/pdf");
  const { contractId } = await run(enterContract, DANA_WHITFIELD, {
    associationId,
    party: contract.party,
    subject: contract.subject,
    signedOn: addCalendarDays(startsOn, -contract.signedBefore),
    startsOn,
    endsOn: contract.ends === undefined ? null : calendarDay(contract.ends),
    firstYearValueCents: contract.firstYearValueCents ?? null,
    thirtyDayCancellation: contract.thirtyDayCancellation,
    signedFile: { uploadId: upload.uploadId, fileName: seedContractFileName(contract) },
  });
  return contractId;
}

/** Dana publishes a seed document after the (5)(g) confirmation, authorised by Marjorie Keane. */
async function publishSeedDocument(run: ReturnType<typeof createCommandRunner>, associationId: string, documentId: string) {
  await run(publishToOwnerArea, DANA_WHITFIELD, {
    associationId,
    record: { type: "association_document", documentId },
    authorisingDirector: MARJORIE_KEANE,
    redactionConfirmed: REDACTION_CHECKLIST,
  });
}

/**
 * Dana drafts a Board Meeting Notice, with Marjorie Keane as its authorising
 * director. An item's documents are attached as fictional PDFs, with the
 * default placement (D-080).
 */
async function draftBoardMeeting(
  run: ReturnType<typeof createCommandRunner>,
  associationId: string,
  meetingDate: string,
  agenda: SeedAgendaItem[],
  files: FileStore,
): Promise<string> {
  const { noticeId } = await run(createNotice, DANA_WHITFIELD, {
    associationId,
    meetingType: "board_meeting",
    details: { meetingDate, ...HERON_REACH_BOARD_MEETINGS, authorisingDirector: MARJORIE_KEANE },
  });
  for (const { documents = [], ...item } of agenda) {
    const uploads = [];
    for (const document of documents) {
      const upload = await files.beginUpload(associationId);
      await putUpload(upload.url, fictionalPdf(document), "application/pdf");
      uploads.push({ uploadId: upload.uploadId, title: document.title });
    }
    await run(addAgendaItem, DANA_WHITFIELD, { associationId, noticeId, ...item, documents: uploads });
  }
  return noticeId;
}

/** Sends a file to a one-time upload address, as the browser does. */
export async function putUpload(url: string, bytes: Uint8Array, contentType: string): Promise<void> {
  const response = await fetch(url, { method: "PUT", headers: { "Content-Type": contentType }, body: new Uint8Array(bytes) });
  if (!response.ok) throw new Error(`The upload failed (${response.status}): ${await response.text()}`);
}

/** Invites the presenter as Morgan Reyes would and accepts on their behalf with their chosen password. */
async function addPresenter(
  run: ReturnType<typeof createCommandRunner>,
  mailer: MemoryTransport,
  associationId: string,
  presenter: Presenter,
): Promise<string> {
  await run(inviteManager, MORGAN_REYES, { associationId, email: presenter.email });
  const link = mailer.linksTo(presenter.email).find((url) => url.includes("/invitation/"));
  if (!link) throw new Error(`No invitation reached ${presenter.email}.`);
  const personId = randomUUID();
  await run(acceptManagerInvitation, { kind: "person", id: personId, name: presenter.name }, {
    associationId,
    token: link.slice(link.lastIndexOf("/") + 1),
    newLogin: {
      name: presenter.name,
      camLicenceNumber: presenter.camLicenceNumber ?? "Not applicable (presenter)",
      password: presenter.password,
    },
  });
  return personId;
}
