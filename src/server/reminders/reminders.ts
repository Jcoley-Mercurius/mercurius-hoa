import { addCalendarDays } from "@/lib/calendar-date";
import { formatCalendarDate, formatInstant } from "@/lib/format";
import { meetingName, meetingWhen } from "@/lib/meetings";
import { countParcels, type Words } from "@/lib/words";
import { addBusinessDays, addDays, localDate, localInstant } from "@/server/clock/calendar";
import type { BidRequestState, MeetingKind, MeetingType, NoticeDuty } from "@/server/db/schema.generated";
import { deadlineOf, meetingDocumentDeadline, type AgendaFlags, type NoticeSettings } from "@/server/notices/deadline";
import { boardMeetingNoticedIn, previousQuarter, quarterlyMeetingsApply, quarterOf, type Quarter } from "@/server/notices/quarterly";
import { isShown } from "@/server/owner-area/visibility";
import { mercuriusResponse } from "@/server/referrals/response";
import { DOCUMENTS_CATALOGUE, type SnapshotDocuments } from "./documents";

/**
 * The Reminders module (pure, no I/O). From a snapshot of an Association's
 * records, the stored actions on Reminders and "now", it works out each open
 * Reminder: what is needed, on which record, by when, which group it falls in,
 * and what the Manager may record about it (D-133 to D-136, D-139). No Reminder
 * is ever stored; fixing the record clears it for every Manager at once.
 *
 * A Reminder never prevents an action. It is not a warning at the moment of an
 * action, and not a checklist line itself: an unticked line raises one (D-133).
 */

/**
 * The D-139 catalogue lines, with S11 and L2 from D-147, S12 from D-266, N7 from D-267, N8 from D-265 and L3 and L4 from D-269. The documents,
 * copy-or-notice and launch lines are in documents.ts.
 */
export type ReminderCode =
  | "N1" | "N2" | "N3" | "N4" | "N5" | "N6" | "N7" | "N8"
  | "B1" | "B2" | "B3" | "B4" | "B5" | "X1"
  | "A1" | "X2"
  | "S1" | "S2" | "S3" | "S4" | "S5" | "S6" | "S7" | "S8" | "S9" | "S10" | "S11" | "S12"
  | "C1" | "C2" | "C3"
  | "L1" | "L2" | "L3" | "L4";

/**
 * How a Reminder clears (D-135):
 * - "condition": when its record no longer meets the condition;
 * - "event": also when any Manager opens its record after the event;
 * - "checklist": when its line is ticked, or closed as Not done once overdue.
 */
export type ReminderKind = "condition" | "event" | "checklist";

/** Overdue, Due within 7 days, or Later, which takes every line with no deadline (D-134). */
export type ReminderGroup = "overdue" | "due_soon" | "later";

export const REMINDER_GROUPS: readonly ReminderGroup[] = ["overdue", "due_soon", "later"];

/** "Due within 7 days" (D-134). */
export const DUE_SOON_DAYS = 7;

/**
 * When a Reminder is due: an instant (a Notice's website deadline), a day on the
 * Association's calendar (a bid due date), or no deadline.
 */
export type Due = { kind: "instant"; at: Date } | { kind: "date"; on: string } | null;

/**
 * The kinds of record a Reminder can be about. The Roster, the Unsorted tray,
 * the Contracts list and the Public Site are one record per Association, named
 * by its id; a document section is named by its section.
 */
export type ReminderRecordKind =
  | "notice"
  | "bid_request"
  | "contract"
  | "access_request"
  | "roster"
  | "document_section"
  | "association_document"
  | "director"
  | "unsorted"
  | "contracts"
  | "site"
  /** A calendar quarter, named by its id such as "2027-Q1" (D-267). */
  | "quarter";

/** The record a Reminder is about, which its line links to. */
export interface ReminderRecord {
  kind: ReminderRecordKind;
  id: string;
  /** How the record is named on the line, such as the Bid Request's title. */
  name: string;
}

/** The last Manager to act on a record, from the audit log (D-134). */
export interface LastActed {
  name: string;
  at: Date;
}

/** A meeting as a Notice describes it, enough to name it and work out its deadlines. */
export interface NoticeMeeting {
  meetingType: MeetingType;
  meetingKind: MeetingKind;
  meetingDate: string;
  startTime: string;
  announcedBeforeAdjournment: boolean;
  /** Its Agenda Items' flags (D-076). */
  agenda: readonly AgendaFlags[];
}

/** A Notice with no published version yet: a draft (D-010). */
export interface DraftNotice extends NoticeMeeting {
  id: string;
}

/**
 * A Notice that hasn't been withdrawn, draft or published, with what the
 * Notices lines after N1 look at (D-079, D-080, D-082).
 */
export interface SnapshotNotice {
  id: string;
  /** The meeting as last published, or as drafted while it is a draft. */
  meeting: NoticeMeeting;
  published: boolean;
  /** The Bid Requests on its agenda as last published, or as drafted while it is a draft. */
  agendaBidRequestIds: readonly string[];
  /** The titles of its documents posted to the Owner Area whose latest version isn't Published (D-080). */
  postedDocumentsWaiting: readonly string[];
  /** Its notice duty checklist's lines still open: neither ticked, closed as Not done, nor uploaded (D-079). */
  openDuties: readonly { duty: NoticeDuty; dueAt: Date }[];
  /**
   * When its agenda was first corrected after the latest Board Packet version
   * sent was produced, if the agenda as now published differs from that
   * version's (D-082). Null when nothing was sent, or the agenda is unchanged.
   */
  agendaChangedSinceSent: Date | null;
  /**
   * Held by video conference as last published, with whether its recording is
   * in the Owner Area now: Published and not removed (D-265). Null for a draft,
   * or a meeting not held that way.
   */
  videoConference: { recordingPosted: boolean } | null;
}

export interface SnapshotBidRequest {
  id: string;
  title: string;
  state: BidRequestState;
  /** On the Association's calendar (D-069). */
  bidDueOn: string;
  /**
   * The latest thing Mercurius sent to the Bid Request: a Referral or its "No
   * Marketplace Vendor fits" answer (D-109). Null if neither has arrived.
   */
  lastArrival: { kind: "referral" | "no_fit"; at: Date } | null;
  /** Its Referral Request, if it has one (D-102, D-109). */
  referralRequest: { referrals: number; withdrawn: boolean; noFit: boolean } | null;
  /** The close date of the Bid List version waiting to be Published, if one is (D-046). */
  bidListWaiting: { closedOn: string } | null;
  /** When it was Cancelled; null unless it is. */
  cancelledAt: Date | null;
}

/** A Contract as its latest version stands, if it has an end date: one with none raises nothing (D-136). */
export interface SnapshotContract {
  id: string;
  party: string;
  subject: string;
  /** On the Association's calendar. */
  endsOn: string;
  /** A linked re-bid opened for its current term and not Cancelled (D-049). */
  rebidOpen: boolean;
}

/** An Access Request still waiting for a decision, or held (D-058). */
export interface SnapshotAccessRequest {
  id: string;
  /** The requester's name, as given. */
  name: string;
  /** On the Association's calendar. */
  receivedOn: string;
  held: boolean;
}

/** A stored action on a Reminder (D-135). "Not done" is kept on the checklist line's own record. */
export interface ReminderAction {
  kind: "opened" | "no_action_needed";
  /** The Reminder's key for "No action needed"; the record's key for "opened". */
  subject: string;
  recordedAt: Date;
}

/** What the Reminders are worked out from. */
export interface ReminderSnapshot {
  associationId: string;
  /** The Association's time zone: every day is counted in it (D-069, D-136). */
  timeZone: string;
  /** The words Reminders use for Parcel and Members' Meeting (D-257). */
  words: Words;
  noticeSettings: NoticeSettings;
  draftNotices: readonly DraftNotice[];
  /** Every Notice not withdrawn, drafts included. */
  notices: readonly SnapshotNotice[];
  bidRequests: readonly SnapshotBidRequest[];
  /** Contracts with an end date. */
  contracts: readonly SnapshotContract[];
  /** Access Requests waiting or held. */
  accessRequests: readonly SnapshotAccessRequest[];
  /** The declared Parcel count and the Roster's, each null while there is none (D-070). */
  parcelCounts: { declared: number | null; onRoster: number | null };
  /** Association documents, copy-or-notice duties and launch (documents.ts). */
  documents: SnapshotDocuments;
  actions: readonly ReminderAction[];
  /** By record key (see recordKey). */
  lastActed: ReadonlyMap<string, LastActed>;
}

/** One open Reminder, as the Needs attention list shows it. */
export interface Reminder {
  /** Names this Reminder on its record, such as "B1:<Bid Request id>". */
  key: string;
  code: ReminderCode;
  kind: ReminderKind;
  /** What is needed, in a few words. */
  title: string;
  record: ReminderRecord;
  /** The record's page in the Workspace. */
  href: string;
  due: Due;
  group: ReminderGroup;
  /** Whether a Manager may record No action needed, with a reason: judgement calls only (D-135). */
  noActionNeeded: boolean;
  /** Whether a Manager may close it as Not done: an overdue checklist line only (D-135). */
  notDone: boolean;
  lastActed: LastActed | null;
}

/** What a catalogue line raises before the stored actions are applied. */
export interface RaisedReminder {
  record: ReminderRecord;
  title: string;
  due: Due;
  /** When the condition began, or the event happened; null when it can't be told. */
  raisedAt: Date | null;
  /**
   * Names this occurrence of the condition, where raisedAt can't: it is added to
   * the Reminder's key, so No action needed recorded on one occurrence doesn't
   * clear another.
   */
  occurrence?: string;
}

/** One line of the D-139 catalogue. */
export interface CatalogueLine {
  code: string;
  kind: ReminderKind;
  /** A judgement call, which No action needed may clear (D-135). */
  noActionNeeded: boolean;
  raise(snapshot: ReminderSnapshot, now: Date): RaisedReminder[];
}

/** The key "opened" actions are recorded under: opening a record clears every event Reminder on it. */
export function recordKey(record: Pick<ReminderRecord, "kind" | "id">): string {
  return `${record.kind}:${record.id}`;
}

/** Where a record lives in the Workspace. */
export function recordHref(associationId: string, record: Pick<ReminderRecord, "kind" | "id">): string {
  const base = `/associations/${associationId}`;
  switch (record.kind) {
    case "notice":
      return `${base}/notices/${record.id}`;
    case "bid_request":
      return `${base}/bid-requests/${record.id}`;
    case "contract":
      return `${base}/contracts/${record.id}`;
    case "access_request":
      return `${base}/access-requests/${record.id}`;
    case "roster":
      return `${base}/roster`;
    case "document_section":
      return `${base}/documents#section-${record.id}`;
    case "association_document":
      return `${base}/documents/${record.id}`;
    case "director":
      return `${base}/documents/directors/${record.id}`;
    case "unsorted":
      return `${base}/documents#unsorted-heading`;
    case "contracts":
      return `${base}/contracts`;
    case "site":
      return `${base}/homepage`;
    case "quarter":
      return `${base}/notices`;
  }
}

/** A Notice named as its meeting: "Board Meeting, Monday, November 23, 2026, 6:30 PM". */
function noticeRecord(id: string, meeting: NoticeMeeting, words: Words): ReminderRecord {
  return { kind: "notice", id, name: `${meetingName(meeting, words)}, ${meetingWhen(meeting)}` };
}

function bidRequestRecord(request: SnapshotBidRequest): ReminderRecord {
  return { kind: "bid_request", id: request.id, name: request.title };
}

function meetingStart(meeting: NoticeMeeting, timeZone: string): Date {
  return localInstant(meeting.meetingDate, meeting.startTime, timeZone);
}

/** "“Draft minutes”", or "2 documents". */
function oneOrCount(titles: readonly string[], noun: string): string {
  return titles.length === 1 ? `“${titles[0]}”` : `${titles.length} ${noun}`;
}

/**
 * N1: a draft Notice for a meeting still to come, due by its calculated website
 * deadline (D-077). An emergency has none, so it is due at the meeting's start;
 * so is an adjourned meeting announced before adjournment, which needs no
 * Notice. It clears once Published. No action needed never applies.
 */
const N1: CatalogueLine = {
  code: "N1",
  kind: "condition",
  noActionNeeded: false,
  raise({ draftNotices, timeZone, noticeSettings, words }, now) {
    return draftNotices.flatMap((notice) => {
      const startsAt = localInstant(notice.meetingDate, notice.startTime, timeZone);
      if (startsAt.getTime() <= now.getTime()) return [];
      const { websiteDeadline } = deadlineOf(notice, { startsAt, timeZone, settings: noticeSettings, publishAt: now });
      return [
        {
          record: noticeRecord(notice.id, notice, words),
          title: "Publish the draft Notice",
          due: { kind: "instant", at: websiteDeadline ?? startsAt },
          raisedAt: null,
        },
      ];
    });
  },
};

/**
 * N2: a document on an Agenda Item marked to be posted to the Owner Area whose
 * latest version isn't Published (D-080). It is due by the document's own
 * deadline: 7 days before a Members' Meeting, the Notice's for a Board Meeting,
 * or the meeting's start in an emergency, which has none. It clears once
 * Published, or no longer marked. One line per Notice, naming its documents.
 */
const N2: CatalogueLine = {
  code: "N2",
  kind: "condition",
  noActionNeeded: false,
  raise({ notices, timeZone, noticeSettings, words }, now) {
    return notices.flatMap((notice) => {
      if (notice.postedDocumentsWaiting.length === 0) return [];
      const start = meetingStart(notice.meeting, timeZone);
      const { websiteDeadline } = meetingDocumentDeadline(
        { ...notice.meeting, startsAt: start },
        { timeZone, settings: noticeSettings },
        now,
      );
      return [
        {
          record: noticeRecord(notice.id, notice.meeting, words),
          title: `Publish ${oneOrCount(notice.postedDocumentsWaiting, "documents")} to the Owner Area`,
          due: { kind: "instant", at: websiteDeadline ?? start },
          raisedAt: null,
        },
      ];
    });
  },
};

/**
 * N3: a line of a published Notice's notice duty checklist still open, other
 * than the affidavit (D-079). A checklist line: due by that duty's deadline, it
 * clears once ticked, or once closed as Not done after its deadline.
 */
const N3: CatalogueLine = {
  code: "N3",
  kind: "checklist",
  noActionNeeded: false,
  raise({ notices, words }) {
    return notices.flatMap((notice) =>
      notice.openDuties
        .filter((line) => line.duty !== "affidavit")
        .map((line) => ({
          record: noticeRecord(notice.id, notice.meeting, words),
          title: "Do the notice duty outside the app, then tick it done",
          due: { kind: "instant" as const, at: line.dueAt },
          raisedAt: null,
        })),
    );
  },
};

/**
 * N4: the signed affidavit of notice not uploaded for a published Members'
 * Meeting Notice whose bylaws set no notice rule of their own (L-15), or for a
 * condominium Notice whose notice needs one (D-264). Due by the meeting's start;
 * it clears once uploaded, or closed as Not done after it.
 */
const N4: CatalogueLine = {
  code: "N4",
  kind: "checklist",
  noActionNeeded: false,
  raise({ notices, words }) {
    return notices.flatMap((notice) =>
      notice.openDuties
        .filter((line) => line.duty === "affidavit")
        .map((line) => ({
          record: noticeRecord(notice.id, notice.meeting, words),
          title: "Upload the signed affidavit of notice",
          due: { kind: "instant" as const, at: line.dueAt },
          raisedAt: null,
        })),
    );
  },
};

/**
 * N5: the agenda was corrected after a Board Packet version was sent: "Agenda
 * changed since sent" (D-082). Due by the meeting's start; it clears once a new
 * version is sent. A judgement call: the change may not matter to the directors.
 */
const N5: CatalogueLine = {
  code: "N5",
  kind: "condition",
  noActionNeeded: true,
  raise({ notices, timeZone, words }) {
    return notices.flatMap((notice) =>
      notice.agendaChangedSinceSent
        ? [
            {
              record: noticeRecord(notice.id, notice.meeting, words),
              title: "Agenda changed since the Board Packet was sent: send a new version",
              due: { kind: "instant", at: meetingStart(notice.meeting, timeZone) },
              raisedAt: notice.agendaChangedSinceSent,
            },
          ]
        : [],
    );
  },
};

/**
 * N6: a Bid Request Cancelled while still on the agenda of a meeting to come
 * (D-082). Due by the meeting's start; it clears once the Notice is corrected to
 * leave it off. A judgement call: the Board may still want to hear why.
 */
const N6: CatalogueLine = {
  code: "N6",
  kind: "condition",
  noActionNeeded: true,
  raise({ notices, bidRequests, timeZone, words }) {
    return notices.flatMap((notice) => {
      const start = meetingStart(notice.meeting, timeZone);
      const cancelled = bidRequests.filter(
        (request) =>
          request.cancelledAt !== null &&
          request.cancelledAt.getTime() < start.getTime() &&
          notice.agendaBidRequestIds.includes(request.id),
      );
      if (cancelled.length === 0) return [];
      return [
        {
          record: noticeRecord(notice.id, notice.meeting, words),
          title: `Correct the Notice: ${oneOrCount(
            cancelled.map((request) => request.title),
            "Bid Requests",
          )} on its agenda ${cancelled.length === 1 ? "was" : "were"} Cancelled`,
          due: { kind: "instant", at: start },
          raisedAt: new Date(Math.max(...cancelled.map((request) => request.cancelledAt!.getTime()))),
        },
      ];
    });
  },
};

/**
 * N7: a quarter with no noticed Board Meeting, in a condominium of more than 10
 * units (§ 718.112(2)(c), D-267). The current quarter's is due on its last day;
 * the quarter just ended raises one too if it had none, so the Manager sees it
 * was missed, until that quarter is no longer the last one. A quarter counts
 * from the launch the site is live from. It clears once a Board Meeting Notice
 * for a day in the quarter is Published. A statutory duty, so No action needed
 * never applies (D-135).
 */
const N7: CatalogueLine = {
  code: "N7",
  kind: "condition",
  noActionNeeded: false,
  raise({ noticeSettings, parcelCounts, notices, documents, timeZone }, now) {
    const launch = documents.launch;
    if (!launch || !quarterlyMeetingsApply(noticeSettings.governingChapter, parcelCounts)) return [];
    const noticed = notices.filter((notice) => notice.published).map((notice) => notice.meeting);
    const current = quarterOf(localDate(now, timeZone));
    const launchedOn = localDate(launch.at, timeZone);
    return [previousQuarter(current), current]
      .filter((quarter) => quarter.lastDay >= launchedOn && !boardMeetingNoticedIn(quarter, noticed))
      .map((quarter) => ({
        record: quarterRecord(quarter),
        title:
          quarter === current
            ? "Notice a Board Meeting this quarter"
            : "No Board Meeting was noticed this quarter",
        due: { kind: "date" as const, on: quarter.lastDay },
        raisedAt: null,
      }));
  },
};

/** § 718.112(2)(c)1.: the recording is posted within 30 days of the meeting (D-265). */
export const RECORDING_DAYS = 30;

/**
 * N8: a condominium's meeting held by video conference whose recording isn't in
 * the Owner Area (§ 718.112(2)(c)1., (d)2.; § 718.111(12)(g)2.f; D-265). Raised
 * once the meeting starts, due 30 days from its day. It clears once the
 * recording, uploaded or linked, is Published from the Notice, and comes back if
 * it is removed. After 12 months the recording is no longer posted (L-40), so
 * the line goes. A Chapter 720 Association's recording is optional and raises
 * nothing. A statutory duty, so No action needed never applies (D-135).
 */
const N8: CatalogueLine = {
  code: "N8",
  kind: "condition",
  noActionNeeded: false,
  raise({ noticeSettings, notices, timeZone, words }, now) {
    if (noticeSettings.governingChapter !== "718") return [];
    const today = localDate(now, timeZone);
    return notices.flatMap((notice) => {
      if (!notice.videoConference || notice.videoConference.recordingPosted) return [];
      const start = meetingStart(notice.meeting, timeZone);
      if (start.getTime() > now.getTime()) return [];
      if (!isShown({ kind: "bid_list", closedOn: notice.meeting.meetingDate }, today)) return [];
      return [
        {
          record: noticeRecord(notice.id, notice.meeting, words),
          title: "Publish the recording of this video-conference meeting",
          due: { kind: "date" as const, on: addCalendarDays(notice.meeting.meetingDate, RECORDING_DAYS) },
          raisedAt: start,
        },
      ];
    });
  },
};

function quarterRecord(quarter: Quarter): ReminderRecord {
  return { kind: "quarter", id: quarter.id, name: quarter.name };
}

/**
 * B1: bidding still Open once the bid due date has passed (D-044). It is due on
 * the bid due date, so Overdue from the moment it appears. It clears when
 * bidding closes, the Bid Request is Cancelled, or the due date is moved.
 */
const B1: CatalogueLine = {
  code: "B1",
  kind: "condition",
  noActionNeeded: false,
  raise({ bidRequests, timeZone }, now) {
    const today = localDate(now, timeZone);
    return bidRequests
      .filter((request) => request.state === "open" && request.bidDueOn < today)
      .map((request) => ({
        record: bidRequestRecord(request),
        title: "Close bidding: the bid due date has passed",
        due: { kind: "date", on: request.bidDueOn },
        raisedAt: null,
      }));
  },
};

/**
 * B2: a Bid List prepared at close, or after a correction, and not Published
 * (D-046). Due 7 days after the close date (a product choice: § 720.303(4)(b)1.e
 * sets none); it clears once Published.
 */
const B2: CatalogueLine = {
  code: "B2",
  kind: "condition",
  noActionNeeded: false,
  raise({ bidRequests }) {
    return bidRequests.flatMap((request) =>
      request.bidListWaiting
        ? [
            {
              record: bidRequestRecord(request),
              title: "Publish the Bid List",
              due: { kind: "date", on: addCalendarDays(request.bidListWaiting.closedOn, BID_LIST_PUBLISH_DAYS) },
              raisedAt: null,
            },
          ]
        : [],
    );
  },
};

/** B2's due date, in days after close (D-139, product choice). */
export const BID_LIST_PUBLISH_DAYS = 7;

/**
 * B3: a new Referral, or Mercurius's "No Marketplace Vendor fits", to review
 * (D-109). An event with no deadline: it clears when any Manager opens the Bid
 * Request after it arrived, and the next arrival raises it again.
 */
const B3: CatalogueLine = {
  code: "B3",
  kind: "event",
  noActionNeeded: false,
  raise({ bidRequests }) {
    return bidRequests.flatMap((request) =>
      request.lastArrival
        ? [
            {
              record: bidRequestRecord(request),
              title:
                request.lastArrival.kind === "referral"
                  ? "Review the new Referral from Mercurius"
                  : "Review Mercurius's answer: No Marketplace Vendor fits",
              due: null,
              raisedAt: request.lastArrival.at,
            },
          ]
        : [],
    );
  },
};

/**
 * B4: "Mercurius has not responded": the bid due date has passed with neither a
 * Referral nor "No Marketplace Vendor fits" (D-109). Due on the bid due date, so
 * Overdue from the moment it appears. It clears with a Referral, a no-fit answer,
 * the request withdrawn, or bidding closed.
 */
const B4: CatalogueLine = {
  code: "B4",
  kind: "condition",
  noActionNeeded: false,
  raise({ bidRequests, timeZone }, now) {
    const today = localDate(now, timeZone);
    return bidRequests.flatMap((request) => {
      if (request.state !== "open" || !request.referralRequest) return [];
      const { referrals, withdrawn, noFit } = request.referralRequest;
      const response = mercuriusResponse({
        referrals,
        withdrawn,
        // Only whether there is one matters here.
        noFit: noFit ? { answeredAt: now, reason: null } : null,
        bidDueOn: request.bidDueOn,
        today,
      });
      if (response.kind !== "not_responded") return [];
      return [
        {
          record: bidRequestRecord(request),
          title: "Mercurius has not responded to the Referral Request",
          due: { kind: "date", on: request.bidDueOn },
          raisedAt: null,
        },
      ];
    });
  },
};

/** B5 appears this many days before a Contract's end date, and is due this many before it (D-136). */
export const CONTRACT_ENDING_APPEARS_DAYS = 120;
export const CONTRACT_ENDING_DUE_DAYS = 90;

/**
 * B5: a Contract ending (D-047, D-049, D-136). It appears 120 days before the
 * end date, due 90 days before it: "Start renewal or re-bid by". It clears when a
 * renewal moves the end date, or a linked re-bid is opened. A judgement call:
 * the Board may let it end.
 */
const B5: CatalogueLine = {
  code: "B5",
  kind: "condition",
  noActionNeeded: true,
  raise({ contracts, timeZone }, now) {
    const today = localDate(now, timeZone);
    return contracts.flatMap((contract) => {
      const appearsOn = addCalendarDays(contract.endsOn, -CONTRACT_ENDING_APPEARS_DAYS);
      if (contract.rebidOpen || today < appearsOn) return [];
      return [
        {
          record: { kind: "contract", id: contract.id, name: `${contract.party}: ${contract.subject}` },
          title: `Start renewal or re-bid: it ends ${formatCalendarDate(contract.endsOn)}`,
          due: { kind: "date", on: addCalendarDays(contract.endsOn, -CONTRACT_ENDING_DUE_DAYS) },
          raisedAt: localInstant(appearsOn, "00:00", timeZone),
        },
      ];
    });
  },
};

/**
 * X1: a Selection recorded and its signed Contract not yet attached (D-045).
 * No deadline; it clears once Contracted, or the Selection is undone.
 */
const X1: CatalogueLine = {
  code: "X1",
  kind: "condition",
  noActionNeeded: false,
  raise({ bidRequests }) {
    return bidRequests
      .filter((request) => request.state === "selected")
      .map((request) => ({
        record: bidRequestRecord(request),
        title: "Attach the signed Contract for the Selection",
        due: null,
        raisedAt: null,
      }));
  },
};

/** A1 is due this many business days after an Access Request is received (D-058, D-136). */
export const ACCESS_REQUEST_DUE_BUSINESS_DAYS = 5;

/**
 * A1: an Access Request waiting for a decision, held ones included (D-058). Due
 * 5 business days after the day it was received, Monday to Friday in the
 * Association's time zone (D-136); it clears once granted or refused.
 */
const A1: CatalogueLine = {
  code: "A1",
  kind: "condition",
  noActionNeeded: false,
  raise({ accessRequests, timeZone }) {
    return accessRequests.map((request) => ({
      record: { kind: "access_request", id: request.id, name: `Access Request from ${request.name}` },
      title: request.held ? "Grant or refuse the held Access Request" : "Grant or refuse the Access Request",
      due: { kind: "date", on: accessRequestDueOn(request.receivedOn, timeZone) },
      raisedAt: null,
    }));
  },
};

/** The day an Access Request received on `receivedOn` is due (D-058, D-136). */
export function accessRequestDueOn(receivedOn: string, timeZone: string): string {
  return localDate(
    addBusinessDays(localInstant(receivedOn, "12:00", timeZone), ACCESS_REQUEST_DUE_BUSINESS_DAYS, timeZone),
    timeZone,
  );
}

/**
 * X2: the Roster's Parcel count differs from the declared count (D-070). No
 * deadline; it clears once they match. A judgement call: the declared count may
 * be right. No action needed holds for those two counts only.
 */
const X2: CatalogueLine = {
  code: "X2",
  kind: "condition",
  noActionNeeded: true,
  raise({ associationId, words, parcelCounts: { declared, onRoster } }) {
    if (declared === null || onRoster === null || declared === onRoster) return [];
    return [
      {
        record: { kind: "roster", id: associationId, name: "Roster" },
        title: `The Roster has ${countParcels(words, onRoster)}; ${declared} were declared`,
        due: null,
        raisedAt: null,
        occurrence: `${declared}-${onRoster}`,
      },
    ];
  },
};

/** The whole catalogue, in the order D-139 lists it, with S11 and L2 (D-147) among their own. */
export const CATALOGUE: readonly CatalogueLine[] = [
  N1, N2, N3, N4, N5, N6, N7, N8, B1, B2, B3, B4, B5, X1, A1, X2,
  ...DOCUMENTS_CATALOGUE,
];

/**
 * Every open Reminder at `now`, Overdue first, then Due within 7 days, then
 * Later; within a group, the earliest due first, then by record. An event
 * Reminder whose record a Manager opened after the event is cleared, as is a
 * judgement call answered No action needed since it was raised (D-135).
 */
export function openReminders(
  snapshot: ReminderSnapshot,
  now: Date,
  catalogue: readonly CatalogueLine[] = CATALOGUE,
): Reminder[] {
  const reminders: Reminder[] = [];
  for (const line of catalogue) {
    for (const raised of line.raise(snapshot, now)) {
      const key = `${line.code}:${raised.record.id}${raised.occurrence ? `:${raised.occurrence}` : ""}`;
      if (line.kind === "event" && openedSince(snapshot.actions, recordKey(raised.record), raised.raisedAt)) continue;
      if (line.noActionNeeded && answeredSince(snapshot.actions, key, raised.raisedAt)) continue;
      const group = groupOf(raised.due, now, snapshot.timeZone);
      reminders.push({
        key,
        code: line.code as ReminderCode,
        kind: line.kind,
        title: raised.title,
        record: raised.record,
        href: recordHref(snapshot.associationId, raised.record),
        due: raised.due,
        group,
        noActionNeeded: line.noActionNeeded,
        notDone: line.kind === "checklist" && group === "overdue",
        lastActed: snapshot.lastActed.get(recordKey(raised.record)) ?? null,
      });
    }
  }
  return reminders.sort(byUrgency);
}

/**
 * The group a due date puts a Reminder in at `now` (D-134). An instant is
 * Overdue once passed; a calendar day once it has ended in the Association's
 * time zone. Due within 7 days runs to the same moment, or day, a week ahead.
 */
export function groupOf(due: Due, now: Date, timeZone: string): ReminderGroup {
  if (due === null) return "later";
  const weekAhead = addDays(now, DUE_SOON_DAYS, timeZone);
  if (due.kind === "instant") {
    if (due.at.getTime() < now.getTime()) return "overdue";
    return due.at.getTime() <= weekAhead.getTime() ? "due_soon" : "later";
  }
  if (due.on < localDate(now, timeZone)) return "overdue";
  return due.on <= localDate(weekAhead, timeZone) ? "due_soon" : "later";
}

/** "Due December 14, 2026", "Due November 21, 2026 at 6:30 PM EST", or "No deadline". */
export function describeDue(due: Due, timeZone: string): string {
  if (due === null) return "No deadline";
  return `Due ${due.kind === "instant" ? formatInstant(due.at, timeZone) : formatCalendarDate(due.on)}`;
}

/** The counts the Workspace header shows (D-134): Overdue and Due within 7 days. */
export function reminderCounts(reminders: readonly Reminder[]): { overdue: number; dueSoon: number } {
  return {
    overdue: reminders.filter((r) => r.group === "overdue").length,
    dueSoon: reminders.filter((r) => r.group === "due_soon").length,
  };
}

/** The open Reminders on one record, for its own page (D-134). */
export function remindersOn(reminders: readonly Reminder[], record: Pick<ReminderRecord, "kind" | "id">): Reminder[] {
  return reminders.filter((r) => r.record.kind === record.kind && r.record.id === record.id);
}

function openedSince(actions: readonly ReminderAction[], subject: string, since: Date | null): boolean {
  return actions.some(
    (action) => action.kind === "opened" && action.subject === subject && (since === null || action.recordedAt >= since),
  );
}

function answeredSince(actions: readonly ReminderAction[], key: string, since: Date | null): boolean {
  return actions.some(
    (action) => action.kind === "no_action_needed" && action.subject === key && (since === null || action.recordedAt >= since),
  );
}

const GROUP_ORDER: Record<ReminderGroup, number> = { overdue: 0, due_soon: 1, later: 2 };

function byUrgency(a: Reminder, b: Reminder): number {
  return (
    GROUP_ORDER[a.group] - GROUP_ORDER[b.group] ||
    dueOrder(a.due) - dueOrder(b.due) ||
    a.record.name.localeCompare(b.record.name) ||
    a.code.localeCompare(b.code)
  );
}

/** Dates sort as the start of their day in UTC: close enough to order a list; no deadline sorts last. */
function dueOrder(due: Due): number {
  if (due === null) return Number.POSITIVE_INFINITY;
  return due.kind === "instant" ? due.at.getTime() : Date.parse(`${due.on}T00:00:00Z`);
}
