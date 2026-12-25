import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { redactionChecklistFor } from "@/lib/association-documents";
import { publishToOwnerArea, recordDirectorLeft, sortUnsortedFile } from "@/server/association-documents/commands";
import { getAssociationDocument, getDirectorEntry, listAssociationDocuments } from "@/server/association-documents/queries";
import { recordBid } from "@/server/bid-requests/bids";
import { editBidRequest } from "@/server/bid-requests/commands";
import { getBidRequest, getCandidateBids } from "@/server/bid-requests/queries";
import { produceBoardPacket } from "@/server/board-packets/commands";
import { listBoardPacketVersions } from "@/server/board-packets/queries";
import { createShareLink } from "@/server/board-packets/sending";
import { systemClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner, type Actor, type Command } from "@/server/commands/command";
import { correctContract } from "@/server/contracts/commands";
import { getContract } from "@/server/contracts/queries";
import { createDatabase } from "@/server/db/database";
import { resetDemoAsManager } from "@/server/demo/reset";
import { createFileStore } from "@/server/files/file-store";
import { fictionalPdf } from "@/seed/pdf";
import { MemoryTransport } from "@/server/mail/transport";
import { withdrawNotice } from "@/server/notices/commands";
import { exportMailingList, printNotice } from "@/server/notices/exports";
import { getNotice } from "@/server/notices/queries";
import { listAccessRequests, refuseAccessRequest } from "@/server/owner-area/access-requests";
import { chromiumRenderer, type PdfRenderer } from "@/server/pdf/renderer";
import { editOwner, editParcel } from "@/server/roster/commands";
import { getRosterOwner, getRosterParcel } from "@/server/roster/queries";
import { upload } from "./support";
import { associationWithRecords, DIRECTOR, everythingKeptFor, type AssociationWithRecords, type WorkspaceRecordIds } from "./workspace-records";

/**
 * #233: a Manager of one Association changes nothing of another's (D-120,
 * D-122), whether they name the other Association or name its records as their
 * own. One is a homeowners' association, the other a condominium, with no login
 * in common. The Workspace's pages and downloads are covered in
 * tests/e2e/manager-isolation.spec.ts.
 */

const database = createDatabase();
const files = createFileStore();
const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer, files });

let alder: AssociationWithRecords;
let birch: AssociationWithRecords;
/** A Bid each Manager has uploaded for their own Association, by its id: still in quarantine until it is recorded. */
const uploadedBids = new Map<string, string>();

beforeAll(async () => {
  const services = { database, run, files, clock: systemClock, mailer };
  const makeBoardPacket = (manager: Actor, notice: { associationId: string; noticeId: string }) =>
    run(produceBoardPacket(chromiumRenderer()), manager, notice);
  alder = await associationWithRecords(services, { label: "Alder Point", governingChapter: "720", makeBoardPacket });
  birch = await associationWithRecords(services, { label: "Birch Landing", governingChapter: "718", makeBoardPacket });
  for (const { associationId } of [alder, birch]) {
    uploadedBids.set(associationId, await upload(files, associationId, fictionalPdf({ title: "Bid", paragraphs: ["A Bid."] }), "application/pdf"));
  }
}, 300_000);
afterAll(() => database.close(), 60_000);

/** Past in Florida whatever the hour here. */
const TWO_DAYS_AGO = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);

const now = () => systemClock.now();

const bothWays = () => [[alder, birch], [birch, alder]] as const;

describe("a Manager of one Association", { timeout: 60_000 }, () => {
  it("is refused every command a Manager can run, sent for another Association", async () => {
    const commands = (await everyCommand()).filter((command) => command.actors.includes("manager"));
    expect(commands.length).toBeGreaterThan(100);

    for (const [own, other] of bothWays()) {
      const before = await everythingKeptFor(database, other.associationId);
      const sent = mailer.sent.length;
      for (const command of commands) {
        // Refused before the rest of the input is read, so there is no need for any.
        const refused = await refusalOf(run(command, own.manager, { associationId: other.associationId }));
        expect(refused, command.name).toBe(`${own.manager.name} is not a Manager of this Association.`);
      }
      // The one change a Manager makes that isn't a command of its own.
      expect(await refusalOf(resetDemoAsManager({ database, clock: systemClock, files }, own.manager, other.associationId))).toBe(
        `${own.manager.name} is not a Manager of this demo.`,
      );
      expect(await everythingKeptFor(database, other.associationId)).toEqual(before);
      expect(mailer.sent.length).toBe(sent);
    }
  });

  it("can't change another Association's records by naming them as their own", async () => {
    for (const [own, other] of bothWays()) {
      const before = [await everythingKeptFor(database, own.associationId), await everythingKeptFor(database, other.associationId)];
      for (const [kind, change] of Object.entries(CHANGE_BY_ID)) {
        // Only this one id is the other's, so nothing else can be the reason.
        const ids = { ...own.ids, [kind]: other.ids[kind as keyof WorkspaceRecordIds] };
        expect(await refusalOf(change(own, ids)), kind).toMatch(/^There is no such |^That (Parcel|Unit) isn't on the Roster\.$|^That Candidate is not on this Bid Request\.$/);
      }
      expect([await everythingKeptFor(database, own.associationId), await everythingKeptFor(database, other.associationId)]).toEqual(before);
    }

    // The same changes, made by each Association's own Manager: the refusals above were of something really there.
    for (const own of [alder, birch]) {
      for (const [kind, change] of Object.entries(CHANGE_BY_ID)) {
        const { read, changed } = RESULT_BY_ID[kind as keyof typeof RESULT_BY_ID];
        expect(await read(own), kind).not.toEqual(changed);
        await change(own, own.ids);
        expect(await read(own), kind).toEqual(changed);
      }
    }
  });

  it("can't read another Association's file by its id", async () => {
    for (const [own, other] of bothWays()) {
      const read = (associationId: string) => database.inAssociation(associationId, (tx) => files.read(tx, other.ids.fileId));
      expect(await read(own.associationId)).toBeNull();
      expect((await read(other.associationId))?.bytes.length).toBeGreaterThan(0);
    }
  });
});

/** One change to each kind of record a Workspace address names, by its id. Files are read, never changed. */
const CHANGE_BY_ID: Record<Exclude<keyof WorkspaceRecordIds, "fileId">, (own: AssociationWithRecords, ids: WorkspaceRecordIds) => Promise<unknown>> = {
  accessRequestId: ({ manager, associationId }, { accessRequestId }) =>
    run(refuseAccessRequest, manager, { associationId, accessRequestId, reason: "other", detail: "Not an owner." }),
  bidRequestId: ({ manager, associationId }, { bidRequestId }) =>
    run(editBidRequest, manager, { associationId, bidRequestId, changes: { scope: "Changed." } }),
  candidateId: ({ manager, associationId }, { bidRequestId, candidateId }) =>
    run(recordBid, manager, {
      associationId,
      bidRequestId,
      candidateId,
      uploadId: uploadedBids.get(associationId)!,
      receivedOn: TWO_DAYS_AGO,
      channel: "email",
      amountCents: 1_000_00,
      priceBasis: "per_year",
      thirtyDayCancellation: "yes",
      generalLiability: "on_file",
      workersComp: "on_file",
      scopeLines: [],
    }),
  boardPacketVersionId: ({ manager, associationId }, { boardPacketVersionId }) =>
    run(createShareLink, manager, { associationId, boardPacketVersionId, expiry: "seven_days_after" }),
  contractId: ({ manager, associationId }, { contractId }) =>
    run(correctContract, manager, { associationId, contractId, changes: { subject: "Changed" } }),
  documentId: ({ manager, associationId, chapter }, { documentId }) =>
    run(publishToOwnerArea, manager, {
      associationId,
      record: { type: "association_document", documentId },
      authorisingDirector: DIRECTOR,
      redactionConfirmed: redactionChecklistFor(chapter),
    }),
  directorEntryId: ({ manager, associationId }, { directorEntryId }) =>
    run(recordDirectorLeft, manager, { associationId, directorEntryId, leftOn: TWO_DAYS_AGO }),
  unsortedFileId: ({ manager, associationId }, { unsortedFileId }) =>
    run(sortUnsortedFile, manager, {
      associationId,
      unsortedFileId,
      placement: { kind: "document", section: "bylaws" },
      title: "Sorted",
      documentDate: "2004-03-15",
    }),
  ownerId: ({ manager, associationId }, { ownerId }) =>
    run(editOwner, manager, { associationId, ownerId, changes: { mailingAddress: "2 Changed Street" }, reason: "Moved" }),
  parcelId: ({ manager, associationId }, { parcelId }) =>
    run(editParcel, manager, { associationId, parcelId, changes: { propertyAddress: "2 Changed Street" }, reason: "Corrected" }),
  // Last: a withdrawn Notice's Board Packet can't be shared.
  noticeId: ({ manager, associationId }, { noticeId }) =>
    run(withdrawNotice, manager, { associationId, noticeId, reason: "Postponed" }),
};

/** What the Workspace shows of each record that change is made to, and what it shows once it is made. */
const RESULT_BY_ID: Record<keyof typeof CHANGE_BY_ID, { read: (own: AssociationWithRecords) => Promise<unknown>; changed: unknown }> = {
  accessRequestId: {
    read: async ({ associationId, ids }) =>
      (await listAccessRequests(database, associationId, now())).decided.find(({ id }) => id === ids.accessRequestId)?.state.kind,
    changed: "refused",
  },
  bidRequestId: {
    read: async ({ associationId, ids }) => (await getBidRequest(database, associationId, ids.bidRequestId, now()))?.scope,
    changed: "Changed.",
  },
  candidateId: {
    read: async ({ associationId, ids }) =>
      (await getCandidateBids(database, associationId, ids.bidRequestId, ids.candidateId))?.versions.map(({ amountCents }) => amountCents),
    changed: [1_000_00],
  },
  boardPacketVersionId: {
    read: async ({ associationId, ids }) =>
      (await listBoardPacketVersions(database, associationId, ids.noticeId, now()))
        .find(({ id }) => id === ids.boardPacketVersionId)
        ?.shareLinks.map(({ expiry }) => expiry),
    changed: ["seven_days_after"],
  },
  contractId: {
    read: async ({ associationId, ids }) => (await getContract(database, associationId, ids.contractId, now()))?.contract.subject,
    changed: "Changed",
  },
  documentId: {
    read: async ({ associationId, ids }) => (await getAssociationDocument(database, associationId, ids.documentId, now()))?.ownerArea.kind,
    changed: "shown",
  },
  directorEntryId: {
    read: async ({ associationId, ids }) => (await getDirectorEntry(database, associationId, ids.directorEntryId, now()))?.departure?.leftOn,
    changed: TWO_DAYS_AGO,
  },
  unsortedFileId: {
    read: async ({ associationId, ids }) => {
      const { unsorted, sections } = await listAssociationDocuments(database, associationId, now());
      return {
        unsorted: unsorted.some(({ id }) => id === ids.unsortedFileId),
        sortedInto: sections.filter(({ documents }) => documents.some(({ title }) => title === "Sorted")).map(({ info }) => info.section),
      };
    },
    changed: { unsorted: false, sortedInto: ["bylaws"] },
  },
  ownerId: {
    read: async ({ associationId, ids }) => (await getRosterOwner(database, associationId, ids.ownerId))?.mailingAddress,
    changed: "2 Changed Street",
  },
  parcelId: {
    read: async ({ associationId, ids }) => (await getRosterParcel(database, associationId, ids.parcelId))?.propertyAddress,
    changed: "2 Changed Street",
  },
  noticeId: {
    read: async ({ associationId, ids }) => (await getNotice(database, associationId, ids.noticeId))?.withdrawal?.reason,
    changed: "Postponed",
  },
};

/** Why a command was refused. Any other failure, or none, fails the test. */
async function refusalOf(outcome: Promise<unknown>): Promise<string> {
  const error = await outcome.then(() => null, (caught: unknown) => caught);
  if (error instanceof CommandRefused) return error.message;
  throw error ?? new Error("Nothing was refused.");
}

/** Every command in src/server, found in its source, so one added later is covered too. */
async function everyCommand(): Promise<Command<{ associationId: string }, unknown>[]> {
  const root = path.resolve("src/server");
  const renderer: PdfRenderer = { render: () => Promise.reject(new Error("Nothing should be rendered.")) };
  // These are made with a PDF renderer, so they aren't exported ready to run.
  const commands: unknown[] = [produceBoardPacket(renderer), printNotice(renderer), exportMailingList(renderer)];
  let defined = 0;
  for (const file of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".ts") || file === path.join("commands", "command.ts")) continue;
    const definitions = readFileSync(path.join(root, file), "utf8").match(/(=|return) defineCommand\b/g)?.length ?? 0;
    if (definitions === 0) continue;
    defined += definitions;
    const exported: Record<string, unknown> = await import(pathToFileURL(path.join(root, file)).href);
    commands.push(...Object.values(exported).filter((value) => typeof value === "object" && value !== null && "execute" in value));
  }
  // A command this misses would go untested without a word.
  expect(commands.length).toBe(defined);
  return commands as Command<{ associationId: string }, unknown>[];
}
