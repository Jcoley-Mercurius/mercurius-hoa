import { randomUUID } from "node:crypto";

import { PDFDocument } from "pdf-lib";

import { wordsFor } from "@/lib/words";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { associationWords } from "@/server/associations/words";
import { bidRequestDetail, currentNotes } from "@/server/bid-requests/queries";
import { localDate } from "@/server/clock/calendar";
import { CommandRefused, defineCommand, type Command, type CommandContext } from "@/server/commands/command";
import { contractsAsTheyStand } from "@/server/contracts/queries";
import { agendaDocuments, publishedVersions, withdrawals, type NoticeContent } from "@/server/notices/content";
import { placement, placementRule } from "@/server/notices/document-placement";
import type { PdfRenderer } from "@/server/pdf/renderer";
import { canInclude, insertAfterSection } from "@/server/pdf/supplied-pdfs";
import { boardPacketHtml } from "./document";
import {
  APPENDIX_HEADING,
  boardPacket,
  DOCUMENTS_HEADING,
  type PacketBidRequestInput,
  type PacketDocumentInput,
} from "./packet";

/** The app's name as the producer of the PDFs it makes. */
export const PDF_PRODUCER = "Mercurius HOA";

export interface ProducedBoardPacket {
  boardPacketVersionId: string;
  version: number;
  fileId: string;
  pageCount: number;
}

/**
 * Produces the next version of a Board Meeting's Board Packet (D-054, D-055,
 * D-129): from the Notice as last published, the documents put in the packet,
 * and each Bid Request on its agenda as it stands now. The renderer prints it;
 * the documents' files go in after their list, and the latest version of each
 * Bid after the appendix's divider page (D-161). The PDF is kept as a file and
 * the version recorded, frozen: it downloads unchanged ever after, and a later
 * change makes a new version.
 *
 * The packet is for directors only (L-21) and nothing here Publishes it.
 */
export function produceBoardPacket(renderer: PdfRenderer): Command<{ associationId: string; noticeId: string }, ProducedBoardPacket> {
  return defineCommand({
    name: "board_packet.produce",
    actors: ["manager"],
    associationId: (input) => input.associationId,
    async execute(context, { associationId, noticeId }) {
      const { tx, actor, now } = context;
      const notice = await tx
        .selectFrom("notice")
        .select(["id", "meetingType"])
        .where("id", "=", noticeId)
        .where("associationId", "=", associationId)
        .executeTakeFirst();
      if (!notice) throw new CommandRefused(this.name, "There is no such Notice.");
      if (notice.meetingType !== "board_meeting") {
        const words = await associationWords(tx, associationId);
        throw new CommandRefused(this.name, `A ${words.membersMeeting} has no Board Packet (D-054).`);
      }
      if ((await withdrawals(tx, associationId, noticeId)).has(noticeId)) {
        throw new CommandRefused(this.name, "This Notice was withdrawn, so its meeting has no Board Packet.");
      }
      const published = (await publishedVersions(tx, associationId, noticeId)).get(noticeId) ?? [];
      const latest = published.at(-1);
      if (!latest) {
        throw new CommandRefused(this.name, "Publish the Notice first: the Board Packet prints the agenda as published.");
      }

      const association = await tx
        .selectFrom("association")
        .select(["legalName", "timeZone", "governingChapter"])
        .where("id", "=", associationId)
        .executeTakeFirstOrThrow();
      const previous = await tx
        .selectFrom("boardPacketVersion")
        .select(({ fn }) => fn.max("version").as("version"))
        .where("noticeId", "=", noticeId)
        .executeTakeFirst();
      const version = (previous?.version ?? 0) + 1;

      const documents = await packetDocuments(context, noticeId, latest.content);
      const bidRequests = new Map<string, PacketBidRequestInput>();
      for (const item of latest.content.agenda) {
        if (item.bidRequestId && !bidRequests.has(item.bidRequestId)) {
          bidRequests.set(item.bidRequestId, await packetBidRequest(context, item.bidRequestId));
        }
      }
      const bidFiles = await latestBidFiles(context, bidRequests.values());

      const packet = boardPacket({
        associationName: association.legalName,
        words: wordsFor(association.governingChapter as GoverningChapter),
        timeZone: association.timeZone,
        today: localDate(now, association.timeZone),
        version,
        producedBy: actor.name,
        producedAt: now,
        notice: {
          content: latest.content,
          version: latest.version,
          firstPublishedAt: published[0]!.publishedAt,
          publishedAt: latest.publishedAt,
        },
        documents: documents.map(({ agendaItemId, title, version, fileId, includable }) => ({ agendaItemId, title, version, fileId, includable })),
        bidRequests,
        bidFilesLeftOut: new Set([...bidFiles].filter(([, file]) => !file.includable).map(([fileId]) => fileId)),
      });
      const rendered = await renderer.render(await boardPacketHtml(packet), {
        title: packet.title,
        language: packet.language,
        producer: PDF_PRODUCER,
      });
      // veraPDF checks the rendered packet as it is here, before anything supplied goes in (D-161).
      const withDocuments = await insertAfterSection(
        rendered,
        DOCUMENTS_HEADING,
        packet.documents.flatMap((document) =>
          document.included ? [{ title: `Document ${document.number}: ${document.title}`, bytes: documents[document.number - 1]!.bytes }] : [],
        ),
        { footer: packet.footer },
      );
      const bytes = await insertAfterSection(
        withDocuments,
        APPENDIX_HEADING,
        packet.appendix.flatMap((bid) => (bid.included ? [{ title: bid.bookmark, bytes: bidFiles.get(bid.fileId)!.bytes }] : [])),
        { footer: packet.footer },
      );
      const pageCount = (await PDFDocument.load(bytes, { updateMetadata: false })).getPageCount();

      const file = await context.keepMade({
        bytes,
        type: "pdf",
        fileName: `Board Packet ${latest.content.meetingDate} v${version}.pdf`,
      });
      const boardPacketVersionId = randomUUID();
      await tx
        .insertInto("boardPacketVersion")
        .values({
          id: boardPacketVersionId,
          associationId,
          noticeId,
          version,
          noticeVersionId: latest.id,
          fileId: file.id,
          pageCount,
          producedAt: now,
          producerId: actor.id,
          producerName: actor.name,
        })
        .execute();

      return {
        output: { boardPacketVersionId, version, fileId: file.id, pageCount },
        audit: {
          noticeId,
          boardPacketVersionId,
          version,
          noticeVersion: latest.version,
          fileId: file.id,
          sha256: file.sha256,
          pageCount,
          documents: packet.documents.length,
          documentsLeftOut: packet.documents.filter((document) => !document.included).length,
          bids: packet.appendix.length,
          bidsLeftOut: packet.appendix.filter((bid) => !bid.included).length,
          bidRequests: [...bidRequests.keys()],
        },
      };
    },
  });
}

/**
 * The documents for the packet, in agenda order then as attached: each one's
 * latest version where its placement puts it in the Board Packet (D-080), with
 * its file read, and whether that file can be put into the PDF.
 */
async function packetDocuments(
  context: CommandContext,
  noticeId: string,
  content: NoticeContent,
): Promise<(PacketDocumentInput & { bytes: Uint8Array })[]> {
  const byItem = await agendaDocuments(context.tx, noticeId);
  const documents: (PacketDocumentInput & { bytes: Uint8Array })[] = [];
  for (const item of content.agenda) {
    const rule = placementRule(content.meetingType, item.kind);
    for (const document of byItem.get(item.id) ?? []) {
      if (!placement(rule, document).inBoardPacket) continue;
      const latest = document.versions.at(-1)!;
      const found = await context.readFile(latest.fileId);
      if (!found) throw new Error(`Document file ${latest.fileId} is missing.`);
      documents.push({
        agendaItemId: item.id,
        title: latest.title,
        version: latest.version,
        fileId: latest.fileId,
        includable: await canInclude(found.bytes),
        bytes: found.bytes,
      });
    }
  }
  return documents;
}

/**
 * The file of the latest version of each Bid on the packet's Bid Requests, by
 * file id, read, with whether it can be put into the PDF. The packet's model
 * decides which of them go in its appendix.
 */
async function latestBidFiles(
  context: CommandContext,
  bidRequests: Iterable<PacketBidRequestInput>,
): Promise<Map<string, { bytes: Uint8Array; includable: boolean }>> {
  const files = new Map<string, { bytes: Uint8Array; includable: boolean }>();
  for (const request of bidRequests) {
    for (const candidate of request.candidates) {
      if (candidate.notConsidered !== null || !candidate.bid) continue;
      const { fileId } = candidate.bid.latest;
      if (files.has(fileId)) continue;
      const found = await context.readFile(fileId);
      if (!found) throw new Error(`Bid file ${fileId} is missing.`);
      files.set(fileId, { bytes: found.bytes, includable: await canInclude(found.bytes) });
    }
  }
  return files;
}

/** A Bid Request on the agenda as the packet prints it, as it stands now. */
async function packetBidRequest({ tx, associationId, now }: CommandContext, bidRequestId: string): Promise<PacketBidRequestInput> {
  const detail = await bidRequestDetail(tx, associationId, bidRequestId, now);
  if (!detail) throw new Error(`Bid Request ${bidRequestId} on the agenda is missing.`);
  const notes = await currentNotes(tx, bidRequestId);
  const lastClose = detail.history.findLast((event) => event.closedOn !== null);
  const contract = detail.rebidOf
    ? (await contractsAsTheyStand(tx)).find((candidate) => candidate.contractId === detail.rebidOf!.contractId)
    : undefined;
  return {
    id: detail.id,
    title: detail.title,
    state: detail.state,
    scope: detail.scope,
    bidDueOn: detail.bidDueOn,
    desiredStartOn: detail.desiredStartOn,
    competitiveBidsRequired: detail.competitiveBidsRequired,
    competitiveBids: detail.competitiveBids,
    closed: detail.closedOn ? { on: detail.closedOn, authorisingDirector: lastClose?.authorisingDirector ?? null } : null,
    scopeDocuments: detail.scopeDocuments,
    scopeLines: detail.scopeLines,
    candidates: detail.candidates,
    bidNotes: notes.byCandidate,
    overallNote: notes.overall,
    currentContract: contract
      ? {
          party: contract.party,
          firstYearValueCents: contract.firstYearValueCents,
          endsOn: contract.endsOn,
          thirtyDayCancellation: contract.thirtyDayCancellation,
        }
      : null,
    // The D-054 disclosure counts the referred Candidates in the comparison: Not considered ones are out of it.
    referredCandidates: detail.candidates.filter((candidate) => candidate.source === "referral" && candidate.notConsidered === null)
      .length,
  };
}
