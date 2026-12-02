import { siteStatus } from "@/server/associations/site-status";
import { clockTime, localDate, localInstant } from "@/server/clock/calendar";
import type { Database, Tx } from "@/server/db/database";
import type { MeetingKind, MeetingType } from "@/server/db/schema.generated";
import type { FileStore, StoredFile } from "@/server/files/file-store";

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
    ])
    .where("id", "=", associationId)
    .executeTakeFirst();
}

// ---------------------------------------------------------------------------
// Notices (D-077, D-081)
// ---------------------------------------------------------------------------

/**
 * A Notice as the Notices Page shows it: its latest published version. It never
 * carries the publisher, the authorising director or any late warning (D-010,
 * D-077), so a page can't show them by mistake.
 */
export interface PublicNotice {
  noticeId: string;
  meetingType: MeetingType;
  meetingKind: MeetingKind;
  meetingDate: string;
  startTime: string;
  place: string;
  remoteJoining: string | null;
  otherInformation: string | null;
  publishedAt: Date;
  agenda: { position: number; title: string; description: string | null }[];
}

/** The cache tag of an Association's Notices Page data, purged on Publish (D-119). */
export function publicNoticesTag(associationId: string): string {
  return `public-notices:${associationId}`;
}

/** The latest published version of each of a live Association's Notices. */
export async function loadPublicNotices(database: Database, associationId: string): Promise<PublicNotice[]> {
  return database.inAssociation(associationId, async (tx) => {
    if ((await siteStatus(tx, associationId)) !== "live") return [];
    const rows = await tx
      .selectFrom("noticeVersion as version")
      .select([
        "version.id",
        "version.noticeId",
        "version.meetingType",
        "version.meetingKind",
        "version.meetingDate",
        "version.startTime",
        "version.place",
        "version.remoteJoining",
        "version.otherInformation",
        "version.publishedAt",
      ])
      .where("version.associationId", "=", associationId)
      .where(({ not, exists, selectFrom }) =>
        not(
          exists(
            selectFrom("noticeVersion as later")
              .select("later.id")
              .whereRef("later.noticeId", "=", "version.noticeId")
              .whereRef("later.version", ">", "version.version"),
          ),
        ),
      )
      .execute();
    if (rows.length === 0) return [];

    const items = await tx
      .selectFrom("noticeVersionAgendaItem")
      .select(["noticeVersionId", "position", "title", "description"])
      .where(
        "noticeVersionId",
        "in",
        rows.map((row) => row.id),
      )
      .orderBy("position")
      .execute();

    return rows.map(({ id, startTime, ...row }) => ({
      ...row,
      startTime: clockTime(startTime),
      agenda: items
        .filter((item) => item.noticeVersionId === id)
        .map(({ position, title, description }) => ({ position, title, description })),
    }));
  });
}

export interface ArrangedNotices {
  /** Meetings from today on, soonest first. */
  upcoming: PublicNotice[];
  /** Meetings before today, latest first. Ticket 05 limits them to 12 months (D-081). */
  past: PublicNotice[];
  /** The homepage's next meeting: the earliest upcoming Notice (D-081). */
  next: PublicNotice | null;
}

/**
 * Splits Notices into "Upcoming" and "Past notices" at the start of today in the
 * Association's time zone, so a meeting stays upcoming, with its joining details
 * at the top of the page, for the whole of its day.
 */
export function arrangeNotices(notices: PublicNotice[], now: Date, timeZone: string): ArrangedNotices {
  const today = localDate(now, timeZone);
  const startsAt = (notice: PublicNotice) => localInstant(notice.meetingDate, notice.startTime, timeZone).getTime();
  const upcoming = notices.filter((notice) => notice.meetingDate >= today).sort((a, b) => startsAt(a) - startsAt(b));
  const past = notices.filter((notice) => notice.meetingDate < today).sort((a, b) => startsAt(b) - startsAt(a));
  return { upcoming, past, next: upcoming[0] ?? null };
}
