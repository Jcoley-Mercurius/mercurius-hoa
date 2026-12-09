import { sql } from "kysely";

import { CommandRefused } from "@/server/commands/command";
import type { Tx } from "@/server/db/database";
import {
  feeMoveProblem,
  isFeeStatus,
  ledgerCsv,
  type FeeEntry,
  type FeeMove,
} from "@/server/referrals/fee";
import { MERCURIUS_TIME_ZONE } from "@/server/referrals/terms";
import { localDate } from "@/server/clock/calendar";
import { isPostgresError } from "./database";
import type { SignedInStaff, StaffServices } from "./services";
import { mercuriusToday } from "./vendors";

/**
 * The Referral Fee ledger in the Staff Console (D-033, D-113, D-152, D-190).
 *
 * An entry opens owed when a referred Selection becomes Contracted, and its value
 * follows corrections of the Contract's first-year value while it is owed; the
 * database does both as the Manager attaches or corrects the Contract. Any
 * Mercurius Staff account moves an entry to invoiced, paid or Written off,
 * through staff_console.move_referral_fee, which logs each move. Every amount is
 * worked out by the fee module (referrals/fee.ts).
 *
 * The ledger lists real entries, with their totals and CSV export; demo entries
 * show only with their demo Association, are never moved, and are left out of
 * the totals and export (D-152).
 */

export const MOVE_REFERRAL_FEE = "referral_fee.move";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** One value an entry was worked out from: when it opened, or a correction while owed. */
export interface FeeValueRecord {
  firstYearValueCents: number;
  contractVersion: number;
  recordedAt: Date;
  recordedByName: string;
}

/** One move staff made. */
export interface FeeMoveRecord {
  status: "invoiced" | "paid" | "written_off";
  invoicedOn: string | null;
  invoiceReference: string | null;
  paidOn: string | null;
  reason: string | null;
  recordedAt: Date;
  staffName: string;
}

export interface FeeEntryDetail extends FeeEntry {
  /** The day it was owed from, on Mercurius's calendar. */
  owedOn: string;
  /** Oldest first. */
  values: FeeValueRecord[];
  /** Oldest first. */
  moves: FeeMoveRecord[];
}

async function readEntries(tx: Tx, where: { demo?: boolean; associationId?: string; id?: string }): Promise<FeeEntry[]> {
  let query = tx.selectFrom("mercurius.referralFeeEntry").selectAll();
  if (where.demo !== undefined) query = query.where("demo", "=", where.demo);
  if (where.associationId !== undefined) query = query.where("associationId", "=", where.associationId);
  if (where.id !== undefined) query = query.where("id", "=", where.id);
  const rows = await query.orderBy("openedAt", "desc").orderBy("id").execute();
  return rows.map((row) => {
    const status = row.status!;
    if (!isFeeStatus(status)) throw new Error(`Unknown Referral Fee status ${status}`);
    return {
      id: row.id!,
      demo: row.demo!,
      associationId: row.associationId!,
      associationName: row.associationName!,
      bidRequestTitle: row.bidRequestTitle!,
      businessName: row.businessName!,
      marketplaceId: row.marketplaceId!,
      openedAt: new Date(row.openedAt!),
      termsLabel: row.termsLabel!,
      rateBasisPoints: row.rateBasisPoints!,
      firstYearValueCents: Number(row.firstYearValueCents),
      valuesRecorded: row.valuesRecorded!,
      status,
      invoicedOn: row.invoicedOn,
      invoiceReference: row.invoiceReference,
      paidOn: row.paidOn,
      writeOffReason: row.writeOffReason,
    };
  });
}

/** Every real entry, newest first. Never a demo one (D-152). */
export async function listReferralFees(services: Pick<StaffServices, "database">): Promise<FeeEntry[]> {
  return services.database.transaction((tx) => readEntries(tx, { demo: false }));
}

/** One Association's entries, newest first: the only place a demo Association's show (D-152). */
export async function referralFeesOf(services: Pick<StaffServices, "database">, associationId: string): Promise<FeeEntry[]> {
  if (!UUID.test(associationId)) return [];
  return services.database.transaction((tx) => readEntries(tx, { associationId }));
}

/** One entry with the values it was worked out from and the moves made; null if there's none. */
export async function getReferralFee(services: Pick<StaffServices, "database">, feeId: string): Promise<FeeEntryDetail | null> {
  if (!UUID.test(feeId)) return null;
  return services.database.transaction(async (tx) => {
    const [entry] = await readEntries(tx, { id: feeId });
    if (!entry) return null;
    const values = await tx
      .selectFrom("mercurius.referralFeeValue")
      .select(["firstYearValueCents", "contractVersion", "recordedAt", "recordedByName"])
      .where("feeId", "=", feeId)
      .orderBy("id")
      .execute();
    const moves = await tx
      .selectFrom("mercurius.referralFeeStatus")
      .select(["status", "invoicedOn", "invoiceReference", "paidOn", "reason", "recordedAt", "staffName"])
      .where("feeId", "=", feeId)
      .orderBy("id")
      .execute();
    return {
      ...entry,
      owedOn: localDate(entry.openedAt, MERCURIUS_TIME_ZONE),
      values: values.map((row) => ({
        firstYearValueCents: Number(row.firstYearValueCents),
        contractVersion: row.contractVersion,
        recordedAt: new Date(row.recordedAt),
        recordedByName: row.recordedByName,
      })),
      moves: moves.map((row) => ({
        status: row.status as FeeMoveRecord["status"],
        invoicedOn: row.invoicedOn,
        invoiceReference: row.invoiceReference,
        paidOn: row.paidOn,
        reason: row.reason,
        recordedAt: new Date(row.recordedAt),
        staffName: row.staffName,
      })),
    };
  });
}

/** The ledger as a CSV for Mercurius finance, real entries only (D-113, D-152). */
export async function exportReferralFees(
  services: Pick<StaffServices, "database" | "clock">,
): Promise<{ csv: string; fileName: string }> {
  const entries = await listReferralFees(services);
  return {
    csv: ledgerCsv(entries, MERCURIUS_TIME_ZONE),
    fileName: `referral-fees-${mercuriusToday(services)}.csv`,
  };
}

/** Moves an entry on: invoiced, paid or Written off. Any Mercurius Staff account may (D-113). */
export async function moveReferralFee(
  services: Pick<StaffServices, "database" | "clock">,
  staff: Pick<SignedInStaff, "id">,
  feeId: string,
  move: FeeMove,
): Promise<void> {
  const entry = await getReferralFee(services, feeId);
  if (!entry) throw new CommandRefused(MOVE_REFERRAL_FEE, "There is no such Referral Fee entry.");
  if (entry.demo) {
    throw new CommandRefused(MOVE_REFERRAL_FEE, "Demo fee entries belong to the demo, so they aren't moved in the Staff Console.");
  }
  const problem = feeMoveProblem(entry, move, mercuriusToday(services));
  if (problem) throw new CommandRefused(MOVE_REFERRAL_FEE, problem);

  const detail =
    move.to === "invoiced"
      ? { invoicedOn: move.invoicedOn.trim(), reference: move.reference.trim() }
      : move.to === "paid"
        ? { paidOn: move.paidOn.trim() }
        : { reason: move.reason.trim() };
  try {
    await services.database.transaction((tx) =>
      sql`
        select staff_console.move_referral_fee(
          ${staff.id}::uuid, ${services.clock.now()}, ${feeId}::uuid, ${move.to}, ${JSON.stringify(detail)}::jsonb
        )
      `.execute(tx),
    );
  } catch (error) {
    // A move made by someone else in the meantime: each status is reached once.
    if (isPostgresError(error, "23505")) {
      throw new CommandRefused(MOVE_REFERRAL_FEE, "Someone has just moved this fee. Reload the page and try again.");
    }
    if (isPostgresError(error, "23514") || isPostgresError(error, "P0002")) {
      throw new CommandRefused(MOVE_REFERRAL_FEE, (error as Error).message.replace(/\.?$/, "."));
    }
    throw error;
  }
}
