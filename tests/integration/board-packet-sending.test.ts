import { createHash } from "node:crypto";

import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";

import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { produceBoardPacket } from "@/server/board-packets/commands";
import { listBoardPacketVersions } from "@/server/board-packets/queries";
import {
  createShareLink,
  downloadBoardPacket,
  openShareLink,
  sharedBoardPacketFile,
  turnOffShareLink,
} from "@/server/board-packets/sending";
import { FakeClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { writePdf } from "@/server/files/pdf-writer";
import { MemoryTransport } from "@/server/mail/transport";
import { addAgendaItem, createNotice, editNotice, publishNotice, withdrawNotice } from "@/server/notices/commands";
import type { PdfRenderer } from "@/server/pdf/renderer";
import { createTestAssociation, invitedManager } from "./support";

/**
 * Ticket 27: a Manager sends a Board Packet version as a PDF download, a share
 * link, or both (D-055, D-082, D-127). A share link opens one frozen version
 * with no login, counts each open with nothing about who, expires at the end of
 * its day in the Association's time zone, and stops at once when turned off.
 * Its token is kept only as a hash. A correction to the agenda marks the
 * versions already sent. The packet is printed by a stand-in renderer: what it
 * prints is ticket 25's.
 */

const database = createDatabase();
const files = createFileStore();
const clock = new FakeClock(new Date("2026-12-01T17:00:00Z"));
const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock, mailer, files });
const renderer: PdfRenderer = {
  render: async (_html, { title, producer }) => writePdf({ title, paragraphs: ["The Board Packet."], producer }),
};
const produce = produceBoardPacket(renderer);

afterAll(() => database.close());

// The meeting: Monday 14 December 2026, US Eastern.
const MEETING = { meetingDate: "2026-12-14", startTime: "18:30", place: "Clubhouse, 1 Heron Way", authorisingDirector: "Avery Director" };
/** Midnight at the start of a December day, US Eastern (UTC−5). */
const startOf = (day: number) => new Date(Date.UTC(2026, 11, day, 5));

async function boardMeeting({ legalName = "Test Lakes Homeowners' Association, Inc.", startTime = MEETING.startTime } = {}) {
  clock.set(new Date("2026-12-01T17:00:00Z"));
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Sam Egret");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { legalName, displayName: "Test Lakes", firmName: "Test Firm", firmPhone: "(239) 555-0100" },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: "Avery Director" });
  const { noticeId } = await run(createNotice, manager, { associationId, meetingType: "board_meeting", details: { ...MEETING, startTime } });
  await run(addAgendaItem, manager, { associationId, noticeId, title: "Clubhouse roof repair" });
  await run(publishNotice, manager, { associationId, noticeId });
  const { boardPacketVersionId, fileId } = await run(produce, manager, { associationId, noticeId });
  return { associationId, manager, noticeId, boardPacketVersionId, fileId };
}

const tokenOf = (url: string) => url.match(/\/p\/([A-Za-z0-9_-]{22})$/)![1]!;
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const versionsOf = async (associationId: string, noticeId: string) =>
  listBoardPacketVersions(database, associationId, noticeId, clock.now());
const linksOf = async (associationId: string, noticeId: string) => (await versionsOf(associationId, noticeId))[0]!.shareLinks;

describe("Board Packet share links", { timeout: 60_000 }, () => {
  it("opens its own version, of its own Association, and no other (#234)", async () => {
    const packets = [];
    for (const shows of [
      { associationName: "Alder Homeowners' Association, Inc.", startTime: "18:30" },
      { associationName: "Birch Homeowners' Association, Inc.", startTime: "19:15" },
    ]) {
      const { associationId, manager, noticeId, boardPacketVersionId, fileId } = await boardMeeting({
        legalName: shows.associationName,
        startTime: shows.startTime,
      });
      await run(addAgendaItem, manager, { associationId, noticeId, title: "Pool resurfacing" });
      await run(publishNotice, manager, { associationId, noticeId });
      const second = await run(produce, manager, { associationId, noticeId });
      packets.push({ associationId, manager, boardPacketVersionId, fileId, shows: { ...shows, version: 1 } });
      packets.push({ associationId, manager, ...second, shows: { ...shows, version: 2 } });
    }
    const links = [];
    for (const { associationId, manager, boardPacketVersionId } of packets) {
      links.push(await run(createShareLink, manager, { associationId, boardPacketVersionId, expiry: "seven_days_after" }));
    }

    for (const [index, { associationId, fileId, shows }] of packets.entries()) {
      const token = tokenOf(links[index]!.url);
      expect(await openShareLink(database, token, clock.now())).toMatchObject({ status: "open", packet: shows });
      expect((await sharedBoardPacketFile(database, files, token, clock.now()))?.file).toMatchObject({ id: fileId, associationId });
    }
    expect(new Set(packets.map(({ fileId }) => fileId)).size).toBe(4);
  });

  it("opens, counts, expires and can be turned off", async () => {
    const { associationId, manager, noticeId, boardPacketVersionId, fileId } = await boardMeeting();

    // ---- Created with the default expiry: 7 days after the meeting ----
    const link = await run(createShareLink, manager, { associationId, boardPacketVersionId, expiry: "seven_days_after" });
    expect(link.expiresOn).toBe("2026-12-21");
    expect(link.url).toMatch(/^https?:\/\/app\.[^/]+\/p\/[A-Za-z0-9_-]{22}$/);
    const token = tokenOf(link.url);

    // ---- Each open shows the version and is counted ----
    const opened = await openShareLink(database, token, clock.now());
    expect(opened).toEqual({
      status: "open",
      packet: expect.objectContaining({
        associationName: expect.any(String),
        meetingType: "board_meeting",
        meetingDate: "2026-12-14",
        startTime: "18:30",
        version: 1,
        expiresOn: "2026-12-21",
      }),
    });
    await openShareLink(database, token, clock.now());
    expect(await linksOf(associationId, noticeId)).toEqual([
      expect.objectContaining({ createdBy: "Sam Egret", expiry: "seven_days_after", expiresOn: "2026-12-21", status: "open", opens: 2, turnedOff: null }),
    ]);

    // ---- Its PDF is the frozen file, read without counting another open ----
    const frozen = await database.inAssociation(associationId, (tx) => files.read(tx, fileId));
    const shared = await sharedBoardPacketFile(database, files, token, clock.now());
    expect(sha256(shared!.bytes)).toBe(sha256(frozen!.bytes));
    expect((await linksOf(associationId, noticeId))[0]!.opens).toBe(2);

    // ---- It opens to the end of its last day in the Association's time zone, then expires ----
    clock.set(new Date(startOf(22).getTime() - 1));
    expect((await openShareLink(database, token, clock.now())).status).toBe("open");
    clock.set(startOf(22));
    expect(await openShareLink(database, token, clock.now())).toEqual({ status: "expired" });
    expect(await sharedBoardPacketFile(database, files, token, clock.now())).toBeNull();
    expect(await linksOf(associationId, noticeId)).toEqual([expect.objectContaining({ status: "expired", opens: 3 })]);

    // ---- Another, for 30 days after, turned off: it stops at once ----
    const longer = await run(createShareLink, manager, { associationId, boardPacketVersionId, expiry: "thirty_days_after" });
    expect(longer.expiresOn).toBe("2027-01-13");
    const longerToken = tokenOf(longer.url);
    expect((await openShareLink(database, longerToken, clock.now())).status).toBe("open");
    await run(turnOffShareLink, manager, { associationId, shareLinkId: longer.shareLinkId });
    expect(await openShareLink(database, longerToken, clock.now())).toEqual({ status: "turned_off" });
    expect(await sharedBoardPacketFile(database, files, longerToken, clock.now())).toBeNull();
    expect((await linksOf(associationId, noticeId))[1]).toMatchObject({
      status: "turned_off",
      turnedOff: { at: startOf(22), by: "Sam Egret" },
      opens: 1,
    });
    await expect(run(turnOffShareLink, manager, { associationId, shareLinkId: longer.shareLinkId })).rejects.toThrow(
      "This share link is already turned off.",
    );

    // ---- A token that names no link opens nothing ----
    expect(await openShareLink(database, "A".repeat(22), clock.now())).toEqual({ status: "unknown" });
    expect(await openShareLink(database, "not-a-token", clock.now())).toEqual({ status: "unknown" });
    expect(await openShareLink(database, `${token}x`, clock.now())).toEqual({ status: "unknown" });
  });

  it("expires on the meeting date when chosen, and refuses an expiry already past", async () => {
    const { associationId, manager, boardPacketVersionId } = await boardMeeting();
    const onTheDay = await run(createShareLink, manager, { associationId, boardPacketVersionId, expiry: "meeting_date" });
    expect(onTheDay.expiresOn).toBe("2026-12-14");

    clock.set(startOf(15));
    expect((await openShareLink(database, tokenOf(onTheDay.url), clock.now())).status).toBe("expired");
    await expect(run(createShareLink, manager, { associationId, boardPacketVersionId, expiry: "meeting_date" })).rejects.toThrow(
      "A link expiring on the meeting date would already have expired. Choose a later expiry.",
    );
    await expect(run(createShareLink, manager, { associationId, boardPacketVersionId, expiry: "someday" })).rejects.toThrow(
      "Choose when the link expires.",
    );
  });

  it("keeps the token only as its hash", async () => {
    const { associationId, manager, boardPacketVersionId } = await boardMeeting();
    const { url, shareLinkId } = await run(createShareLink, manager, { associationId, boardPacketVersionId, expiry: "seven_days_after" });
    const token = tokenOf(url);
    expect(Buffer.from(token, "base64url")).toHaveLength(16);

    const stored = await database.inAssociation(associationId, async (tx) => {
      const { rows } = await sql<Record<string, unknown>>`select * from public.board_packet_share_link where id = ${shareLinkId}`.execute(tx);
      return rows;
    });
    expect(stored).toHaveLength(1);
    expect(stored[0]!.tokenHash).toBe(sha256(token));
    expect(JSON.stringify(stored)).not.toContain(token);

    const audit = await listAuditEntries(database, associationId);
    const entry = audit.find((candidate) => candidate.command === "board_packet.create_share_link");
    expect(entry).toBeDefined();
    expect(JSON.stringify(audit)).not.toContain(token);
  });

  it("records a PDF download as a send, with when and by whom", async () => {
    const { associationId, manager, noticeId, boardPacketVersionId, fileId } = await boardMeeting();
    expect((await versionsOf(associationId, noticeId))[0]).toMatchObject({ sent: false, downloads: [], shareLinks: [] });

    clock.set(new Date("2026-12-02T15:00:00Z"));
    const { file, bytes } = await run(downloadBoardPacket, manager, { associationId, boardPacketVersionId });
    expect(file.id).toBe(fileId);
    const frozen = await database.inAssociation(associationId, (tx) => files.read(tx, fileId));
    expect(sha256(bytes)).toBe(sha256(frozen!.bytes));

    expect((await versionsOf(associationId, noticeId))[0]).toMatchObject({
      sent: true,
      downloads: [{ at: new Date("2026-12-02T15:00:00Z"), by: "Sam Egret" }],
    });
    const audit = await listAuditEntries(database, associationId);
    expect(audit.some((entry) => entry.command === "board_packet.download")).toBe(true);
  });

  it("refuses a share link for a withdrawn Notice's packet", async () => {
    const { associationId, manager, noticeId, boardPacketVersionId } = await boardMeeting();
    await run(withdrawNotice, manager, { associationId, noticeId, reason: "Meeting moved." });
    await expect(run(createShareLink, manager, { associationId, boardPacketVersionId, expiry: "seven_days_after" })).rejects.toThrow(
      "This Notice was withdrawn, so its Board Packet can't be shared.",
    );
  });
});

describe("Agenda changed since sent (D-082)", { timeout: 60_000 }, () => {
  it("marks the versions an agenda correction left behind, sent or not", async () => {
    const { associationId, manager, noticeId, boardPacketVersionId } = await boardMeeting();
    await run(downloadBoardPacket, manager, { associationId, boardPacketVersionId });
    await run(produce, manager, { associationId, noticeId });

    // A correction to the place alone leaves the agenda as printed.
    await run(editNotice, manager, { associationId, noticeId, changes: { place: "Pool pavilion, 1 Heron Way" } });
    await run(publishNotice, manager, { associationId, noticeId });
    expect((await versionsOf(associationId, noticeId)).map(({ version, sent, agendaChanged }) => ({ version, sent, agendaChanged }))).toEqual([
      { version: 2, sent: false, agendaChanged: false },
      { version: 1, sent: true, agendaChanged: false },
    ]);

    // A correction to the agenda marks both; the version produced after it is current.
    await run(addAgendaItem, manager, { associationId, noticeId, title: "Pool resurfacing" });
    await run(publishNotice, manager, { associationId, noticeId });
    await run(produce, manager, { associationId, noticeId });
    expect((await versionsOf(associationId, noticeId)).map(({ version, sent, agendaChanged }) => ({ version, sent, agendaChanged }))).toEqual([
      { version: 3, sent: false, agendaChanged: false },
      { version: 2, sent: false, agendaChanged: true },
      { version: 1, sent: true, agendaChanged: true },
    ]);
  });
});
