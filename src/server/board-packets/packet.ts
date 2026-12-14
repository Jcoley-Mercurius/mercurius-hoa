import { agendaStatements, type AgendaStatement } from "@/lib/agenda";
import {
  BID_REQUEST_STATE_NAMES,
  CANDIDATE_SOURCE_NAMES,
  COMPETITIVE_BIDS_ANSWER_NAMES,
  CONDOMINIUM_COMPETITIVE_BIDS_EXCEPTIONS,
  competitiveBidsFigureSentence,
} from "@/lib/bid-requests";
import { formatCalendarDate, formatInstant } from "@/lib/format";
import { formatDollars } from "@/lib/money";
import { meetingName, meetingWhen } from "@/lib/meetings";
import type { Words } from "@/lib/words";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import {
  asReceived,
  bidComparison,
  byName,
  candidateResponse,
  comparisonPages,
  referralFee,
  type AttributedNote,
  type ComparisonPage,
} from "@/server/bid-requests/bid-comparison";
import type { CompetitiveBidsFigure } from "@/server/bid-requests/competitive-bids";
import type { BidRequestState, CompetitiveBidsAnswer } from "@/server/db/schema.generated";
import type { CandidateView, ScopeLineView } from "@/server/bid-requests/queries";
import type { NoticeContent } from "@/server/notices/content";

/**
 * The Board Packet model (D-054, L-21). Pure: given a Board Meeting's published
 * Notice, the documents put in its packet, and each Bid Request on its agenda,
 * it lays out everything the packet prints, in order:
 *
 * 1. A cover: the Association, the meeting, who produced the packet and when,
 *    its version, each Bid Request's status stamp, and when the Notice was
 *    published.
 * 2. The agenda, from the Notice as published.
 * 3. The documents uploaded against Agenda Items for the packet, numbered in
 *    agenda order. Their files follow the list in the PDF.
 * 4. A section for each Bid Request item: its summary, the "competitive Bids
 *    required?" answer, the current Contract line, how each Candidate responded,
 *    the referral disclosure when a referred Candidate is in the comparison, and
 *    the Bid Comparison, four Vendors to a landscape page with the Manager's
 *    notes, from the same model as the Workspace's comparison.
 *
 * 5. The appendix (D-054, D-161): a divider page listing the latest version of
 *    each Bid in the comparisons, as supplied by the Vendors. Their files
 *    follow it in the PDF, one bookmark each. Each comparison's original-Bid
 *    cell names the Bid's entry there, in words, never a link (D-245).
 *
 * Every page is footed "Contains Official Records: for directors, not for
 * posting" (L-21): the packet is for directors only and is never Published.
 */

export const PACKET_FOOTER = "Contains Official Records: for directors, not for posting";
/** The bookmark and heading the uploaded documents' files follow. */
export const DOCUMENTS_HEADING = "Documents for the Board";
export const PACKET_LANGUAGE = "en-US";
/** The divider page's heading and bookmark, which the Bids' files follow. */
export const APPENDIX_HEADING = "Appendix: Bids";
/** What the divider page says of the Bids after it (D-161). */
export const APPENDIX_STATEMENT =
  "The latest version of each Bid in the Bid Comparisons above, as supplied by the Vendors; they may not be accessible. " +
  "Each follows this page in order, with its own bookmark.";
const LEFT_OUT = "Not in this file: it couldn't be read as a PDF. It is in the Workspace.";

export interface PacketDocumentInput {
  agendaItemId: string;
  title: string;
  version: number;
  fileId: string;
  /** Whether its file can be put into the packet's PDF. */
  includable: boolean;
}

export interface PacketBidRequestInput {
  id: string;
  title: string;
  state: BidRequestState;
  scope: string;
  bidDueOn: string;
  desiredStartOn: string | null;
  competitiveBidsRequired: CompetitiveBidsAnswer;
  competitiveBids: CompetitiveBidsFigure;
  /** When bidding was last closed, and the director who authorised it; null while never closed. */
  closed: { on: string; authorisingDirector: string | null } | null;
  scopeDocuments: readonly { title: string }[];
  scopeLines: readonly ScopeLineView[];
  candidates: readonly CandidateView[];
  bidNotes: ReadonlyMap<string, AttributedNote>;
  overallNote: AttributedNote | null;
  /** The Contract this Bid Request re-bids, as it stands; null when none is linked. */
  currentContract: {
    party: string;
    firstYearValueCents: number | null;
    endsOn: string | null;
    thirtyDayCancellation: boolean;
  } | null;
  /** How many Candidates in the comparison Mercurius Staff referred (Not considered ones are out of it). */
  referredCandidates: number;
}

export interface BoardPacketInput {
  associationName: string;
  /** The Association's words for Parcel, for the agenda's statements (D-257). */
  words: Words;
  timeZone: string;
  /** Today on the Association's calendar, YYYY-MM-DD: what an Open Bid Request is stamped "as of". */
  today: string;
  version: number;
  producedBy: string;
  producedAt: Date;
  notice: {
    content: NoticeContent;
    version: number;
    firstPublishedAt: Date;
    publishedAt: Date;
  };
  /** The documents for the packet, in agenda order then as attached. */
  documents: readonly PacketDocumentInput[];
  /** Each Bid Request on the agenda, by id. */
  bidRequests: ReadonlyMap<string, PacketBidRequestInput>;
  /** The Bid files that can't be put into the packet's PDF, by file id. */
  bidFilesLeftOut: ReadonlySet<string>;
}

export interface BoardPacket {
  /** The PDF's title, and its cover's heading. */
  title: string;
  footer: string;
  language: string;
  cover: {
    associationName: string;
    meeting: string;
    when: string;
    place: string;
    remoteJoining: string | null;
    facts: { label: string; value: string }[];
    stamps: { bidRequest: string; stamp: string }[];
  };
  agenda: PacketAgendaItem[];
  documents: PacketDocument[];
  bidRequests: PacketBidRequest[];
  /** The appendix's Bids, in section order then alphabetical by Vendor; empty when no Bid is recorded. */
  appendix: PacketBid[];
}

export interface PacketAgendaItem {
  position: number;
  title: string;
  description: string | null;
  statements: AgendaStatement[];
  /** Where its documents and Bid Request section are in the packet. */
  inPacket: string[];
}

export interface PacketDocument {
  agendaItemId: string;
  number: number;
  title: string;
  agendaItem: string;
  version: number;
  /** "Follows this list", or why it isn't in the file. */
  where: string;
  included: boolean;
}

/** The latest version of one Bid, in the appendix (D-054). */
export interface PacketBid {
  number: number;
  /** The Candidate whose Bid it is, in its section's comparison. */
  candidateId: string;
  /** Its bookmark, over its file's first page. */
  bookmark: string;
  vendor: string;
  /** The Bid Request section whose comparison it is in. */
  section: string;
  version: string;
  received: string;
  fileId: string;
  /** "Follows this page", or why it isn't in the file. */
  where: string;
  included: boolean;
  /** What its section's comparison says in its original-Bid cell: its version and this entry (D-245). */
  originalCell: string;
}

export interface PacketBidRequest {
  agendaItemId: string;
  number: number;
  heading: string;
  agendaItem: string;
  /** The Bid Request's status stamp, as on the cover. */
  stamp: string;
  summary: { label: string; value: string }[];
  competitiveBids: { answer: string; figure: string };
  currentContract: string;
  inComparison: string;
  /** How each Candidate in the comparison responded; a referred one carries the D-030 line. */
  responses: { candidate: string; source: string; response: string; referralFee: string | null }[];
  referralDisclosure: string | null;
  statement: string;
  /** Empty when no Bid has been recorded yet. */
  comparisonPages: ComparisonPage[];
  noBidsYet: string | null;
  overallNote: AttributedNote | null;
}

export function boardPacket(input: BoardPacketInput): BoardPacket {
  const { notice, timeZone } = input;
  const content = notice.content;
  const at = (instant: Date) => formatInstant(instant, timeZone);
  const meeting = meetingName(content, input.words);
  const when = meetingWhen(content);

  const documents: PacketDocument[] = input.documents.map((document, index) => ({
    agendaItemId: document.agendaItemId,
    number: index + 1,
    title: document.title,
    agendaItem: itemTitle(content, document.agendaItemId),
    version: document.version,
    where: document.includable ? "Follows this list" : LEFT_OUT,
    included: document.includable,
  }));

  // One section per Bid Request, at its first Agenda Item; a later item that lists it again points there.
  // Its Bids are numbered in the appendix as it is laid out, and its comparison names those numbers.
  const sections = new Map<string, PacketBidRequest>();
  const appendix: PacketBid[] = [];
  for (const item of content.agenda) {
    if (!item.bidRequestId || sections.has(item.bidRequestId)) continue;
    const request = input.bidRequests.get(item.bidRequestId);
    if (!request) throw new Error(`Bid Request ${item.bidRequestId} on the agenda wasn't given.`);
    const number = sections.size + 1;
    const bids = appendixBids(request, number, appendix.length, input.bidFilesLeftOut);
    appendix.push(...bids);
    sections.set(item.bidRequestId, bidRequestSection(request, number, item, input.today, bids, input.words.chapter));
  }
  const bidRequests = [...sections.values()];

  const agenda: PacketAgendaItem[] = content.agenda.map((item) => {
    const own = documents.filter((document) => document.agendaItemId === item.id);
    const section = item.bidRequestId ? sections.get(item.bidRequestId) : undefined;
    return {
      position: item.position,
      title: item.title,
      description: item.description,
      statements: agendaStatements({ ...item, ownerPetition: item.petitionReceivedOn !== null }, input.words),
      inPacket: [
        ...own.map((document) => `Document ${document.number}: ${document.title}`),
        ...(section ? [`Section ${section.number}: ${section.heading}`] : []),
      ],
    };
  });

  const corrected = notice.version > 1;
  return {
    title: `Board Packet: ${input.associationName}, ${meeting}, ${when}`,
    footer: PACKET_FOOTER,
    language: PACKET_LANGUAGE,
    cover: {
      associationName: input.associationName,
      meeting,
      when,
      place: content.place,
      remoteJoining: content.remoteJoining,
      facts: [
        // Held by video conference (D-265): how the directors join too.
        ...(content.videoConference && content.meetingLink ? [{ label: "Join by video", value: content.meetingLink }] : []),
        ...(content.videoConference && content.conferencePhone
          ? [{ label: "Join by telephone", value: content.conferencePhone }]
          : []),
        { label: "Produced by", value: input.producedBy },
        { label: "Produced", value: at(input.producedAt) },
        { label: "Packet version", value: String(input.version) },
        { label: "Notice published", value: at(notice.firstPublishedAt) },
        ...(corrected
          ? [{ label: "Notice corrected", value: `${at(notice.publishedAt)} (version ${notice.version}, the agenda below)` }]
          : []),
        { label: "Who it is for", value: `The directors only. ${PACKET_FOOTER}.` },
      ],
      stamps: bidRequests.map((request) => ({ bidRequest: request.heading, stamp: request.stamp })),
    },
    agenda,
    documents,
    bidRequests,
    appendix,
  };
}

/**
 * The appendix entries for one section: the latest version of each Bid in its
 * comparison, alphabetical, numbered on from the `before` Bids of the sections
 * ahead of it. Not considered Candidates are out of the comparison, so out of
 * the appendix too (D-110).
 */
function appendixBids(
  request: PacketBidRequestInput,
  section: number,
  before: number,
  bidFilesLeftOut: ReadonlySet<string>,
): PacketBid[] {
  const considered = request.candidates.filter((candidate) => candidate.notConsidered === null).sort(byName);
  return considered
    .flatMap((candidate) => (candidate.bid ? [{ candidate, ...candidate.bid }] : []))
    .map(({ candidate, latest, versionCount }, index) => {
      const number = before + index + 1;
      const included = !bidFilesLeftOut.has(latest.fileId);
      return {
        number,
        candidateId: candidate.id,
        bookmark: `Bid ${number}: ${candidate.businessName} (Section ${section})`,
        vendor: candidate.businessName,
        section: `Section ${section}: ${request.title}`,
        version: versionCount > 1 ? `${latest.version} of ${versionCount}` : String(latest.version),
        received: formatCalendarDate(latest.receivedOn),
        fileId: latest.fileId,
        where: included ? "Follows this page" : LEFT_OUT,
        included,
        originalCell: included
          ? `${asReceived(latest.version)} (PDF): Bid ${number} in the appendix`
          : `${asReceived(latest.version)}: Bid ${number} in the appendix list. ${LEFT_OUT}`,
      };
    });
}

/**
 * A printed comparison page whose original-Bid cells name each Bid's appendix
 * entry in words (D-245). Text, not a link: the appendix is merged in after the
 * packet is tagged and checked (D-161).
 */
function pointToAppendix(page: ComparisonPage, bids: readonly PacketBid[]): ComparisonPage {
  const entry = (candidateId: string) => {
    const bid = bids.find((candidate) => candidate.candidateId === candidateId);
    if (!bid) throw new Error(`Candidate ${candidateId}'s Bid isn't in the appendix.`);
    return bid;
  };
  return {
    ...page,
    summaryRows: page.summaryRows.map((row) =>
      row.key === "original"
        ? { ...row, cells: row.cells.map((cell, index) => ({ ...cell, lines: [entry(page.vendors[index]!.candidateId).originalCell] })) }
        : row,
    ),
  };
}

function itemTitle(content: NoticeContent, agendaItemId: string): string {
  const item = content.agenda.find((entry) => entry.id === agendaItemId);
  if (!item) throw new Error(`Agenda Item ${agendaItemId} isn't on the published agenda.`);
  return item.title;
}

/**
 * "Bidding open as of <date>" while Open (D-045); once closed, the close date and
 * the director who authorised it (D-054).
 */
export function packetStamp(request: Pick<PacketBidRequestInput, "state" | "closed">, today: string): string {
  if (request.state === "open") return `Bidding open as of ${formatCalendarDate(today)}`;
  const closed = request.closed ? `Bidding closed ${formatCalendarDate(request.closed.on)}` : "Bidding closed on a date not recorded";
  const authorised = request.closed?.authorisingDirector ? ` · authorised by ${request.closed.authorisingDirector}` : "";
  return request.state === "cancelled" ? `Cancelled. ${closed}${authorised}` : `${closed}${authorised}`;
}

/**
 * The paragraph a packet carries when Mercurius Staff referred any Candidate in
 * the comparison (D-054, product choice supporting L-10); null when none.
 */
export function referralDisclosure(referred: number): string | null {
  if (referred <= 0) return null;
  const candidates = referred === 1 ? "1 Candidate" : `${referred} Candidates`;
  return (
    `Mercurius HOA is a Mercurius product. Mercurius Staff referred ${candidates} from Mercurius Marketplace. ` +
    "If the Board selects a referred Vendor, that Vendor pays Mercurius a Referral Fee, a share of the Contract's " +
    "first-year value. The fee is not added to the Bid and is never paid by the Association. No part of it goes to " +
    "the Manager, the Manager's firm or any director. Mercurius Staff cannot see other Candidates' Bids or this comparison."
  );
}

/** The figure for the Board: the figure itself, never the Manager's prompt (D-042, D-263, L-4). */
export function competitiveBidsFigureForBoard(figure: CompetitiveBidsFigure): string {
  const exceptions = figure.governingChapter === "718" ? ` ${CONDOMINIUM_COMPETITIVE_BIDS_EXCEPTIONS}` : "";
  if (figure.budgetCents === null || figure.thresholdCents === null) {
    return `No budget is recorded for fiscal year ${figure.fiscalYear}, so the ${figure.percent}% figure isn't shown.${exceptions}`;
  }
  return (
    `${competitiveBidsFigureSentence(figure, figure.budgetCents, figure.thresholdCents)} Whether that is measured per ` +
    "year or over the whole contract is an open legal question (L-4), so the answer above is the Manager's; the app " +
    "never checks it." +
    exceptions
  );
}

/** The current Contract as a reference line beside the comparison, never compared with a Bid (D-053). */
export function currentContractLine(contract: PacketBidRequestInput["currentContract"]): string {
  if (!contract) return "No current Contract is linked to this Bid Request.";
  return [
    contract.party,
    contract.firstYearValueCents === null ? "first-year value not recorded" : `${formatDollars(contract.firstYearValueCents)} first-year value`,
    contract.endsOn ? `ends ${formatCalendarDate(contract.endsOn)}` : "no fixed end date",
    contract.thirtyDayCancellation ? "the Board may cancel on 30 days' notice" : "no 30-day cancellation right",
  ].join(" · ");
}

function bidRequestSection(
  request: PacketBidRequestInput,
  number: number,
  item: { id: string; title: string },
  today: string,
  /** This section's Bids in the appendix. */
  bids: readonly PacketBid[],
  chapter: GoverningChapter,
): PacketBidRequest {
  const comparison = bidComparison({
    governingChapter: chapter,
    state: request.state,
    today,
    closedOn: request.closed?.on ?? null,
    scopeLines: request.scopeLines,
    candidates: request.candidates,
    bidNotes: request.bidNotes,
    overallNote: request.overallNote,
  });
  // Not considered Candidates are out of the comparison, so out of the packet (D-110).
  const considered = request.candidates.filter((candidate) => candidate.notConsidered === null).sort(byName);
  const inComparison = considered.length;

  return {
    agendaItemId: item.id,
    number,
    heading: request.title,
    agendaItem: item.title,
    stamp: packetStamp(request, today),
    summary: [
      { label: "Scope", value: request.scope },
      {
        label: "Scope documents",
        value: request.scopeDocuments.length === 0 ? "None" : request.scopeDocuments.map((document) => document.title).join("; "),
      },
      { label: "Bids due", value: formatCalendarDate(request.bidDueOn) },
      { label: "Bidding status", value: BID_REQUEST_STATE_NAMES[request.state] },
      { label: "Desired start", value: request.desiredStartOn ? formatCalendarDate(request.desiredStartOn) : "Not set" },
    ],
    competitiveBids: {
      answer: COMPETITIVE_BIDS_ANSWER_NAMES[request.competitiveBidsRequired],
      figure: competitiveBidsFigureForBoard(request.competitiveBids),
    },
    currentContract: currentContractLine(request.currentContract),
    inComparison:
      inComparison === 1 ? "1 Candidate is in the Bid Comparison." : `${inComparison} Candidates are in the Bid Comparison.`,
    responses: considered.map((candidate) => ({
      candidate: candidate.businessName,
      source: CANDIDATE_SOURCE_NAMES[candidate.source],
      response: candidateResponse(candidate),
      referralFee: referralFee(candidate),
    })),
    referralDisclosure: referralDisclosure(request.referredCandidates),
    statement: comparison.statement,
    comparisonPages: comparisonPages(comparison).map((page) => pointToAppendix(page, bids)),
    noBidsYet: comparison.vendors.length === 0 ? "No Bids have been recorded yet." : null,
    overallNote: comparison.overallNote,
  };
}
