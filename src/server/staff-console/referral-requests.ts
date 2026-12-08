import { sql } from "kysely";

import { CommandRefused } from "@/server/commands/command";
import type { BidRequestState } from "@/server/db/schema.generated";
import type { StoredFile } from "@/server/files/file-store";
import { isPostgresError } from "./database";
import type { SignedInStaff, StaffServices } from "./services";

/**
 * Referral Requests in the Staff Console (D-102, D-103, D-109, D-114).
 *
 * The queue lists every Referral Request by name. Opening one goes through
 * staff_console.open_referral_request, which returns only the D-103 fields and
 * logs the view as Mercurius activity; so does opening a shared scope document.
 * Staff answer with No Marketplace Vendor fits through staff_console.answer_no_fit.
 * Referrals come with a later ticket.
 */

export const ANSWER_NO_FIT = "referral_request.no_fit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Where a Referral Request stands for staff. */
export type QueueStatus = "waiting" | "no_fit" | "withdrawn";

export interface QueuedReferralRequest {
  id: string;
  associationId: string;
  associationName: string;
  demo: boolean;
  title: string;
  state: BidRequestState;
  requestedAt: Date;
  /** Null once the Bid Request is Contracted or Cancelled (D-103). */
  bidDueOn: string | null;
  status: QueueStatus;
}

export interface OpenedReferralRequest extends QueuedReferralRequest {
  bidRequestId: string;
  /** Contracted or Cancelled: staff see only what identifies it (D-103). */
  closedOut: boolean;
  scope: string | null;
  desiredStartOn: string | null;
  county: string | null;
  communityZip: string | null;
  scopeLines: string[];
  documents: { id: string; title: string; contentType: string; sizeBytes: number }[];
  withdrawal: { withdrawnAt: Date; reason: string } | null;
  noFit: { answeredAt: Date; reason: string | null } | null;
}

function status(row: { withdrawnAt: unknown; noFitAt: unknown }): QueueStatus {
  if (row.withdrawnAt) return "withdrawn";
  if (row.noFitAt) return "no_fit";
  return "waiting";
}

/** Every Referral Request, newest first: waiting ones before the rest. */
export async function listReferralQueue(services: StaffServices): Promise<QueuedReferralRequest[]> {
  const rows = await services.database.transaction((tx) =>
    tx
      .selectFrom("staffConsole.referralQueue")
      .select(["id", "associationId", "associationName", "demo", "title", "state", "requestedAt", "bidDueOn", "withdrawnAt", "noFitAt"])
      .orderBy("requestedAt", "desc")
      .orderBy("id")
      .execute(),
  );
  const queue = rows.map(
    (row): QueuedReferralRequest => ({
      id: row.id!,
      associationId: row.associationId!,
      associationName: row.associationName!,
      demo: row.demo!,
      title: row.title!,
      state: row.state as BidRequestState,
      requestedAt: new Date(row.requestedAt!),
      bidDueOn: row.bidDueOn,
      status: status(row),
    }),
  );
  const waiting = (request: QueuedReferralRequest) => (request.status === "waiting" && request.state === "open" ? 0 : 1);
  return queue.sort((a, b) => waiting(a) - waiting(b));
}

/**
 * What open_referral_request returns. Its JSON keys arrive camel-cased: the
 * database's CamelCasePlugin renames nested keys as well as columns.
 */
interface OpenedRow {
  id: string;
  associationId: string;
  bidRequestId: string;
  associationName: string;
  demo: boolean;
  title: string;
  state: string;
  requestedAt: string;
  withdrawnAt: string | null;
  withdrawalReason: string | null;
  noFitAt: string | null;
  noFitReason: string | null;
  closedOut: boolean;
  scope: string | null;
  bidDueOn: string | null;
  desiredStartOn: string | null;
  county: string | null;
  communityZip: string | null;
  scopeLines: string[];
  documents: { id: string; title: string; contentType: string; sizeBytes: number }[];
}

/** Opens one Referral Request, logging the view as Mercurius activity (D-114); null if there's none. */
export async function openReferralRequest(
  services: StaffServices,
  staff: SignedInStaff,
  referralRequestId: string,
): Promise<OpenedReferralRequest | null> {
  if (!UUID.test(referralRequestId)) return null;
  try {
    const row = await services.database.transaction(async (tx) => {
      const { rows } = await sql<{ opened: OpenedRow }>`
        select staff_console.open_referral_request(${staff.id}::uuid, ${services.clock.now()}, ${referralRequestId}::uuid) as opened
      `.execute(tx);
      return rows[0]!.opened;
    });
    const { withdrawnAt, withdrawalReason, noFitAt, noFitReason, ...rest } = row;
    return {
      ...rest,
      state: row.state as BidRequestState,
      requestedAt: new Date(row.requestedAt),
      status: status(row),
      documents: row.documents.map((document) => ({ ...document, sizeBytes: Number(document.sizeBytes) })),
      withdrawal: withdrawnAt ? { withdrawnAt: new Date(withdrawnAt), reason: withdrawalReason! } : null,
      noFit: noFitAt ? { answeredAt: new Date(noFitAt), reason: noFitReason } : null,
    };
  } catch (error) {
    if (isPostgresError(error, "P0002")) return null;
    throw error;
  }
}

/**
 * Opens a scope document shared on a Referral Request, with its bytes, logging
 * it as Mercurius activity; null unless it is shared and still visible (D-103).
 */
export async function openSharedDocument(
  services: StaffServices,
  staff: SignedInStaff,
  referralRequestId: string,
  documentId: string,
): Promise<{ file: StoredFile; bytes: Uint8Array } | null> {
  if (!UUID.test(referralRequestId) || !UUID.test(documentId)) return null;
  try {
    const kept = await services.database.transaction(async (tx) => {
      const { rows } = await sql<{
        fileId: string;
        associationId: string;
        storageKey: string;
        contentType: string;
        sizeBytes: string;
        sha256: string;
        storedAt: Date;
        fileName: string | null;
      }>`
        select file_id as "fileId", association_id as "associationId", storage_key as "storageKey",
          content_type as "contentType", size_bytes as "sizeBytes", sha256, stored_at as "storedAt",
          file_name as "fileName"
        from staff_console.open_shared_document(
          ${staff.id}::uuid, ${services.clock.now()}, ${referralRequestId}::uuid, ${documentId}::uuid
        )
      `.execute(tx);
      return rows[0]!;
    });
    const bytes = await services.files.readKept(kept.storageKey);
    return {
      file: {
        id: kept.fileId,
        associationId: kept.associationId,
        contentType: kept.contentType,
        sizeBytes: Number(kept.sizeBytes),
        sha256: kept.sha256,
        storedAt: new Date(kept.storedAt),
        fileName: kept.fileName,
      },
      bytes,
    };
  } catch (error) {
    if (isPostgresError(error, "P0002")) return null;
    throw error;
  }
}

/** Answers a Referral Request with No Marketplace Vendor fits, with an optional plain reason (D-109). */
export async function answerNoFit(
  services: StaffServices,
  staff: SignedInStaff,
  referralRequestId: string,
  reason: string,
): Promise<void> {
  if (!UUID.test(referralRequestId)) throw new CommandRefused(ANSWER_NO_FIT, "There is no such Referral Request.");
  try {
    await services.database.transaction((tx) =>
      sql`
        select staff_console.answer_no_fit(${staff.id}::uuid, ${services.clock.now()}, ${referralRequestId}::uuid, ${reason})
      `.execute(tx),
    );
  } catch (error) {
    if (isPostgresError(error, "P0002")) throw new CommandRefused(ANSWER_NO_FIT, "There is no such Referral Request.");
    if (isPostgresError(error, "23505")) throw new CommandRefused(ANSWER_NO_FIT, "This Referral Request is already answered.");
    if (isPostgresError(error, "23514")) throw new CommandRefused(ANSWER_NO_FIT, (error as Error).message.replace(/\.?$/, "."));
    throw error;
  }
}
