import { randomUUID } from "node:crypto";

import { sql } from "kysely";

import { clockTime, localDate } from "@/server/clock/calendar";
import { CommandRefused, defineCommand, type CommandContext } from "@/server/commands/command";
import type { Database, Tx } from "@/server/db/database";
import type { MeetingType } from "@/server/db/schema.generated";
import { workspaceOrigin } from "@/server/env";
import type { FileStore, StoredFile } from "@/server/files/file-store";
import { withdrawals } from "@/server/notices/content";
import {
  hashShareLinkToken,
  isShareLinkExpiry,
  isShareLinkTokenShaped,
  newShareLinkToken,
  shareLinkExpiresOn,
  shareLinkExpiryLabel,
  shareLinkStatus,
  type ShareLinkExpiry,
  type ShareLinkStatus,
} from "./share-link";

/**
 * Sending a Board Packet (D-055, D-127). A Manager sends a frozen version as a
 * PDF download, a share link, or both; each records when, how and by whom, and
 * a version with either has been sent.
 *
 * A share link opens one version read-only, with no login, at
 * app.<HOA domain>/p/<token>. Its token is shown once and kept only as a hash.
 * Every open is checked against the database, so a link turned off or expired
 * stops at once, and counted with nothing about who opened it.
 */

export function shareLinkUrl(token: string): string {
  return `${workspaceOrigin()}/p/${token}`;
}

/** A Board Packet version of this Association, with the meeting it is for. */
async function packetVersion(tx: Tx, associationId: string, boardPacketVersionId: string) {
  return tx
    .selectFrom("boardPacketVersion as p")
    .innerJoin("noticeVersion as v", "v.id", "p.noticeVersionId")
    .select(["p.id", "p.noticeId", "p.version", "p.fileId", "v.meetingDate"])
    .where("p.id", "=", boardPacketVersionId)
    .where("p.associationId", "=", associationId)
    .executeTakeFirst();
}

async function today({ tx, associationId, now }: CommandContext): Promise<string> {
  const { timeZone } = await tx
    .selectFrom("association")
    .select("timeZone")
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  return localDate(now, timeZone);
}

// ---------------------------------------------------------------------------
// PDF download
// ---------------------------------------------------------------------------

/**
 * A Manager downloads a version's PDF to send it as they do today (D-055). The
 * file is the frozen one, unchanged; the download is recorded as a send.
 */
export const downloadBoardPacket = defineCommand<
  { associationId: string; boardPacketVersionId: string },
  { file: StoredFile; bytes: Uint8Array }
>({
  name: "board_packet.download",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, { associationId, boardPacketVersionId }) {
    const { tx, actor, now } = context;
    const packet = await packetVersion(tx, associationId, boardPacketVersionId);
    if (!packet) throw new CommandRefused(this.name, "There is no such Board Packet version.");
    const found = await context.readFile(packet.fileId);
    if (!found) throw new Error(`Board Packet file ${packet.fileId} is missing.`);
    await tx
      .insertInto("boardPacketDownload")
      .values({
        id: randomUUID(),
        associationId,
        boardPacketVersionId,
        downloadedAt: now,
        downloaderId: actor.id,
        downloaderName: actor.name,
      })
      .execute();
    return {
      output: found,
      audit: { noticeId: packet.noticeId, boardPacketVersionId, version: packet.version, fileId: packet.fileId },
    };
  },
});

// ---------------------------------------------------------------------------
// Share links
// ---------------------------------------------------------------------------

/**
 * A share link to one version (D-055, D-127). It opens until the end of the
 * chosen day: 7 days after the meeting by default, or the meeting date, or 30
 * days after. The link is returned this once; only its token's hash is kept.
 */
export const createShareLink = defineCommand<
  { associationId: string; boardPacketVersionId: string; expiry: string },
  { shareLinkId: string; url: string; expiresOn: string }
>({
  name: "board_packet.create_share_link",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, { associationId, boardPacketVersionId, expiry }) {
    const { tx, actor, now } = context;
    if (!isShareLinkExpiry(expiry)) throw new CommandRefused(this.name, "Choose when the link expires.");
    const packet = await packetVersion(tx, associationId, boardPacketVersionId);
    if (!packet) throw new CommandRefused(this.name, "There is no such Board Packet version.");
    if ((await withdrawals(tx, associationId, packet.noticeId)).has(packet.noticeId)) {
      throw new CommandRefused(this.name, "This Notice was withdrawn, so its Board Packet can't be shared.");
    }
    const expiresOn = shareLinkExpiresOn(packet.meetingDate, expiry);
    if (expiresOn < (await today(context))) {
      throw new CommandRefused(
        this.name,
        `A link expiring ${shareLinkExpiryLabel(expiry).toLowerCase()} would already have expired. Choose a later expiry.`,
      );
    }

    const token = newShareLinkToken();
    const shareLinkId = randomUUID();
    await tx
      .insertInto("boardPacketShareLink")
      .values({
        id: shareLinkId,
        associationId,
        boardPacketVersionId,
        tokenHash: hashShareLinkToken(token),
        expiry,
        expiresOn,
        createdAt: now,
        creatorId: actor.id,
        creatorName: actor.name,
      })
      .execute();
    return {
      output: { shareLinkId, url: shareLinkUrl(token), expiresOn },
      audit: { noticeId: packet.noticeId, boardPacketVersionId, version: packet.version, shareLinkId, expiry, expiresOn },
    };
  },
});

/** A Manager turns a share link off (D-055): it stops opening at once, for good. */
export const turnOffShareLink = defineCommand<{ associationId: string; shareLinkId: string }, void>({
  name: "board_packet.turn_off_share_link",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, actor, now }, { associationId, shareLinkId }) {
    const link = await tx
      .selectFrom("boardPacketShareLink as l")
      .innerJoin("boardPacketVersion as p", "p.id", "l.boardPacketVersionId")
      .leftJoin("boardPacketShareLinkOff as off", "off.shareLinkId", "l.id")
      .select(["l.id", "l.boardPacketVersionId", "p.noticeId", "p.version", "off.turnedOffAt"])
      .where("l.id", "=", shareLinkId)
      .where("l.associationId", "=", associationId)
      .executeTakeFirst();
    if (!link) throw new CommandRefused(this.name, "There is no such share link.");
    if (link.turnedOffAt) throw new CommandRefused(this.name, "This share link is already turned off.");
    await tx
      .insertInto("boardPacketShareLinkOff")
      .values({ shareLinkId, associationId, turnedOffAt: now, turnedOffById: actor.id, turnedOffByName: actor.name })
      .execute();
    return {
      output: undefined,
      audit: { noticeId: link.noticeId, boardPacketVersionId: link.boardPacketVersionId, version: link.version, shareLinkId },
    };
  },
});

// ---------------------------------------------------------------------------
// The viewer: no login, checked against the database on every open
// ---------------------------------------------------------------------------

/** What a share link shows when it opens. */
export interface SharedBoardPacket {
  associationName: string;
  meetingType: MeetingType;
  meetingDate: string;
  startTime: string;
  timeZone: string;
  version: number;
  producedAt: Date;
  pageCount: number;
  sizeBytes: number;
  expiresOn: string;
}

export type ShareLinkOpening = { status: "open"; packet: SharedBoardPacket } | { status: Exclude<ShareLinkStatus, "open"> | "unknown" };

interface FoundLink {
  associationId: string;
  shareLinkId: string;
  status: ShareLinkStatus;
  fileId: string;
  packet: SharedBoardPacket;
}

/**
 * The link a token names, as it stands now, read in its Association's scope; null
 * for no such link. An Association that has left Mercurius HOA shares nothing,
 * so its links open as if there were none (D-073).
 */
async function findLink(database: Database, token: string, now: Date, then?: (tx: Tx, link: FoundLink) => Promise<void>) {
  if (!isShareLinkTokenShaped(token)) return null;
  const tokenHash = hashShareLinkToken(token);
  const associationId = await database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string | null }>`
      select public.association_id_for_share_link(${tokenHash}) as id
    `.execute(tx);
    return rows[0]?.id ?? null;
  });
  if (!associationId) return null;

  return database.inAssociation(associationId, async (tx) => {
    const { rows: readOnly } = await sql<{ readOnly: boolean }>`
      select public.association_read_only(${associationId}::uuid) as "readOnly"
    `.execute(tx);
    if (readOnly[0]?.readOnly) return null;
    const row = await tx
      .selectFrom("boardPacketShareLink as l")
      .innerJoin("boardPacketVersion as p", "p.id", "l.boardPacketVersionId")
      .innerJoin("noticeVersion as v", "v.id", "p.noticeVersionId")
      .innerJoin("storedFile as f", "f.id", "p.fileId")
      .innerJoin("association as a", "a.id", "l.associationId")
      .leftJoin("boardPacketShareLinkOff as off", "off.shareLinkId", "l.id")
      .select([
        "l.id",
        "l.expiresOn",
        "off.turnedOffAt",
        "a.legalName",
        "a.timeZone",
        "v.meetingType",
        "v.meetingDate",
        "v.startTime",
        "p.version",
        "p.producedAt",
        "p.pageCount",
        "p.fileId",
        "f.sizeBytes",
      ])
      .where("l.tokenHash", "=", tokenHash)
      .executeTakeFirst();
    if (!row) return null;
    const link: FoundLink = {
      associationId,
      shareLinkId: row.id,
      status: shareLinkStatus({ expiresOn: row.expiresOn, turnedOff: row.turnedOffAt !== null }, localDate(now, row.timeZone)),
      fileId: row.fileId,
      packet: {
        associationName: row.legalName,
        meetingType: row.meetingType,
        meetingDate: row.meetingDate,
        startTime: clockTime(row.startTime),
        timeZone: row.timeZone,
        version: row.version,
        producedAt: row.producedAt,
        pageCount: row.pageCount,
        sizeBytes: Number(row.sizeBytes),
        expiresOn: row.expiresOn,
      },
    };
    await then?.(tx, link);
    return link;
  });
}

/**
 * Opens a share link: what it shows if it opens, and the open counted, with no
 * IP address or device (D-127). A link expired or turned off shows nothing of
 * the packet and isn't counted.
 */
export async function openShareLink(database: Database, token: string, now: Date): Promise<ShareLinkOpening> {
  const link = await findLink(database, token, now, async (tx, found) => {
    if (found.status !== "open") return;
    await tx
      .insertInto("boardPacketShareOpen")
      .values({ associationId: found.associationId, shareLinkId: found.shareLinkId, openedAt: now })
      .execute();
  });
  if (!link) return { status: "unknown" };
  if (link.status !== "open") return { status: link.status };
  return { status: "open", packet: link.packet };
}

/**
 * The frozen PDF behind an open share link, to view or download; null if the
 * link doesn't open now. Checked as an open is, but not counted again: the
 * viewer page counted it.
 */
export async function sharedBoardPacketFile(
  database: Database,
  files: FileStore,
  token: string,
  now: Date,
): Promise<{ file: StoredFile; bytes: Uint8Array } | null> {
  let found: { file: StoredFile; bytes: Uint8Array } | null = null;
  await findLink(database, token, now, async (tx, link) => {
    if (link.status === "open") found = await files.read(tx, link.fileId);
  });
  return found;
}

export type { ShareLinkExpiry };
