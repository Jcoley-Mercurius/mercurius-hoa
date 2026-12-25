import { sql } from "kysely";
import pg from "pg";

import { wordsFor } from "@/lib/words";
import { fictionalPdf } from "@/seed/pdf";
import { addAssociationDocument, addDirectorEntry, uploadUnsorted } from "@/server/association-documents/commands";
import { createAssociation, editAssociationRecord, launchSite } from "@/server/associations/commands";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { addCandidate, openBidRequest } from "@/server/bid-requests/commands";
import { listBoardPacketVersions } from "@/server/board-packets/queries";
import { addDays, localDate } from "@/server/clock/calendar";
import type { Clock } from "@/server/clock/clock";
import type { Actor, RunCommand } from "@/server/commands/command";
import { enterContract } from "@/server/contracts/commands";
import type { Database } from "@/server/db/database";
import { databaseUrl } from "@/server/env";
import type { FileStore } from "@/server/files/file-store";
import type { MemoryTransport } from "@/server/mail/transport";
import { addAgendaItem, createNotice, publishNotice } from "@/server/notices/commands";
import { recordAccessRequest } from "@/server/owner-area/access-requests";
import { applyRosterUpload } from "@/server/roster/commands";
import { getRoster } from "@/server/roster/queries";
import { rosterTemplate } from "@/server/roster/roster-csv";
import { invitedManager, STAFF, uniqueSubdomain, upload } from "./support";

/**
 * A launched Association with one of each kind of record the Workspace has an
 * address for, and its own Manager. Everything in it carries the Association's
 * `label`, so a test can tell that nothing of another's is shown.
 */

const EASTERN = "America/New_York";
export const DIRECTOR = "Avery Director";

/** One id for each kind of record named in a Workspace address, by that part's name. */
export interface WorkspaceRecordIds {
  accessRequestId: string;
  bidRequestId: string;
  boardPacketVersionId: string;
  candidateId: string;
  contractId: string;
  directorEntryId: string;
  documentId: string;
  fileId: string;
  noticeId: string;
  ownerId: string;
  parcelId: string;
  unsortedFileId: string;
}

export type AssociationWithRecords = Awaited<ReturnType<typeof associationWithRecords>>;

export async function associationWithRecords(
  { database, run, files, clock, mailer }: { database: Database; run: RunCommand; files: FileStore; clock: Clock; mailer: MemoryTransport },
  {
    label,
    governingChapter,
    makeBoardPacket,
  }: {
    label: string;
    governingChapter: GoverningChapter;
    /** Left to the test: Playwright's own process can't render one (tests/support/render-board-packet.ts). */
    makeBoardPacket: (manager: Actor, notice: { associationId: string; noticeId: string }) => Promise<unknown>;
  },
) {
  const day = (days: number) => localDate(addDays(clock.now(), days, EASTERN), EASTERN);
  const pdf = (title: string) =>
    upload(files, associationId, fictionalPdf({ title: `${label} ${title}`, paragraphs: [`Kept by ${label}.`] }), "application/pdf");

  const subdomain = uniqueSubdomain("e2e");
  const { associationId } = await run(createAssociation, STAFF, {
    legalName: governingChapter === "718" ? `${label} Condominium Association, Inc.` : `${label} Homeowners' Association, Inc.`,
    county: "Lee",
    subdomain,
    demo: false,
    governingChapter,
  });
  const manager = await invitedManager({ run, mailer }, associationId, `${label} Manager`);
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: label, firmName: `${label} Management`, firmPhone: "(239) 555-0123" },
  });

  const ownerName = `${label} Owner`;
  const parcel = ["99-47-24-01-00900.0010", `1 ${label} Run`, ownerName, `1 ${label} Run`, ...Array(6).fill("")].join(",");
  await run(applyRosterUpload, manager, { associationId, csv: [rosterTemplate(wordsFor(governingChapter)).trim(), parcel].join("\r\n") });
  await run(launchSite, manager, { associationId, authorisingDirector: DIRECTOR });
  const roster = await getRoster(database, associationId);

  const { documentId } = await run(addAssociationDocument, manager, {
    associationId,
    section: "bylaws",
    title: `${label} Bylaws`,
    documentDate: "2004-03-15",
    postedCopy: { uploadId: await pdf("Bylaws"), fileName: `${label} bylaws.pdf` },
  });
  const { directorEntryId } = await run(addDirectorEntry, manager, {
    associationId,
    directorName: `${label} Director`,
    tookOfficeOn: day(-10),
    tookOfficeBy: "elected",
  });
  const { unsortedFileIds } = await run(uploadUnsorted, manager, {
    associationId,
    files: [{ uploadId: await pdf("scan"), fileName: `${label} scan.pdf` }],
  });
  const { accessRequestId, fileId } = await run(recordAccessRequest, manager, {
    associationId,
    channel: "paper",
    receivedOn: day(-1),
    name: `${label} Requester`,
    email: "requester@example.com",
    propertyAddress: `1 ${label} Run`,
    uploadId: await pdf("request"),
  });
  const { contractId } = await run(enterContract, manager, {
    associationId,
    party: `${label} Grounds LLC`,
    subject: `${label} landscape maintenance`,
    signedOn: day(0),
    startsOn: day(0),
    endsOn: day(364),
    firstYearValueCents: 58_800_00,
    thirtyDayCancellation: true,
    signedFile: { uploadId: await pdf("agreement"), fileName: `${label} agreement.pdf` },
  });
  const { bidRequestId } = await run(openBidRequest, manager, {
    associationId,
    title: `${label} pool resurfacing`,
    scope: "Resurface the pool.",
    bidDueOn: day(7),
    competitiveBidsRequired: "yes",
    scopeLines: ["Resurface"],
  });
  const { candidateId } = await run(addCandidate, manager, {
    associationId,
    bidRequestId,
    source: "manager",
    businessName: `${label} Pools`,
  });
  // Two weeks out, so the Notice is posted in good time.
  const { noticeId } = await run(createNotice, manager, {
    associationId,
    meetingType: "board_meeting",
    details: { meetingDate: day(14), startTime: "18:30", place: `${label} Clubhouse`, authorisingDirector: DIRECTOR },
  });
  await run(addAgendaItem, manager, { associationId, noticeId, title: `${label} call to order` });
  await run(publishNotice, manager, { associationId, noticeId });
  await makeBoardPacket(manager, { associationId, noticeId });
  const [boardPacket] = await listBoardPacketVersions(database, associationId, noticeId, clock.now());

  const ids: WorkspaceRecordIds = {
    accessRequestId,
    bidRequestId,
    boardPacketVersionId: boardPacket!.id,
    candidateId,
    contractId,
    directorEntryId,
    documentId,
    fileId,
    noticeId,
    ownerId: roster.owners[0]!.id,
    parcelId: roster.parcels[0]!.id,
    unsortedFileId: unsortedFileIds[0]!,
  };
  return { label, chapter: governingChapter, associationId, subdomain, manager, ids };
}

/**
 * Every row kept for one Association, table by table, its own row and audit log included,
 * and every file stored for it, an upload still in quarantine too: equal before and after
 * when nothing was written for it.
 */
export async function everythingKeptFor(database: Database, associationId: string): Promise<Record<string, string[]>> {
  const storedFiles = await everyFileStoredFor(associationId);
  return database.inAssociation(associationId, async (tx) => {
    const { rows: tables } = await sql<{ name: string }>`
      select c.relname as name from pg_class c
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'association_id'
      where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and has_table_privilege(c.oid, 'select')
      order by 1`.execute(tx);
    // Its own row is the one kept by id.
    const { rows: own } = await sql<{ row: string }>`select t::text as row from association t where id = ${associationId}`.execute(tx);
    const kept: Record<string, string[]> = { storedFiles, association: own.map(({ row }) => row) };
    for (const { name } of tables) {
      const { rows } = await sql<{ row: string }>`select t::text as row from ${sql.table(name)} t where association_id = ${associationId} order by 1`.execute(tx);
      if (rows.length > 0) kept[name] = rows.map(({ row }) => row);
    }
    return kept;
  });
}

/** Storage's own list, in quarantine and in records. The app's role can't read it, so this connects as the test's own. */
async function everyFileStoredFor(associationId: string): Promise<string[]> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    const { rows } = await client.query<{ file: string }>(
      "select concat_ws(' ', bucket_id, name, version, updated_at) as file from storage.objects where name like $1 order by 1",
      [`${associationId}/%`],
    );
    // It has files from the start, so none means this looked in the wrong place.
    if (rows.length === 0) throw new Error(`Storage lists no file for ${associationId}.`);
    return rows.map(({ file }) => file);
  } finally {
    await client.end();
  }
}
