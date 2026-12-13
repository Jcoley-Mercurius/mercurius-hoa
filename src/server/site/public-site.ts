import { wordsFor, type Words } from "@/lib/words";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { siteStatus } from "@/server/associations/site-status";
import { localDate, localInstant } from "@/server/clock/calendar";
import type { AgendaItemMarks } from "@/lib/agenda";
import type { Database, Tx } from "@/server/db/database";
import type { MeetingKind, MeetingType } from "@/server/db/schema.generated";
import type { FileStore, StoredFile } from "@/server/files/file-store";
import { publishedVersions, withdrawals, type VersionRow } from "@/server/notices/content";
import { postedMeetingDocuments } from "@/server/owner-area/meeting-documents";
import { isShown } from "@/server/owner-area/visibility";

/** What the Public Site shows of an Association (D-066, D-072). */
export interface PublicSite {
  associationId: string;
  /** The Association's time zone (D-069), which its meetings' times are read in. */
  timeZone: string;
  displayName: string;
  description: string | null;
  /** The homepage photo, served at /photo/<fileId>, with what a screen reader says in its place. */
  photo: { fileId: string; altText: string } | null;
  demo: boolean;
  /** Its governing chapter (D-258), which chooses its document catalog (D-266). */
  chapter: GoverningChapter;
  /** The words its copy uses for Parcel, Parcel Owner and Members' Meeting (D-257). */
  words: Words;
  firm: {
    name: string;
    address: string | null;
    phone: string | null;
    email: string | null;
  };
}

/**
 * The Public Site an address serves, or null when it serves nothing: no such
 * subdomain, or an Association that hasn't launched or is offline (D-071).
 */
export async function loadPublicSite(database: Database, subdomain: string): Promise<PublicSite | null> {
  const associationId = await database.associationIdForSubdomain(subdomain);
  if (!associationId) return null;

  return database.inAssociation(associationId, async (tx) => {
    const row = await liveHomepage(tx, associationId);
    // Launch requires the name on the website and firm name, so a live site has both.
    if (!row?.displayName || !row.firmName) return null;
    return {
      associationId,
      timeZone: row.timeZone,
      displayName: row.displayName,
      description: row.homepageDescription,
      photo:
        row.homepagePhotoFileId && row.homepagePhotoAltText
          ? { fileId: row.homepagePhotoFileId, altText: row.homepagePhotoAltText }
          : null,
      demo: row.demo,
      chapter: row.governingChapter as GoverningChapter,
      words: wordsFor(row.governingChapter as GoverningChapter),
      firm: { name: row.firmName, address: row.firmAddress, phone: row.firmPhone, email: row.firmEmail },
    };
  });
}

/**
 * The homepage photo an address serves: only the current photo of a live site,
 * so a replaced photo or a site taken offline serves nothing.
 */
export async function loadPublicPhoto(
  database: Database,
  files: FileStore,
  subdomain: string,
  fileId: string,
): Promise<{ file: StoredFile; bytes: Uint8Array } | null> {
  const associationId = await database.associationIdForSubdomain(subdomain);
  if (!associationId) return null;
  return database.inAssociation(associationId, async (tx) => {
    const row = await liveHomepage(tx, associationId);
    if (!row?.homepagePhotoFileId || row.homepagePhotoFileId !== fileId) return null;
    return files.read(tx, fileId);
  });
}

async function liveHomepage(tx: Tx, associationId: string) {
  if ((await siteStatus(tx, associationId)) !== "live") return null;
  return tx
    .selectFrom("association")
    .select([
      "displayName",
      "homepageDescription",
      "homepagePhotoFileId",
      "homepagePhotoAltText",
      "demo",
      "firmName",
      "firmAddress",
      "firmPhone",
      "firmEmail",
      "timeZone",
      "governingChapter",
    ])
    .where("id", "=", associationId)
    .executeTakeFirst();
}


// ---------------------------------------------------------------------------
// Notices (D-011, D-075, D-077, D-081)
// ---------------------------------------------------------------------------

/**
 * An Agenda Item as the Notices Page shows it: what it says, with its kind and
 * flags for the statements it prints (D-076). Not a petition's received date.
 */
export interface PublicAgendaItem extends AgendaItemMarks {
  position: number;
  title: string;
  description: string | null;
  /**
   * Whether the item has documents posted to the Owner Area today. The page says
   * so, behind a login (D-014, D-080); nothing about the documents themselves.
   * Only the current version carries it.
   */
  documentsPosted: boolean;
}

/**
 * One published version of a Notice as the Notices Page shows it. An emergency
 * shows as one, but its reason never leaves the Workspace (D-078).
 */
export interface PublicNoticeVersion {
  version: number;
  meetingType: MeetingType;
  meetingKind: MeetingKind;
  meetingDate: string;
  startTime: string;
  place: string;
  /** Held by video conference (D-265): the place is then the physical address, and the link and number are given. */
  videoConference: boolean;
  meetingLink: string | null;
  conferencePhone: string | null;
  remoteJoining: string | null;
  otherInformation: string | null;
  /** A special Members' Meeting's purposes (§ 720.306(4)). */
  purposes: string | null;
  /** The Notice of the meeting an adjourned Members' Meeting continues. */
  adjournedFromNoticeId: string | null;
  /** The new date, time and place were announced before the meeting adjourned (§ 720.306(7)). */
  announcedBeforeAdjournment: boolean;
  publishedAt: Date;
  agenda: PublicAgendaItem[];
}

/**
 * A Notice as the Notices Page shows it: its current version, every earlier one
 * with its own publish time, and any withdrawal with its reason. It never carries
 * the publisher, the authorising director, who withdrew it or any late warning
 * (D-010, D-077, D-081), so a page can't show them by mistake.
 */
export interface PublicNotice extends PublicNoticeVersion {
  noticeId: string;
  /** When version 1 was published: the original publish time (D-011). */
  firstPublishedAt: Date;
  /** Earlier versions, latest first. Empty unless the Notice has been corrected. */
  previousVersions: PublicNoticeVersion[];
  withdrawal: { withdrawnAt: Date; reason: string } | null;
  /** The related Notice the current version links to (D-075). */
  relatedNoticeId: string | null;
}

/**
 * The cache tag of an Association's Notices Page data, purged on Publish and
 * Withdraw (D-119), and when a meeting document is posted or removed.
 */
export function publicNoticesTag(associationId: string): string {
  return `public-notices:${associationId}`;
}

/** Every published Notice of a live Association, with all its versions. */
export async function loadPublicNotices(database: Database, associationId: string): Promise<PublicNotice[]> {
  return database.inAssociation(associationId, async (tx) => {
    if ((await siteStatus(tx, associationId)) !== "live") return [];
    const versions = await publishedVersions(tx, associationId);
    const withdrawn = await withdrawals(tx, associationId);
    // Which Notices are shown is worked out when the page is read (arrangeNotices),
    // and their documents go with them, so this takes every published Notice's.
    const posted = await postedMeetingDocuments(tx, associationId, null);
    return [...versions].map(([noticeId, rows]) => {
      const withDocuments = new Set((posted.get(noticeId) ?? []).map((document) => document.agendaItemId));
      const [current, ...previous] = rows.map((row, index) =>
        publicVersion(row, index === rows.length - 1 ? withDocuments : new Set()),
      ).reverse();
      const withdrawal = withdrawn.get(noticeId);
      return {
        noticeId,
        ...current!,
        firstPublishedAt: rows[0]!.publishedAt,
        previousVersions: previous,
        withdrawal: withdrawal ? { withdrawnAt: withdrawal.withdrawnAt, reason: withdrawal.reason } : null,
        relatedNoticeId: rows.at(-1)!.content.relatedNoticeId,
      };
    });
  });
}

/** Only what the Notices Page shows of a version: nothing of who published or authorised it. */
function publicVersion({ version, publishedAt, content }: VersionRow, withDocuments: Set<string>): PublicNoticeVersion {
  return {
    version,
    meetingType: content.meetingType,
    meetingKind: content.meetingKind,
    meetingDate: content.meetingDate,
    startTime: content.startTime,
    place: content.place,
    videoConference: content.videoConference,
    meetingLink: content.meetingLink,
    conferencePhone: content.conferencePhone,
    remoteJoining: content.remoteJoining,
    otherInformation: content.otherInformation,
    purposes: content.purposes,
    adjournedFromNoticeId: content.adjournedFromNoticeId,
    announcedBeforeAdjournment: content.announcedBeforeAdjournment,
    publishedAt,
    agenda: content.agenda.map((item) => ({
      position: item.position,
      title: item.title,
      description: item.description,
      kind: item.kind,
      closedSessionSubject: item.closedSessionSubject,
      assessment: item.assessment,
      assessmentNature: item.assessmentNature,
      parcelUseRuleChange: item.parcelUseRuleChange,
      ownerPetition: item.petitionReceivedOn !== null,
      proposedBudget: item.proposedBudget,
      conflictDisclosure: item.conflictDisclosure,
      documentsPosted: withDocuments.has(item.id),
    })),
  };
}

/** A related Notice, as the Notices Page links to it. */
export interface RelatedNotice {
  noticeId: string;
  meetingType: MeetingType;
  meetingKind: MeetingKind;
  meetingDate: string;
  startTime: string;
}

/**
 * A Notice the Notices Page shows today, with its related Notices both ways
 * (D-075). An adjourned meeting and the meeting it continues are related too.
 */
export interface ShownNotice extends PublicNotice {
  related: RelatedNotice[];
  /** The meeting an adjourned Members' Meeting continues, while it is shown (D-077). */
  adjournedFrom: RelatedNotice | null;
}

export interface ArrangedNotices {
  /** Meetings from today on, soonest first, withdrawn ones included and marked. */
  upcoming: ShownNotice[];
  /** Meetings before today, latest first, for 12 months after the meeting. */
  past: ShownNotice[];
  /** The homepage's next meeting: the earliest upcoming Notice not withdrawn (D-081). */
  next: ShownNotice | null;
}

/**
 * Arranges the Notices Page as of now (D-081). Which Notices are shown follows the
 * Owner Area visibility rule: 12 months after the meeting, or until the meeting
 * date for a withdrawn one. "Upcoming" and "Past notices" split at the start of
 * today in the Association's time zone, so a meeting stays upcoming, with its
 * joining details at the top of the page, for the whole of its day.
 */
export function arrangeNotices(notices: PublicNotice[], now: Date, timeZone: string): ArrangedNotices {
  const today = localDate(now, timeZone);
  const shownNotices = notices.filter((notice) =>
    isShown({ kind: "notice", meetingDate: notice.meetingDate, withdrawn: notice.withdrawal !== null }, today),
  );

  // A link shows on both Notices, as long as both are on the page.
  const links = (notice: PublicNotice) => [notice.relatedNoticeId, notice.adjournedFromNoticeId];
  const asRelated = ({ noticeId, meetingType, meetingKind, meetingDate, startTime }: PublicNotice): RelatedNotice => ({
    noticeId,
    meetingType,
    meetingKind,
    meetingDate,
    startTime,
  });
  const shown: ShownNotice[] = shownNotices.map((notice) => {
    const adjournedFrom = shownNotices.find((other) => other.noticeId === notice.adjournedFromNoticeId);
    return {
      ...notice,
      related: shownNotices
        .filter(
          (other) =>
            other.noticeId !== notice.noticeId &&
            (links(notice).includes(other.noticeId) || links(other).includes(notice.noticeId)),
        )
        .map(asRelated),
      adjournedFrom: adjournedFrom ? asRelated(adjournedFrom) : null,
    };
  });

  const startsAt = (notice: PublicNotice) => localInstant(notice.meetingDate, notice.startTime, timeZone).getTime();
  const upcoming = shown.filter((notice) => notice.meetingDate >= today).sort((a, b) => startsAt(a) - startsAt(b));
  const past = shown.filter((notice) => notice.meetingDate < today).sort((a, b) => startsAt(b) - startsAt(a));
  return { upcoming, past, next: upcoming.find((notice) => !notice.withdrawal) ?? null };
}
