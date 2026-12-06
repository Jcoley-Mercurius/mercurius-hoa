import { createHash } from "node:crypto";

import { decodePDFRawStream, PDFArray, PDFDocument, PDFName, PDFRawStream, PDFRef, type PDFPage } from "pdf-lib";
import { afterAll, describe, expect, it } from "vitest";

import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { recordBid } from "@/server/bid-requests/bids";
import { closeBidding } from "@/server/bid-requests/closing";
import { addCandidate, markNotConsidered, openBidRequest, setCandidateOutcome } from "@/server/bid-requests/commands";
import { writeComparisonNote } from "@/server/bid-requests/notes";
import { produceBoardPacket } from "@/server/board-packets/commands";
import { listBoardPacketVersions } from "@/server/board-packets/queries";
import { FakeClock } from "@/server/clock/clock";
import { createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { writePdf } from "@/server/files/pdf-writer";
import { MemoryTransport } from "@/server/mail/transport";
import { addAgendaItem, attachAgendaDocument, createNotice, publishNotice, withdrawNotice } from "@/server/notices/commands";
import { chromiumRenderer } from "@/server/pdf/renderer";
import { flattenOutline } from "@/server/pdf/supplied-pdfs";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 25: a Manager produces a Board Packet for a whole Board Meeting
 * (D-054, D-055, D-129). It prints the Notice as published, the documents put in
 * the packet, each Bid Request on the agenda and, in the appendix, the latest
 * version of each Bid (ticket 26, D-161); every version is frozen and kept as a
 * file, and downloads unchanged after the Bid Request moves on. Renders in real
 * Chromium, as CI has.
 */

const database = createDatabase();
const files = createFileStore();
// R: Monday 16 November 2026, 2:00 pm EST.
const R = new Date("2026-11-16T19:00:00Z");
const clock = new FakeClock(R);
const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock, mailer, files });
const produce = produceBoardPacket(chromiumRenderer());

afterAll(() => database.close());

const MEETING = { meetingDate: "2026-12-14", startTime: "18:30", place: "Clubhouse, 1 Heron Way", authorisingDirector: "Avery Director" };
const realPdf = (title: string) => writePdf({ title, paragraphs: [`${title}.`], producer: "Test" });
const notAPdf = new TextEncoder().encode("%PDF-1.4\n% not a readable PDF\n%%EOF\n");

async function association() {
  clock.set(R);
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Sam Egret");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Test Firm", firmPhone: "(239) 555-0100" },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: "Avery Director" });
  return { associationId, manager };
}

async function landscape(associationId: string, manager: Actor, gulflineBid?: Uint8Array) {
  const { bidRequestId } = await run(openBidRequest, manager, {
    associationId,
    title: "Common-area landscape maintenance, 2027",
    scope: "Weekly mowing and annual mulch of all common areas.",
    bidDueOn: "2026-11-15",
    competitiveBidsRequired: "yes",
    scopeLines: ["Mowing, edging, blowing", "Annual mulch"],
  });
  const candidates: Record<string, string> = {};
  for (const name of ["Gulfline Grounds LLC", "Caloosa Turf & Tree Co.", "Sunrise Lawn Care"]) {
    ({ candidateId: candidates[name] } = await run(addCandidate, manager, {
      associationId,
      bidRequestId,
      source: name.startsWith("Gulfline") ? "incumbent" : "manager",
      businessName: name,
    }));
  }
  for (const [name, amountCents] of [
    ["Gulfline Grounds LLC", 58_800_00],
    ["Caloosa Turf & Tree Co.", 54_600_00],
  ] as const) {
    await run(recordBid, manager, {
      associationId,
      bidRequestId,
      candidateId: candidates[name]!,
      uploadId: await upload(
        files,
        associationId,
        (name.startsWith("Gulfline") && gulflineBid) || realPdf(`${name} Bid`),
        "application/pdf",
      ),
      receivedOn: "2026-11-04",
      channel: "email",
      amountCents,
      priceBasis: "per_year",
      thirtyDayCancellation: "yes",
      generalLiability: "on_file",
      workersComp: "on_file",
      scopeLines: [],
    });
  }
  await run(setCandidateOutcome, manager, { associationId, bidRequestId, candidateId: candidates["Sunrise Lawn Care"]!, outcome: "declined" });
  await run(writeComparisonNote, manager, { associationId, bidRequestId, note: "Both bidders carry the insurance asked for." });
  return bidRequestId;
}

/** A published Board Meeting Notice with minutes for the packet, a posted-only document, and the landscape Bid Request. */
async function boardMeeting({
  minutes = realPdf("Draft minutes"),
  gulflineBid,
}: { minutes?: Uint8Array; gulflineBid?: Uint8Array } = {}) {
  const { associationId, manager } = await association();
  const bidRequestId = await landscape(associationId, manager, gulflineBid);
  const { noticeId } = await run(createNotice, manager, { associationId, meetingType: "board_meeting", details: MEETING });
  const { agendaItemId: minutesItem } = await run(addAgendaItem, manager, {
    associationId,
    noticeId,
    title: "Approve the minutes of November 9",
  });
  await run(attachAgendaDocument, manager, {
    associationId,
    noticeId,
    agendaItemId: minutesItem,
    uploadId: await upload(files, associationId, minutes, "application/pdf"),
    title: "Draft minutes, November 9",
  });
  await run(attachAgendaDocument, manager, {
    associationId,
    noticeId,
    agendaItemId: minutesItem,
    uploadId: await upload(files, associationId, realPdf("Owner letter"), "application/pdf"),
    title: "Owner letter, posted only",
    posted: true,
    inBoardPacket: false,
  });
  await run(addAgendaItem, manager, { associationId, noticeId, title: "", kind: "bid_request", bidRequestId });
  await run(publishNotice, manager, { associationId, noticeId });
  return { associationId, manager, noticeId, bidRequestId };
}

const read = (associationId: string, fileId: string) =>
  database.inAssociation(associationId, (tx) => files.read(tx, fileId)).then((found) => found!);
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

describe("producing a Board Packet", { timeout: 90_000 }, () => {
  it("prints the published Notice, the packet's documents and the Bid Request, and keeps the PDF", async () => {
    const { associationId, manager, noticeId, bidRequestId } = await boardMeeting();
    clock.set(new Date("2026-12-01T17:00:00Z"));
    const produced = await run(produce, manager, { associationId, noticeId });
    expect(produced.version).toBe(1);

    const [listed] = await listBoardPacketVersions(database, associationId, noticeId, clock.now());
    expect(listed).toMatchObject({
      version: 1,
      producedBy: "Sam Egret",
      producedAt: new Date("2026-12-01T17:00:00Z"),
      noticeVersion: 1,
      fileId: produced.fileId,
      pageCount: produced.pageCount,
    });

    const { file, bytes } = await read(associationId, produced.fileId);
    expect(file).toMatchObject({ contentType: "application/pdf", fileName: "Board Packet 2026-12-14 v1.pdf" });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getTitle()).toBe(
      "Board Packet: Test Lakes Homeowners' Association, Inc., Board Meeting, Monday, December 14, 2026, 6:30 PM",
    );
    // The minutes are in; the posted-only letter isn't.
    const bookmarks = flattenOutline(pdf).map((item) => item.title);
    expect(bookmarks).toContain("Document 1: Draft minutes, November 9");
    expect(bookmarks.join("\n")).not.toContain("Owner letter");
    expect(bookmarks).toContain("Section 1: Common-area landscape maintenance, 2027");
    // The appendix ends it: the divider, then each Bid alphabetical by Vendor.
    expect(bookmarks.slice(-3)).toEqual([
      "Appendix: Bids",
      "Bid 1: Caloosa Turf & Tree Co. (Section 1)",
      "Bid 2: Gulfline Grounds LLC (Section 1)",
    ]);
    const text = pdf.getPages().slice(-2).map(contentOf);
    expect(text[0]).toContain("(Caloosa Turf & Tree Co. Bid.)");
    expect(text[1]).toContain("(Gulfline Grounds LLC Bid.)");

    const [audit] = (await listAuditEntries(database, associationId)).filter((entry) => entry.command === "board_packet.produce");
    expect(audit!.actor.name).toBe("Sam Egret");
    expect(audit!.detail).toMatchObject({
      noticeId,
      version: 1,
      noticeVersion: 1,
      sha256: file.sha256,
      documents: 1,
      bidRequests: [bidRequestId],
      bids: 2,
      bidsLeftOut: 0,
    });
  });

  it("puts in only the latest version of a corrected Bid, and leaves out a Not considered Candidate's", async () => {
    const { associationId, manager, noticeId, bidRequestId } = await boardMeeting();
    const candidates = await database.inAssociation(associationId, (tx) =>
      tx.selectFrom("candidate").select(["id", "businessName"]).where("bidRequestId", "=", bidRequestId).execute(),
    );
    const idOf = (name: string) => candidates.find((candidate) => candidate.businessName === name)!.id;
    await run(recordBid, manager, {
      associationId,
      bidRequestId,
      candidateId: idOf("Gulfline Grounds LLC"),
      reason: "Revised price after the site walk.",
      uploadId: await upload(files, associationId, realPdf("Gulfline Grounds LLC Bid, version 2"), "application/pdf"),
      receivedOn: "2026-11-10",
      channel: "email",
      amountCents: 57_000_00,
      priceBasis: "per_year",
      thirtyDayCancellation: "yes",
      generalLiability: "on_file",
      workersComp: "on_file",
      scopeLines: [],
    });
    await run(markNotConsidered, manager, {
      associationId,
      bidRequestId,
      candidateId: idOf("Caloosa Turf & Tree Co."),
      reason: "Not licensed in Lee County.",
    });

    const produced = await run(produce, manager, { associationId, noticeId });
    const pdf = await PDFDocument.load((await read(associationId, produced.fileId)).bytes);
    expect(flattenOutline(pdf).map((item) => item.title).slice(-2)).toEqual([
      "Appendix: Bids",
      "Bid 1: Gulfline Grounds LLC (Section 1)",
    ]);
    const all = pdf.getPages().map(contentOf).join("\n");
    expect(all).toContain("(Gulfline Grounds LLC Bid, version 2.)");
    expect(all).not.toContain("(Gulfline Grounds LLC Bid.)");
    expect(all).not.toContain("(Caloosa Turf & Tree Co. Bid.)");
  });

  it("freezes each version: a later change makes a new one, and the first downloads unchanged", async () => {
    const { associationId, manager, noticeId, bidRequestId } = await boardMeeting();
    const first = await run(produce, manager, { associationId, noticeId });
    const firstBytes = (await read(associationId, first.fileId)).bytes;

    clock.set(new Date("2026-11-17T15:00:00Z"));
    await run(closeBidding, manager, { associationId, bidRequestId, closedOn: "2026-11-17", authorisingDirector: "Ruth Alvarez" });
    await run(writeComparisonNote, manager, { associationId, bidRequestId, note: "Closed with two Bids." });
    const second = await run(produce, manager, { associationId, noticeId });

    expect(second.version).toBe(2);
    expect(second.fileId).not.toBe(first.fileId);
    const versions = await listBoardPacketVersions(database, associationId, noticeId, clock.now());
    expect(versions.map((version) => version.version)).toEqual([2, 1]);

    const again = await read(associationId, first.fileId);
    expect(sha256(again.bytes)).toBe(sha256(firstBytes));
    expect(again.file.sha256).toBe(sha256(firstBytes));
    expect(sha256((await read(associationId, second.fileId)).bytes)).not.toBe(sha256(firstBytes));
  });

  it("still produces the packet when a Bid's file can't be put in, and says so", async () => {
    const { associationId, manager, noticeId } = await boardMeeting({ gulflineBid: notAPdf });
    const produced = await run(produce, manager, { associationId, noticeId });
    const pdf = await PDFDocument.load((await read(associationId, produced.fileId)).bytes);
    expect(flattenOutline(pdf).map((item) => item.title).slice(-2)).toEqual([
      "Appendix: Bids",
      "Bid 1: Caloosa Turf & Tree Co. (Section 1)",
    ]);
    const [audit] = (await listAuditEntries(database, associationId)).filter((entry) => entry.command === "board_packet.produce");
    expect(audit!.detail).toMatchObject({ bids: 2, bidsLeftOut: 1 });
  });

  it("still produces the packet when a document's file can't be put in, and says so", async () => {
    const { associationId, manager, noticeId } = await boardMeeting({ minutes: notAPdf });
    const produced = await run(produce, manager, { associationId, noticeId });
    const pdf = await PDFDocument.load((await read(associationId, produced.fileId)).bytes);
    expect(flattenOutline(pdf).map((item) => item.title)).not.toContain("Document 1: Draft minutes, November 9");
    const [audit] = (await listAuditEntries(database, associationId)).filter((entry) => entry.command === "board_packet.produce");
    expect(audit!.detail).toMatchObject({ documents: 1, documentsLeftOut: 1 });
  });
});

describe("what has no Board Packet", { timeout: 60_000 }, () => {
  it("refuses a draft Notice: the packet prints the agenda as published", async () => {
    const { associationId, manager } = await association();
    const { noticeId } = await run(createNotice, manager, { associationId, meetingType: "board_meeting", details: MEETING });
    await run(addAgendaItem, manager, { associationId, noticeId, title: "Call to order" });
    await expect(run(produce, manager, { associationId, noticeId })).rejects.toThrow(
      "Publish the Notice first: the Board Packet prints the agenda as published.",
    );
  });

  it("refuses a Members' Meeting", async () => {
    const { associationId, manager } = await association();
    const { noticeId } = await run(createNotice, manager, {
      associationId,
      meetingType: "members_meeting",
      details: { ...MEETING, meetingKind: "annual" },
    });
    await expect(run(produce, manager, { associationId, noticeId })).rejects.toThrow("A Members' Meeting has no Board Packet");
  });

  it("refuses a withdrawn Notice", async () => {
    const { associationId, manager, noticeId } = await boardMeeting();
    await run(withdrawNotice, manager, { associationId, noticeId, reason: "Meeting moved." });
    await expect(run(produce, manager, { associationId, noticeId })).rejects.toThrow("This Notice was withdrawn");
    expect(await listBoardPacketVersions(database, associationId, noticeId, clock.now())).toEqual([]);
  });
});

/** A page's content streams, decoded and joined. */
function contentOf(page: PDFPage): string {
  const contents = page.node.get(PDFName.of("Contents"));
  const refs = contents instanceof PDFArray ? contents.asArray() : [contents];
  return refs
    .map((ref) => page.doc.context.lookup(ref as PDFRef))
    .map((stream) => Buffer.from(decodePDFRawStream(stream as PDFRawStream).decode()).toString("latin1"))
    .join("\n");
}
