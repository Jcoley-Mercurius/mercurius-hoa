import { sql, type RawBuilder } from "kysely";

import { CommandRefused } from "@/server/commands/command";
import { isLate, possibleDuplicates } from "@/server/bid-requests/bid-maths";
import type {
  BidChannel,
  BidRequestState,
  BidStatement,
  GeneralLiabilityCover,
  PriceBasis,
  ScopeLineMark,
  WorkersCompCover,
} from "@/server/db/schema.generated";
import type { Tx } from "@/server/db/database";
import type { StoredFile } from "@/server/files/file-store";
import { isPostgresError } from "./database";
import type { SignedInStaff, StaffServices } from "./services";

/**
 * Referral Requests in the Staff Console (D-102, D-103, D-109, D-114).
 *
 * The queue lists every Referral Request by name. Opening one goes through
 * staff_console.open_referral_request, which returns only the D-103 fields and
 * logs the view as Mercurius activity; so does opening a shared scope document
 * or the original file of one of staff's own Referrals' Bids (D-244).
 * Staff answer with No Marketplace Vendor fits through staff_console.answer_no_fit,
 * or with Referrals (referrals.ts). Opening a request shows staff their own
 * Referrals on it: each one's status, Bids and outcome, never who was selected
 * instead (D-103, ADR-0001).
 */

export const ANSWER_NO_FIT = "referral_request.no_fit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Where a Referral Request stands for staff. A Referral replaces a no-fit answer (D-109). */
export type QueueStatus = "waiting" | "no_fit" | "referred" | "withdrawn";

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
  /** How many Vendors have been referred to it. */
  referrals: number;
}

/** A referred Candidate's status, as staff see it: Not considered shows without its reason (D-110). */
export type ReferralStatus = "awaiting" | "bid_received" | "declined" | "no_response" | "not_considered";

/** How a Referral came out, for it alone: never who was selected instead (D-103). */
export type ReferralOutcome = "selected" | "not_selected" | "cancelled";

/** One of staff's own Referrals on a Referral Request (D-103). */
export interface ReferralMade {
  candidateId: string;
  businessName: string;
  marketplaceId: string;
  madeAt: Date;
  staffName: string;
  approvedOn: string;
  status: ReferralStatus;
  /** Null until the Board selects, or the Bid Request is cancelled. */
  outcome: ReferralOutcome | null;
  /** The first-year Contract value, when this Vendor was selected. */
  firstYearValueCents: number | null;
  /** Its own Bid's versions, oldest first. */
  bids: ReferralBidVersion[];
}

/**
 * One version of a referred Candidate's Bid, whole, as staff see it (D-052,
 * D-103, D-108): who entered it, and the late and possible-duplicate flags worked
 * out now (D-131). Never the Manager's notes on it (D-053).
 */
export interface ReferralBidVersion {
  id: string;
  version: number;
  recordedAt: Date;
  /** Why there is a new version; null for the first. */
  reason: string | null;
  enteredBy: { kind: "staff" | "manager"; name: string };
  receivedOn: string;
  channel: BidChannel;
  amountCents: number | null;
  priceBasis: PriceBasis;
  termMonths: number | null;
  startOn: string | null;
  thirtyDayCancellation: BidStatement;
  generalLiability: GeneralLiabilityCover;
  generalLiabilityExpiresOn: string | null;
  workersComp: WorkersCompCover;
  workersCompExpiresOn: string | null;
  priceTerms: string | null;
  beyondScope: string | null;
  otherExclusions: string | null;
  licencesStated: string | null;
  marks: { scopeLineId: string; mark: ScopeLineMark; note: string | null }[];
  /** Received after the bid due date; false once the due date is no longer shown. */
  late: boolean;
  /** An earlier version received the same day, which this may duplicate (D-108). */
  possibleDuplicateOf: number | null;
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
  /**
   * The Bid Request's current Scope Lines with their ids, for marking a Bid. None
   * once the request is withdrawn or the Bid Request closed out.
   */
  bidScopeLines: { id: string; position: number; description: string }[];
  /** The Association's time zone: a Bid's dates are on its calendar (D-069). */
  timeZone: string;
  documents: { id: string; title: string; contentType: string; sizeBytes: number }[];
  withdrawal: { withdrawnAt: Date; reason: string } | null;
  noFit: { answeredAt: Date; reason: string | null } | null;
  /** The Manager who asked, whom an introduction copies while they manage the Association. */
  requestedById: string;
  referralsMade: ReferralMade[];
}

function status(row: { withdrawnAt: unknown; noFitAt: unknown; referrals: number | null }): QueueStatus {
  if (row.withdrawnAt) return "withdrawn";
  if ((row.referrals ?? 0) > 0) return "referred";
  if (row.noFitAt) return "no_fit";
  return "waiting";
}

/** Every Referral Request, newest first: waiting ones before the rest. */
export async function listReferralQueue(services: StaffServices): Promise<QueuedReferralRequest[]> {
  const rows = await services.database.transaction((tx) =>
    tx
      .selectFrom("staffConsole.referralQueue")
      .select([
        "id",
        "associationId",
        "associationName",
        "demo",
        "title",
        "state",
        "requestedAt",
        "bidDueOn",
        "withdrawnAt",
        "noFitAt",
        "referrals",
      ])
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
      referrals: row.referrals ?? 0,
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
  bidScopeLines: { id: string; position: number; description: string }[];
  timeZone: string;
  documents: { id: string; title: string; contentType: string; sizeBytes: number }[];
  requestedById: string;
  referrals: number;
  referralsMade: (Omit<ReferralMade, "madeAt" | "firstYearValueCents" | "bids" | "status" | "outcome"> & {
    madeAt: string;
    status: string;
    outcome: string | null;
    firstYearValueCents: string | number | null;
    bids: BidRow[];
  })[];
}

/** One Bid version as open_referral_request returns it. */
interface BidRow {
  id: string;
  version: number;
  receivedOn: string;
  amountCents: string | number | null;
  priceBasis: string;
  recordedAt: string;
  reason: string | null;
  enteredByKind: string;
  enteredByName: string;
  channel: string;
  termMonths: number | null;
  startOn: string | null;
  thirtyDayCancellation: string;
  generalLiability: string;
  generalLiabilityExpiresOn: string | null;
  workersComp: string;
  workersCompExpiresOn: string | null;
  priceTerms: string | null;
  beyondScope: string | null;
  otherExclusions: string | null;
  licencesStated: string | null;
  marks: { scopeLineId: string; mark: string; note: string | null }[];
}

/** A Bid's versions as staff see them, with late and possible duplicate worked out now (D-131). */
function bidVersions(rows: readonly BidRow[], bidDueOn: string | null): ReferralBidVersion[] {
  const duplicates = possibleDuplicates(rows);
  return rows.map((bid) => ({
    id: bid.id,
    version: bid.version,
    recordedAt: new Date(bid.recordedAt),
    reason: bid.reason,
    enteredBy: { kind: bid.enteredByKind as "staff" | "manager", name: bid.enteredByName },
    receivedOn: bid.receivedOn,
    channel: bid.channel as BidChannel,
    amountCents: bid.amountCents === null ? null : Number(bid.amountCents),
    priceBasis: bid.priceBasis as PriceBasis,
    termMonths: bid.termMonths,
    startOn: bid.startOn,
    thirtyDayCancellation: bid.thirtyDayCancellation as BidStatement,
    generalLiability: bid.generalLiability as GeneralLiabilityCover,
    generalLiabilityExpiresOn: bid.generalLiabilityExpiresOn,
    workersComp: bid.workersComp as WorkersCompCover,
    workersCompExpiresOn: bid.workersCompExpiresOn,
    priceTerms: bid.priceTerms,
    beyondScope: bid.beyondScope,
    otherExclusions: bid.otherExclusions,
    licencesStated: bid.licencesStated,
    marks: bid.marks.map((mark) => ({ ...mark, mark: mark.mark as ScopeLineMark })),
    late: bidDueOn !== null && isLate(bid.receivedOn, bidDueOn),
    possibleDuplicateOf: duplicates.get(bid.version) ?? null,
  }));
}

/** Opens one Referral Request, logging the view as Mercurius activity (D-114); null if there's none. */
export async function openReferralRequest(
  services: StaffServices,
  staff: SignedInStaff,
  referralRequestId: string,
): Promise<OpenedReferralRequest | null> {
  if (!UUID.test(referralRequestId)) return null;
  try {
    return await services.database.transaction((tx) => openReferralRequestIn(tx, staff.id, services.clock.now(), referralRequestId));
  } catch (error) {
    if (isPostgresError(error, "P0002")) return null;
    throw error;
  }
}

/**
 * The same, inside a Staff Console transaction already open, such as a
 * Referral's. A request that doesn't exist raises Postgres's no_data_found.
 */
export async function openReferralRequestIn(
  tx: Tx,
  staffId: string,
  now: Date,
  referralRequestId: string,
): Promise<OpenedReferralRequest> {
  const { rows } = await sql<{ opened: OpenedRow }>`
    select staff_console.open_referral_request(${staffId}::uuid, ${now}, ${referralRequestId}::uuid) as opened
  `.execute(tx);
  const row = rows[0]!.opened;
  const { withdrawnAt, withdrawalReason, noFitAt, noFitReason, referralsMade, ...rest } = row;
  return {
    ...rest,
    state: row.state as BidRequestState,
    requestedAt: new Date(row.requestedAt),
    status: status(row),
    documents: row.documents.map((document) => ({ ...document, sizeBytes: Number(document.sizeBytes) })),
    withdrawal: withdrawnAt ? { withdrawnAt: new Date(withdrawnAt), reason: withdrawalReason! } : null,
    noFit: noFitAt ? { answeredAt: new Date(noFitAt), reason: noFitReason } : null,
    referralsMade: referralsMade.map((made) => ({
      candidateId: made.candidateId,
      businessName: made.businessName,
      marketplaceId: made.marketplaceId,
      madeAt: new Date(made.madeAt),
      staffName: made.staffName,
      approvedOn: made.approvedOn,
      status: made.status as ReferralStatus,
      outcome: made.outcome as ReferralOutcome | null,
      firstYearValueCents: made.firstYearValueCents === null ? null : Number(made.firstYearValueCents),
      bids: bidVersions(made.bids, row.bidDueOn),
    })),
  };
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
  return openKeptFile(
    services,
    sql`staff_console.open_shared_document(
      ${staff.id}::uuid, ${services.clock.now()}, ${referralRequestId}::uuid, ${documentId}::uuid
    )`,
  );
}

/**
 * Opens the original file of one version of staff's own Referral's Bid, with its
 * bytes, logging it as Mercurius activity (D-244); null for any other Candidate's
 * Bid. Staff open it for as long as they see the version, after close included.
 */
export async function openReferralBidFile(
  services: StaffServices,
  staff: SignedInStaff,
  bidVersionId: string,
): Promise<{ file: StoredFile; bytes: Uint8Array } | null> {
  if (!UUID.test(bidVersionId)) return null;
  return openKeptFile(
    services,
    sql`staff_console.open_referral_bid_file(${staff.id}::uuid, ${services.clock.now()}, ${bidVersionId}::uuid)`,
  );
}

/**
 * Calls a staff_console function that returns where a file is kept and logs the
 * opening, then reads the file's bytes; null when the function finds nothing.
 */
async function openKeptFile(
  services: StaffServices,
  opening: RawBuilder<unknown>,
): Promise<{ file: StoredFile; bytes: Uint8Array } | null> {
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
        from ${opening}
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
