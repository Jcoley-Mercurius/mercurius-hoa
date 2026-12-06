import { localDate } from "@/server/clock/calendar";
import type { Database } from "@/server/db/database";
import { changedParts, publishedVersions } from "@/server/notices/content";
import { shareLinkStatus, type ShareLinkExpiry, type ShareLinkStatus } from "./share-link";

/** A share link as the Workspace lists it (D-055): never its token, which isn't kept. */
export interface ShareLinkView {
  id: string;
  createdAt: Date;
  createdBy: string;
  expiry: ShareLinkExpiry;
  /** The last day it opens, in the Association's time zone. */
  expiresOn: string;
  status: ShareLinkStatus;
  turnedOff: { at: Date; by: string } | null;
  /** How many times it was opened: a plain number, with nothing about who (D-127). */
  opens: number;
}

/** A Board Packet version as the Workspace lists it (D-055, D-082). */
export interface BoardPacketVersionView {
  id: string;
  version: number;
  producedAt: Date;
  producedBy: string;
  /** The published Notice version whose agenda it prints. */
  noticeVersion: number;
  fileId: string;
  pageCount: number;
  sizeBytes: number;
  /** Each PDF download, a send (D-055), oldest first. */
  downloads: { at: Date; by: string }[];
  /** Its share links, oldest first. */
  shareLinks: ShareLinkView[];
  /** Downloaded or shared at least once. */
  sent: boolean;
  /** The Notice's agenda as last published differs from the one this version prints (D-082). */
  agendaChanged: boolean;
}

/** A Notice's Board Packet versions, newest first, with how each was sent, as of `now`. */
export async function listBoardPacketVersions(
  database: Database,
  associationId: string,
  noticeId: string,
  now: Date,
): Promise<BoardPacketVersionView[]> {
  return database.inAssociation(associationId, async (tx) => {
    const rows = await tx
      .selectFrom("boardPacketVersion")
      .innerJoin("noticeVersion", "noticeVersion.id", "boardPacketVersion.noticeVersionId")
      .innerJoin("storedFile", "storedFile.id", "boardPacketVersion.fileId")
      .select([
        "boardPacketVersion.id",
        "boardPacketVersion.version",
        "boardPacketVersion.producedAt",
        "boardPacketVersion.producerName",
        "boardPacketVersion.noticeVersionId",
        "noticeVersion.version as noticeVersion",
        "boardPacketVersion.fileId",
        "boardPacketVersion.pageCount",
        "storedFile.sizeBytes",
      ])
      .where("boardPacketVersion.noticeId", "=", noticeId)
      .orderBy("boardPacketVersion.version", "desc")
      .execute();
    if (rows.length === 0) return [];

    const ids = rows.map((row) => row.id);
    const [downloads, links, { timeZone }, versions] = await Promise.all([
      tx
        .selectFrom("boardPacketDownload")
        .select(["boardPacketVersionId", "downloadedAt", "downloaderName"])
        .where("boardPacketVersionId", "in", ids)
        .orderBy("downloadedAt")
        .execute(),
      tx
        .selectFrom("boardPacketShareLink as l")
        .leftJoin("boardPacketShareLinkOff as off", "off.shareLinkId", "l.id")
        .select((eb) => [
          "l.id",
          "l.boardPacketVersionId",
          "l.createdAt",
          "l.creatorName",
          "l.expiry",
          "l.expiresOn",
          "off.turnedOffAt",
          "off.turnedOffByName",
          eb
            .selectFrom("boardPacketShareOpen as o")
            .select((count) => count.fn.countAll<string>().as("opens"))
            .whereRef("o.shareLinkId", "=", "l.id")
            .as("opens"),
        ])
        .where("l.boardPacketVersionId", "in", ids)
        .orderBy("l.createdAt")
        .execute(),
      tx.selectFrom("association").select("timeZone").where("id", "=", associationId).executeTakeFirstOrThrow(),
      publishedVersions(tx, associationId, noticeId).then((byNotice) => byNotice.get(noticeId) ?? []),
    ]);

    const today = localDate(now, timeZone);
    const latest = versions.at(-1);
    const printed = new Map(versions.map((version) => [version.id, version.content]));

    return rows.map(({ producerName, sizeBytes, noticeVersionId, ...row }) => {
      const ownDownloads = downloads
        .filter((download) => download.boardPacketVersionId === row.id)
        .map((download) => ({ at: download.downloadedAt, by: download.downloaderName }));
      const shareLinks = links
        .filter((link) => link.boardPacketVersionId === row.id)
        .map(
          (link): ShareLinkView => ({
            id: link.id,
            createdAt: link.createdAt,
            createdBy: link.creatorName,
            expiry: link.expiry,
            expiresOn: link.expiresOn,
            status: shareLinkStatus({ expiresOn: link.expiresOn, turnedOff: link.turnedOffAt !== null }, today),
            turnedOff: link.turnedOffAt ? { at: link.turnedOffAt, by: link.turnedOffByName! } : null,
            opens: Number(link.opens ?? 0),
          }),
        );
      const content = printed.get(noticeVersionId);
      return {
        ...row,
        producedBy: producerName,
        sizeBytes: Number(sizeBytes),
        downloads: ownDownloads,
        shareLinks,
        sent: ownDownloads.length > 0 || shareLinks.length > 0,
        agendaChanged: Boolean(latest && content && changedParts(content, latest.content).includes("agenda")),
      };
    });
  });
}
