import { withChapter } from "@/server/associations/governing-chapter";
import { siteStatus, type SiteStatus } from "@/server/associations/site-status";
import { clockTime, localInstant } from "@/server/clock/calendar";
import type { Database, Tx } from "@/server/db/database";
import type { BidRequestState, MeetingKind, MeetingType } from "@/server/db/schema.generated";
import { accessibilityWarning } from "@/server/files/pdf-accessibility";
import {
  agendaDocuments,
  changedParts,
  publishedVersions,
  withdrawals,
  workingContent,
  type AgendaDocument,
  type AgendaEntry,
  type NoticeContent,
  type NoticePart,
  type VersionRow,
  type WithdrawalRow,
} from "./content";
import {
  deadlineOf,
  meetingDocumentDeadline,
  type DocumentDeadline,
  type NoticeDeadline,
  type NoticeSettings,
} from "./deadline";
import { placement, placementRule, type Placement, type PlacementRule } from "./document-placement";
import { ownerQuestionsWarningFor } from "./owner-questions";
import type { Quarter } from "./quarterly";
import { loadDutyChecklist, type DutyChecklist } from "./duty-checklist";
import { firstPostedOnPreviousWebsite, previousWebsitePostings, type PreviousWebsitePosting } from "./previous-website";

export type { PreviousWebsitePosting } from "./previous-website";

export type { DutyChecklist, DutyChecklistLine } from "./duty-checklist";

export type { AgendaDocument, AgendaDocumentVersion, AgendaEntry, NoticeContent, NoticePart } from "./content";

/**
 * What the Workspace shows of Notices: each working copy, every published
 * version with its publication record, and any withdrawal (D-010, D-011, D-081).
 */

/** A Publish, as the Workspace records it (D-010, D-077). */
export interface PublishedVersion {
  version: number;
  publishedAt: Date;
  publisher: { id: string; name: string };
  authorisingDirector: string;
  /** Why it was an emergency (D-078). Shown only in the Workspace. */
  emergencyReason: string | null;
  /** The calculated deadline this version was checked against; null for an emergency. */
  websiteDeadline: Date | null;
  /** Whether it was published late, after its warning was acknowledged. Shown only in the Workspace. */
  late: boolean;
}

/** A published version: its publication record and what it said. */
export interface NoticeVersionRecord extends PublishedVersion {
  content: NoticeContent;
}

/** A withdrawal and who made it (D-011). Who withdrew it stays in the Workspace. */
export interface NoticeWithdrawal {
  withdrawnAt: Date;
  withdrawnBy: { id: string; name: string };
  reason: string;
}

export interface NoticeSummary {
  id: string;
  meetingType: MeetingType;
  meetingKind: MeetingKind;
  /** The working copy's meeting: the published one, unless a correction is waiting. */
  meetingDate: string;
  startTime: string;
  place: string;
  /** The latest version, or null while the Notice is a draft. */
  published: PublishedVersion | null;
  /** When version 1 was published, or null while the Notice is a draft. */
  firstPublishedAt: Date | null;
  withdrawal: NoticeWithdrawal | null;
  /** What the working copy changes from the latest version, waiting to be published as a correction. */
  unpublishedChanges: NoticePart[];
  /**
   * When the meeting was first posted on the previous website, by the latest
   * record, or null (D-144). With it, a late check shows "Noticed earlier on the
   * previous website" in place of the late warning.
   */
  firstPostedOnPreviousWebsite: Date | null;
}

/**
 * The recording of a meeting held by video conference, as an Association
 * document tied to its Notice (D-265): a condominium's under Meeting
 * recordings, a Chapter 720 Association's under Other documents.
 */
export interface NoticeRecording {
  documentId: string;
  section: "recordings" | "other_documents";
  title: string;
  /** Owners see it: its latest version is Published and wasn't removed. */
  posted: boolean;
}

export interface NoticeDetail extends NoticeSummary {
  /** The working copy held by video conference (D-265), with its meeting link and conference telephone number. */
  videoConference: boolean;
  meetingLink: string | null;
  conferencePhone: string | null;
  /** The meeting's recording, once one is Published from the Notice; null before. */
  recording: NoticeRecording | null;
  remoteJoining: string | null;
  otherInformation: string | null;
  authorisingDirector: string | null;
  /** The working copy's reason for an emergency (D-078). */
  emergencyReason: string | null;
  relatedNoticeId: string | null;
  /** A special Members' Meeting's purposes (§ 720.306(4)), as the working copy has them. */
  purposes: string | null;
  /** The Notice of the meeting an adjourned Members' Meeting continues. */
  adjournedFromNoticeId: string | null;
  /** An adjourned meeting's new date, time and place were announced before adjournment (§ 720.306(7)). */
  announcedBeforeAdjournment: boolean;
  /**
   * The signed notice affidavits, oldest first: a Members' Meeting's, never Published (L-15, D-092), or any
   * condominium Notice's, each Published under Affidavits (D-275).
   */
  affidavits: NoticeAffidavit[];
  /** Every record of an earlier posting on the previous website, oldest first (D-144). Never Published (D-092). */
  previousWebsitePostings: PreviousWebsitePosting[];
  /** The working copy's agenda, each item with its documents and, for a Bid Request item, its Bid Request (D-076). */
  agenda: NoticeAgendaItem[];
  /** Every published version, oldest first. */
  versions: NoticeVersionRecord[];
  /** The Association's facts the deadline is worked out from. */
  timeZone: string;
  settings: NoticeSettings;
  /**
   * Whether the bylaws set their own Members' Meeting notice rule. When they
   * don't, § 720.306(5)'s affidavit applies, and the Workspace asks for it (L-15).
   */
  membersMeetingBylawsOwnRule: boolean;
  siteStatus: SiteStatus;
  /**
   * The quarter whose Board Meetings have no Owner questions item if the working
   * copy were published now (D-267), or null. A warning only.
   */
  ownerQuestionsWarning: Quarter | null;
}

/** One upload of a Members' Meeting's signed notice affidavit (D-079, L-15). */
export interface NoticeAffidavit {
  version: number;
  fileId: string;
  fileName: string | null;
  uploadedAt: Date;
  uploader: { id: string; name: string };
  /** A condominium's affidavit, Published under Affidavits as it was uploaded (D-275); null for Chapter 720. */
  associationDocumentId: string | null;
}

/**
 * A document on the working copy's agenda as the Workspace shows it: where it
 * goes once the item's rule is applied (D-080), and the D-159 warning on its
 * latest version, which owners never see.
 */
export interface NoticeAgendaDocument extends AgendaDocument {
  rule: PlacementRule;
  placement: Placement;
  accessibilityWarning: string | null;
}

/** A Bid Request item's Bid Request. A Cancelled one flags the item (D-082). */
export interface AgendaBidRequest {
  id: string;
  title: string;
  state: BidRequestState;
}

export interface NoticeAgendaItem extends AgendaEntry {
  documents: NoticeAgendaDocument[];
  bidRequest: AgendaBidRequest | null;
}

/** Every Notice, latest meeting first. */
export async function listNotices(database: Database, associationId: string): Promise<NoticeSummary[]> {
  return database.inAssociation(associationId, async (tx) => {
    const notices = await tx
      .selectFrom("notice")
      .select("id")
      .where("associationId", "=", associationId)
      .orderBy("meetingDate", "desc")
      .orderBy("startTime", "desc")
      .orderBy("createdAt", "desc")
      .execute();
    const versions = await publishedVersions(tx, associationId);
    const withdrawn = await withdrawals(tx, associationId);
    const postings = await previousWebsitePostings(tx, associationId);
    const summaries: NoticeSummary[] = [];
    for (const { id } of notices) {
      const working = (await workingContent(tx, id))!;
      summaries.push(summary(working, versions.get(id) ?? [], withdrawn.get(id), postings.get(id) ?? []));
    }
    return summaries;
  });
}

export async function getNotice(
  database: Database,
  associationId: string,
  noticeId: string,
): Promise<NoticeDetail | null> {
  return database.inAssociation(associationId, async (tx) => {
    const working = await workingContent(tx, noticeId);
    if (!working) return null;
    const versions = (await publishedVersions(tx, associationId, noticeId)).get(noticeId) ?? [];
    const withdrawal = (await withdrawals(tx, associationId, noticeId)).get(noticeId);
    const postings = (await previousWebsitePostings(tx, associationId, noticeId)).get(noticeId) ?? [];
    const documents = await agendaDocuments(tx, noticeId);
    const bidRequestIds = working.agenda.flatMap((item) => (item.bidRequestId ? [item.bidRequestId] : []));
    const bidRequests = new Map(
      bidRequestIds.length === 0
        ? []
        : (
            await tx
              .selectFrom("bidRequest")
              .select(["id", "title", "state"])
              .where("id", "in", bidRequestIds)
              .execute()
          ).map((row) => [row.id, row]),
    );

    const association = await tx
      .selectFrom("association")
      .select([
        "timeZone",
        "membersMeetingNoticeDays",
        "boardMeetingBylawsOwnRule",
        "membersMeetingBylawsOwnRule",
        "governingChapter",
      ])
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow()
      .then(withChapter);
    const affidavits = await tx
      .selectFrom("noticeAffidavit")
      .innerJoin("storedFile", "storedFile.id", "noticeAffidavit.fileId")
      .select([
        "noticeAffidavit.version",
        "noticeAffidavit.fileId",
        "storedFile.fileName",
        "noticeAffidavit.uploadedAt",
        "noticeAffidavit.uploaderId",
        "noticeAffidavit.uploaderName",
        "noticeAffidavit.associationDocumentId",
      ])
      .where("noticeAffidavit.noticeId", "=", noticeId)
      .orderBy("noticeAffidavit.version")
      .execute();

    return {
      ...summary(working, versions, withdrawal, postings),
      videoConference: working.videoConference,
      meetingLink: working.meetingLink,
      conferencePhone: working.conferencePhone,
      recording: await noticeRecording(tx, noticeId),
      remoteJoining: working.remoteJoining,
      otherInformation: working.otherInformation,
      authorisingDirector: working.authorisingDirector,
      emergencyReason: working.emergencyReason,
      relatedNoticeId: working.relatedNoticeId,
      purposes: working.purposes,
      adjournedFromNoticeId: working.adjournedFromNoticeId,
      announcedBeforeAdjournment: working.announcedBeforeAdjournment,
      affidavits: affidavits.map((row) => ({
        version: row.version,
        fileId: row.fileId,
        fileName: row.fileName,
        uploadedAt: row.uploadedAt,
        uploader: { id: row.uploaderId, name: row.uploaderName },
        associationDocumentId: row.associationDocumentId,
      })),
      previousWebsitePostings: postings,
      agenda: working.agenda.map((item) => {
        const rule = placementRule(working.meetingType, item.kind);
        return {
          ...item,
          bidRequest: item.bidRequestId ? (bidRequests.get(item.bidRequestId) ?? null) : null,
          documents: (documents.get(item.id) ?? []).map((document) => {
            const latest = document.versions.at(-1)!;
            return {
              ...document,
              rule,
              placement: placement(rule, document),
              accessibilityWarning: accessibilityWarning({ hasTextLayer: latest.hasTextLayer, tagged: latest.isTagged }),
            };
          }),
        };
      }),
      versions: versions.map((row) => ({ ...publicationRecord(row), content: row.content })),
      timeZone: association.timeZone,
      settings: {
        governingChapter: association.governingChapter,
        membersMeetingNoticeDays: association.membersMeetingNoticeDays,
        boardMeetingBylawsOwnRule: association.boardMeetingBylawsOwnRule,
      },
      membersMeetingBylawsOwnRule: association.membersMeetingBylawsOwnRule,
      siteStatus: await siteStatus(tx, associationId),
      ownerQuestionsWarning: await ownerQuestionsWarningFor(tx, associationId, working),
    };
  });
}

/** The recording Published from a Notice, if there is one, and whether owners see it (D-265). */
async function noticeRecording(tx: Tx, noticeId: string): Promise<NoticeRecording | null> {
  const versions = await tx
    .selectFrom("associationDocument as document")
    .innerJoin("associationDocumentVersion as version", "version.documentId", "document.id")
    .leftJoin("associationDocumentPublication as publication", "publication.documentVersionId", "version.id")
    .leftJoin("associationDocumentRemoval as removal", "removal.documentVersionId", "version.id")
    .select(["document.id", "document.section", "version.title", "publication.publishedAt", "removal.removedAt"])
    .where("document.noticeId", "=", noticeId)
    .orderBy("version.version", "desc")
    .execute();
  const [latest] = versions;
  if (!latest) return null;
  // Owners see the latest Published version, unless it was removed.
  const shown = versions.find((version) => version.publishedAt !== null);
  return {
    documentId: latest.id,
    section: latest.section === "recordings" ? "recordings" : "other_documents",
    title: latest.title,
    posted: shown !== undefined && shown.removedAt === null,
  };
}

function summary(
  working: NoticeContent & { id: string },
  versions: VersionRow[],
  withdrawal: WithdrawalRow | undefined,
  postings: readonly PreviousWebsitePosting[],
): NoticeSummary {
  const latest = versions.at(-1);
  return {
    id: working.id,
    meetingType: working.meetingType,
    meetingKind: working.meetingKind,
    meetingDate: working.meetingDate,
    startTime: clockTime(working.startTime),
    place: working.place,
    published: latest ? publicationRecord(latest) : null,
    firstPublishedAt: versions[0]?.publishedAt ?? null,
    withdrawal: withdrawal
      ? {
          withdrawnAt: withdrawal.withdrawnAt,
          withdrawnBy: { id: withdrawal.withdrawnById, name: withdrawal.withdrawnByName },
          reason: withdrawal.reason,
        }
      : null,
    // A withdrawn Notice takes no more changes, so nothing is waiting.
    unpublishedChanges: latest && !withdrawal ? changedParts(latest.content, working) : [],
    firstPostedOnPreviousWebsite: firstPostedOnPreviousWebsite(postings),
  };
}

function publicationRecord(row: VersionRow): PublishedVersion {
  return {
    version: row.version,
    publishedAt: row.publishedAt,
    publisher: { id: row.publisherId, name: row.publisherName },
    authorisingDirector: row.authorisingDirector,
    emergencyReason: row.emergencyReason,
    websiteDeadline: row.websiteDeadline,
    late: row.late,
  };
}

/**
 * The deadline the working copy would be checked against if published at
 * `publishAt` (D-077): for a Board Meeting 48 hours, 14 days when a flag needs
 * it, or none in an emergency; for a Members' Meeting 14 days with the bylaws'
 * delivery deadline, or 48 hours for an adjourned one, or none once its
 * adjournment announced the new meeting. Noticed earlier on the previous
 * website, a late check is noted rather than warned of (D-144).
 */
export function workingDeadline(notice: NoticeDetail, publishAt: Date): NoticeDeadline {
  return deadlineOf(notice, {
    startsAt: localInstant(notice.meetingDate, notice.startTime, notice.timeZone),
    timeZone: notice.timeZone,
    settings: notice.settings,
    publishAt,
    firstPostedOnPreviousWebsite: notice.firstPostedOnPreviousWebsite,
  });
}

/**
 * The deadline a posted document of this Notice is checked against if
 * Published at `publishAt` (D-080): for the meeting as published, or as drafted
 * until then. The Notice's own on a Board Meeting; null in an emergency.
 */
export function postedDocumentDeadline(notice: NoticeDetail, publishAt: Date): DocumentDeadline {
  const meeting = notice.versions.at(-1)?.content ?? { ...notice, agenda: notice.agenda };
  return meetingDocumentDeadline(
    { ...meeting, startsAt: localInstant(meeting.meetingDate, meeting.startTime, notice.timeZone) },
    { timeZone: notice.timeZone, settings: notice.settings },
    publishAt,
  );
}

/**
 * A published Notice's notice duty checklist as it stands at `now` (D-079,
 * D-135), or null while it is a draft.
 */
export async function getDutyChecklist(
  database: Database,
  associationId: string,
  noticeId: string,
  now: Date,
): Promise<DutyChecklist | null> {
  return database.inAssociation(associationId, (tx) => loadDutyChecklist(tx, associationId, noticeId, now));
}
