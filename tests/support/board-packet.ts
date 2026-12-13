import { wordsFor } from "@/lib/words";
import type { AttributedNote } from "@/server/bid-requests/bid-comparison";
import type { BidVersionView, CandidateView, ScopeLineView } from "@/server/bid-requests/queries";
import type { BoardPacketInput, PacketBidRequestInput } from "@/server/board-packets/packet";
import type { AgendaEntry, NoticeContent } from "@/server/notices/content";

/**
 * A Board Packet's input for tests that need no database: a Board Meeting of
 * five agenda items, two documents for the packet, and a landscape Bid Request
 * with six Bids (two printed pages of Vendors, and six in the appendix), a
 * declined Candidate, one Not considered, and the Manager's notes.
 */

export const SCOPE_LINES: ScopeLineView[] = [
  { id: "line-1", position: 1, description: "Mowing, edging, blowing" },
  { id: "line-2", position: 2, description: "Palm trimming (2×/yr)" },
];

const item = (position: number, title: string, extra: Partial<AgendaEntry> = {}): AgendaEntry => ({
  id: `item-${position}`,
  position,
  title,
  description: null,
  kind: "business",
  closedSessionSubject: null,
  assessment: null,
  assessmentNature: null,
  parcelUseRuleChange: false,
  petitionReceivedOn: null,
  proposedBudget: false,
  conflictDisclosure: null,
  bidRequestId: null,
  ...extra,
});

export const NOTICE: NoticeContent = {
  meetingType: "board_meeting",
  meetingKind: "regular",
  meetingDate: "2026-12-14",
  startTime: "18:30",
  place: "Clubhouse, 1 Heron Way",
  videoConference: false,
  meetingLink: null,
  conferencePhone: null,
  remoteJoining: null,
  otherInformation: null,
  relatedNoticeId: null,
  purposes: null,
  adjournedFromNoticeId: null,
  announcedBeforeAdjournment: false,
  agenda: [
    item(1, "Call to order"),
    item(2, "Approve the minutes of November 9, 2026", { description: "Draft minutes attached." }),
    item(3, "Pending litigation", { kind: "closed_session", closedSessionSubject: "attorney_litigation" }),
    item(4, "Consider Bids for Common-area landscape maintenance and make a Selection", {
      kind: "bid_request",
      bidRequestId: "landscape",
    }),
    item(5, "Adjourn"),
  ],
};

function bid(candidate: string, amountCents: number, extra: Partial<BidVersionView> = {}): BidVersionView {
  return {
    id: `${candidate}-bid`,
    version: 1,
    reason: null,
    recordedAt: new Date("2026-11-10T15:00:00Z"),
    enteredBy: { kind: "manager", name: "Sam Egret" },
    fileId: `${candidate}-file`,
    receivedOn: "2026-11-10",
    channel: "email",
    amountCents,
    priceBasis: "per_year",
    annualEquivalentCents: amountCents,
    termMonths: 12,
    startOn: "2027-01-01",
    thirtyDayCancellation: "yes",
    generalLiability: "on_file",
    generalLiabilityExpiresOn: "2027-06-30",
    workersComp: "on_file",
    workersCompExpiresOn: "2027-06-30",
    priceTerms: null,
    beyondScope: null,
    otherExclusions: null,
    licencesStated: null,
    late: false,
    possibleDuplicateOf: null,
    marks: [
      { scopeLineId: "line-1", mark: "included", note: null },
      { scopeLineId: "line-2", mark: "extra_cost", note: "$40 per palm" },
    ],
    ...extra,
  };
}

function candidate(name: string, extra: Partial<CandidateView> = {}): CandidateView {
  return {
    id: name.toLowerCase().replace(/[^a-z]+/g, "-"),
    addedAt: new Date("2026-11-01T15:00:00Z"),
    source: "manager",
    businessName: name,
    contactName: null,
    email: null,
    phone: null,
    outcome: "awaiting",
    declinedReason: null,
    notConsidered: null,
    referral: null,
    bid: null,
    ...extra,
  };
}

const withBid = (name: string, amountCents: number, extra: Partial<CandidateView> = {}) =>
  candidate(name, { outcome: "bid_received", bid: { latest: bid(name, amountCents), versionCount: 1 }, ...extra });

export const CANDIDATES: CandidateView[] = [
  withBid("Gulfline Grounds LLC", 5_880_000, { source: "incumbent" }),
  withBid("Caloosa Turf & Tree Co.", 5_460_000),
  withBid("Estero Lawn Works", 6_100_000),
  withBid("Banyan Landscape Group", 5_990_000),
  withBid("Mangrove Maintenance", 6_250_000),
  withBid("Diamond Palm Services", 5_700_000),
  candidate("Sunrise Lawn Care", { outcome: "declined", declinedReason: "Fully booked for next year" }),
  candidate("Overlooked Mowing", { notConsidered: { at: new Date("2026-11-05T15:00:00Z"), reason: "Not licensed in Lee County" } }),
];

const note = (text: string): AttributedNote => ({ text, writtenBy: "Sam Egret", writtenAt: new Date("2026-11-12T15:00:00Z") });

export const LANDSCAPE: PacketBidRequestInput = {
  id: "landscape",
  title: "Common-area landscape maintenance, 2027",
  state: "bidding_closed",
  scope: "Weekly mowing of all common areas, palm trimming twice a year and annual mulch.",
  bidDueOn: "2026-11-13",
  desiredStartOn: "2027-01-01",
  competitiveBidsRequired: "yes",
  competitiveBids: { fiscalYear: 2026, governingChapter: "720", percent: 10, budgetCents: 42_000_000, thresholdCents: 4_200_000 },
  closed: { on: "2026-11-16", authorisingDirector: "Avery Director" },
  scopeDocuments: [{ title: "Landscape scope of work" }],
  scopeLines: SCOPE_LINES,
  candidates: CANDIDATES,
  bidNotes: new Map([["gulfline-grounds-llc", note("Incumbent since 2023.")]]),
  overallNote: note("Every bidder met the insurance minimums."),
  currentContract: { party: "Gulfline Grounds LLC", firstYearValueCents: 5_640_000, endsOn: "2027-01-15", thirtyDayCancellation: true },
  referredCandidates: 0,
};

export function packetInput(overrides: Partial<BoardPacketInput> = {}): BoardPacketInput {
  return {
    associationName: "Heron Reach Homeowners' Association, Inc.",
    words: wordsFor("720"),
    timeZone: "America/New_York",
    today: "2026-12-01",
    version: 1,
    producedBy: "Sam Egret",
    producedAt: new Date("2026-12-01T17:00:00Z"),
    notice: {
      content: NOTICE,
      version: 1,
      firstPublishedAt: new Date("2026-11-28T15:00:00Z"),
      publishedAt: new Date("2026-11-28T15:00:00Z"),
    },
    documents: [
      { agendaItemId: "item-2", title: "Draft minutes, November 9, 2026", version: 1, fileId: "minutes", includable: true },
      { agendaItemId: "item-3", title: "Counsel's memo", version: 2, fileId: "memo", includable: true },
    ],
    bidRequests: new Map([["landscape", LANDSCAPE]]),
    bidFilesLeftOut: new Set(),
    ...overrides,
  };
}
