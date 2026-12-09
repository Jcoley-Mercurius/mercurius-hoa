import { isCalendarDate } from "@/server/commands/fields";
import type { CandidateSource } from "@/server/db/schema.generated";
import { formatRate } from "./terms";

/**
 * The Referral Fee (D-029, D-032, D-112, D-113, D-152; L-10). Pure, so the rules
 * are tested on their own; the database opens and recalculates entries by the
 * same rules, and the Staff Console works out every amount here.
 *
 * - A fee arises when a referred Selection becomes Contracted. None arises for a
 *   Contract entered directly, a Candidate the Manager added, the Incumbent (so
 *   none on a re-bid the Incumbent wins), or a Selection that was undone. A
 *   renewal is recorded on the same Contract and opens no fee of its own.
 * - The fee is the rate in the Referral Terms version the Vendor had accepted
 *   when the Referral was made, times the Contract's first-year value, rounded
 *   to the nearest cent, a half cent up.
 * - An entry is owed, then invoiced (date, reference), then paid (date). It can
 *   be Written off (reason) while owed or invoiced. Dates are on Mercurius's
 *   calendar: none in the future, an invoice no earlier than the day the fee was
 *   owed, a payment no earlier than its invoice.
 * - Demo entries are left out of the ledger's totals and its export (D-152).
 */

// ---------------------------------------------------------------------------
// Whether a fee arises, and how much it is
// ---------------------------------------------------------------------------

/** The Selection a Contract was signed after, as the Workspace knows it. */
export interface ContractedSelection {
  /** Where the selected Candidate came from: a Referral, the Manager, or the Incumbent. */
  candidateSource: CandidateSource;
  /** Whether the Selection was undone (D-045). An undone one never gets a Contract. */
  undone: boolean;
}

/** Why a Contract carries no Referral Fee. */
export type NoFeeReason =
  /** Entered on the Contract form, not signed after a Selection (D-099). */
  | "entered_directly"
  /** The Board selected a Candidate the Manager added (D-029). */
  | "manager_added"
  /** The Board selected the Incumbent, as on a re-bid it wins (D-029, D-049). */
  | "incumbent"
  /** The Selection was undone, so no Contract follows it (D-045). */
  | "selection_undone";

export type FeeArises = { arises: true } | { arises: false; reason: NoFeeReason };

/** Whether a Contract owes Mercurius a Referral Fee, given the Selection it followed (null if none). */
export function referralFeeArises(selection: ContractedSelection | null): FeeArises {
  if (!selection) return { arises: false, reason: "entered_directly" };
  if (selection.undone) return { arises: false, reason: "selection_undone" };
  switch (selection.candidateSource) {
    case "referral":
      return { arises: true };
    case "manager":
      return { arises: false, reason: "manager_added" };
    case "incumbent":
      return { arises: false, reason: "incumbent" };
  }
}

/**
 * The fee in whole cents: the rate (hundredths of a percent, 500 is 5%) times the
 * first-year value in cents, to the nearest cent, a half cent rounded up.
 */
export function referralFeeCents(firstYearValueCents: number, rateBasisPoints: number): number {
  if (!Number.isSafeInteger(firstYearValueCents) || firstYearValueCents <= 0) {
    throw new RangeError("A first-year value is a whole number of cents above zero.");
  }
  if (!Number.isSafeInteger(rateBasisPoints) || rateBasisPoints <= 0 || rateBasisPoints > 10_000) {
    throw new RangeError("A rate is above 0% and at most 100%, in hundredths of a percent.");
  }
  const product = BigInt(firstYearValueCents) * BigInt(rateBasisPoints);
  return Number((product * 2n + 10_000n) / 20_000n);
}

// ---------------------------------------------------------------------------
// The ledger
// ---------------------------------------------------------------------------

export type FeeStatus = "owed" | "invoiced" | "paid" | "written_off";

export const FEE_STATUS_LABELS: Record<FeeStatus, string> = {
  owed: "Owed",
  invoiced: "Invoiced",
  paid: "Paid",
  written_off: "Written off",
};

export function isFeeStatus(value: string): value is FeeStatus {
  return Object.hasOwn(FEE_STATUS_LABELS, value);
}

/** A ledger entry as the Staff Console reads it. */
export interface FeeEntry {
  id: string;
  demo: boolean;
  associationId: string;
  associationName: string;
  bidRequestTitle: string;
  businessName: string;
  marketplaceId: string;
  /** When the Bid Request became Contracted. */
  openedAt: Date;
  termsLabel: string;
  rateBasisPoints: number;
  /** The first-year value that counts: the latest recorded while owed. */
  firstYearValueCents: number;
  /** How many values were recorded: more than one means it was recalculated. */
  valuesRecorded: number;
  status: FeeStatus;
  /** YYYY-MM-DD, once invoiced. */
  invoicedOn: string | null;
  invoiceReference: string | null;
  /** YYYY-MM-DD, once paid. */
  paidOn: string | null;
  writeOffReason: string | null;
}

/** An entry's amount: its rate times the value that counts. */
export function feeAmountCents(entry: Pick<FeeEntry, "firstYearValueCents" | "rateBasisPoints">): number {
  return referralFeeCents(entry.firstYearValueCents, entry.rateBasisPoints);
}

export type LedgerTotals = Record<FeeStatus, { entries: number; amountCents: number }>;

/** The ledger's totals by status, in cents. Demo entries are left out (D-152). */
export function ledgerTotals(entries: readonly FeeEntry[]): LedgerTotals {
  const totals: LedgerTotals = {
    owed: { entries: 0, amountCents: 0 },
    invoiced: { entries: 0, amountCents: 0 },
    paid: { entries: 0, amountCents: 0 },
    written_off: { entries: 0, amountCents: 0 },
  };
  for (const entry of entries) {
    if (entry.demo) continue;
    totals[entry.status].entries += 1;
    totals[entry.status].amountCents += feeAmountCents(entry);
  }
  return totals;
}

const CSV_COLUMNS: readonly { header: string; cell: (entry: FeeEntry, timeZone: string) => string }[] = [
  { header: "Owed since", cell: (entry, timeZone) => dayIn(entry.openedAt, timeZone) },
  { header: "Association", cell: (entry) => entry.associationName },
  { header: "Bid Request", cell: (entry) => entry.bidRequestTitle },
  { header: "Vendor", cell: (entry) => entry.businessName },
  { header: "Marketplace ID", cell: (entry) => entry.marketplaceId },
  { header: "Referral Terms", cell: (entry) => entry.termsLabel },
  { header: "Rate", cell: (entry) => formatRate(entry.rateBasisPoints) },
  { header: "First-year value", cell: (entry) => dollars(entry.firstYearValueCents) },
  { header: "Amount", cell: (entry) => dollars(feeAmountCents(entry)) },
  { header: "Status", cell: (entry) => FEE_STATUS_LABELS[entry.status] },
  { header: "Invoiced on", cell: (entry) => entry.invoicedOn ?? "" },
  { header: "Invoice reference", cell: (entry) => entry.invoiceReference ?? "" },
  { header: "Paid on", cell: (entry) => entry.paidOn ?? "" },
  { header: "Write-off reason", cell: (entry) => entry.writeOffReason ?? "" },
];

/**
 * The ledger as a CSV for Mercurius finance, oldest entry first, with amounts as
 * plain numbers (1234.50). Demo entries are left out (D-152). A cell that a
 * spreadsheet would read as a formula is prefixed with an apostrophe.
 */
export function ledgerCsv(entries: readonly FeeEntry[], timeZone: string): string {
  const rows = entries
    .filter((entry) => !entry.demo)
    .sort((a, b) => a.openedAt.getTime() - b.openedAt.getTime() || a.id.localeCompare(b.id));
  const lines = [
    CSV_COLUMNS.map((column) => column.header),
    ...rows.map((entry) => CSV_COLUMNS.map((column) => column.cell(entry, timeZone))),
  ];
  return `${lines.map((line) => line.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Cents as a plain number of dollars, two places: 123450 is "1234.50". */
function dollars(cents: number): string {
  return `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

function dayIn(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
}

// ---------------------------------------------------------------------------
// Moving an entry (D-113)
// ---------------------------------------------------------------------------

export type FeeMove =
  | { to: "invoiced"; invoicedOn: string; reference: string }
  | { to: "paid"; paidOn: string }
  | { to: "written_off"; reason: string };

/** Where each status can move to. */
const MOVES: Record<FeeStatus, readonly FeeMove["to"][]> = {
  owed: ["invoiced", "written_off"],
  invoiced: ["paid", "written_off"],
  paid: [],
  written_off: [],
};

/** The moves open to an entry in this status. */
export function movesFrom(status: FeeStatus): readonly FeeMove["to"][] {
  return MOVES[status];
}

/**
 * Checks a move against an entry, on `today` (YYYY-MM-DD, Mercurius's calendar).
 * Returns the problem in words, or null if the move can be made.
 */
export function feeMoveProblem(
  entry: Pick<FeeEntry, "status" | "invoicedOn"> & { owedOn: string },
  move: FeeMove,
  today: string,
): string | null {
  if (!MOVES[entry.status].includes(move.to)) {
    switch (move.to) {
      case "invoiced":
        return "Only an owed fee can be invoiced.";
      case "paid":
        return "Only an invoiced fee can be marked paid.";
      case "written_off":
        return "Only an owed or invoiced fee can be Written off.";
    }
  }
  switch (move.to) {
    case "invoiced":
      if (!isCalendarDate(move.invoicedOn.trim())) return "The invoice date must be a date such as 2026-12-15.";
      if (move.invoicedOn.trim() > today) return "The invoice date can't be in the future.";
      if (move.invoicedOn.trim() < entry.owedOn) return `The invoice date can't be before the fee was owed, on ${entry.owedOn}.`;
      if (!move.reference.trim()) return "The invoice reference is required.";
      return null;
    case "paid":
      if (!isCalendarDate(move.paidOn.trim())) return "The payment date must be a date such as 2026-12-15.";
      if (move.paidOn.trim() > today) return "The payment date can't be in the future.";
      if (entry.invoicedOn && move.paidOn.trim() < entry.invoicedOn) {
        return `The payment date can't be before the invoice date, ${entry.invoicedOn}.`;
      }
      return null;
    case "written_off":
      if (!move.reason.trim()) return "Say why the fee is being Written off.";
      return null;
  }
}
