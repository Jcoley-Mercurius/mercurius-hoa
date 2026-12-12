import { describe, expect, it } from "vitest";

import {
  feeMoveProblem,
  ledgerCsv,
  ledgerTotals,
  movesFrom,
  referralFeeArises,
  referralFeeCents,
  type FeeEntry,
} from "@/server/referrals/fee";

/**
 * Ticket 38: the Referral Fee (D-029, D-032, D-112, D-113, D-152). A fee arises
 * only when a referred Selection becomes Contracted, at the rate in the Referral
 * Terms accepted at the Referral times the first-year value; it moves from owed
 * to invoiced and paid, or is Written off; demo entries stay out of the totals
 * and export.
 */

describe("whether a Contract owes a Referral Fee", () => {
  it("owes one when the Board selected a Candidate a Referral made", () => {
    expect(referralFeeArises({ candidateSource: "referral", undone: false })).toEqual({ arises: true });
  });

  it("owes none for a Contract entered directly, with no Selection", () => {
    expect(referralFeeArises(null)).toEqual({ arises: false, reason: "entered_directly" });
  });

  it("owes none for a Candidate the Manager added", () => {
    expect(referralFeeArises({ candidateSource: "manager", undone: false })).toEqual({
      arises: false,
      reason: "manager_added",
    });
  });

  it("owes none for the Incumbent, as on a re-bid it wins", () => {
    expect(referralFeeArises({ candidateSource: "incumbent", undone: false })).toEqual({
      arises: false,
      reason: "incumbent",
    });
  });

  it("owes none for an undone Selection, even of a referred Candidate", () => {
    expect(referralFeeArises({ candidateSource: "referral", undone: true })).toEqual({
      arises: false,
      reason: "selection_undone",
    });
  });
});

describe("the fee's amount", () => {
  it("is the rate times the first-year value", () => {
    // 5% of $58,800.
    expect(referralFeeCents(58_800_00, 500)).toBe(2_940_00);
    // 7.25% of $54,200.
    expect(referralFeeCents(54_200_00, 725)).toBe(3_929_50);
  });

  it("rounds to the nearest cent, a half cent up", () => {
    // 5% of $0.09 is 0.45 of a cent; of $0.10, exactly half a cent; of $0.11, 0.55.
    expect(referralFeeCents(9, 500)).toBe(0);
    expect(referralFeeCents(10, 500)).toBe(1);
    expect(referralFeeCents(11, 500)).toBe(1);
    // 3.33% of $1,234.56 is 4,111.0848 cents.
    expect(referralFeeCents(1_234_56, 333)).toBe(41_11);
  });

  it("is exact for large Contracts", () => {
    // 12.5% of $90,071,992.55: beyond what floating point multiplies exactly.
    expect(referralFeeCents(9_007_199_255, 1_250)).toBe(1_125_899_907);
  });

  it("refuses a value or rate that can't be one", () => {
    expect(() => referralFeeCents(0, 500)).toThrow(RangeError);
    expect(() => referralFeeCents(10.5, 500)).toThrow(RangeError);
    expect(() => referralFeeCents(100, 0)).toThrow(RangeError);
    expect(() => referralFeeCents(100, 10_001)).toThrow(RangeError);
  });
});

describe("moving an entry", () => {
  const owed = { status: "owed" as const, invoicedOn: null, owedOn: "2027-01-10" };
  const invoiced = { status: "invoiced" as const, invoicedOn: "2027-01-15", owedOn: "2027-01-10" };
  const today = "2027-02-01";

  it("moves owed to invoiced or Written off, invoiced to paid or Written off, and nothing on from paid or Written off", () => {
    expect(movesFrom("owed")).toEqual(["invoiced", "written_off"]);
    expect(movesFrom("invoiced")).toEqual(["paid", "written_off"]);
    expect(movesFrom("paid")).toEqual([]);
    expect(movesFrom("written_off")).toEqual([]);
  });

  it("invoices an owed fee with its date and reference", () => {
    expect(feeMoveProblem(owed, { to: "invoiced", invoicedOn: "2027-01-15", reference: "INV-1042" }, today)).toBeNull();
    expect(feeMoveProblem(owed, { to: "invoiced", invoicedOn: "2027-01-15", reference: " " }, today)).toBe(
      "The invoice reference is required.",
    );
    expect(feeMoveProblem(owed, { to: "invoiced", invoicedOn: "15/01/2027", reference: "INV-1042" }, today)).toBe(
      "The invoice date must be a date such as 2026-12-15.",
    );
    expect(feeMoveProblem(owed, { to: "invoiced", invoicedOn: "2027-02-02", reference: "INV-1042" }, today)).toBe(
      "The invoice date can't be in the future.",
    );
    expect(feeMoveProblem(owed, { to: "invoiced", invoicedOn: "2027-01-09", reference: "INV-1042" }, today)).toBe(
      "The invoice date can't be before the fee was owed, on 2027-01-10.",
    );
  });

  it("marks an invoiced fee paid, on or after the invoice date", () => {
    expect(feeMoveProblem(invoiced, { to: "paid", paidOn: "2027-01-15" }, today)).toBeNull();
    expect(feeMoveProblem(invoiced, { to: "paid", paidOn: "2027-01-14" }, today)).toBe(
      "The payment date can't be before the invoice date, 2027-01-15.",
    );
    expect(feeMoveProblem(invoiced, { to: "paid", paidOn: "2027-02-02" }, today)).toBe(
      "The payment date can't be in the future.",
    );
  });

  it("never pays a fee that wasn't invoiced, nor invoices one twice", () => {
    expect(feeMoveProblem(owed, { to: "paid", paidOn: "2027-01-20" }, today)).toBe("Only an invoiced fee can be marked paid.");
    expect(feeMoveProblem(invoiced, { to: "invoiced", invoicedOn: "2027-01-20", reference: "INV-2" }, today)).toBe(
      "Only an owed fee can be invoiced.",
    );
  });

  it("Writes off an owed or invoiced fee with a reason, never a paid one", () => {
    expect(feeMoveProblem(owed, { to: "written_off", reason: "Vendor ceased trading" }, today)).toBeNull();
    expect(feeMoveProblem(invoiced, { to: "written_off", reason: "Vendor ceased trading" }, today)).toBeNull();
    expect(feeMoveProblem(owed, { to: "written_off", reason: "  " }, today)).toBe("Say why the fee is being Written off.");
    expect(
      feeMoveProblem({ ...invoiced, status: "paid" }, { to: "written_off", reason: "Changed our mind" }, today),
    ).toBe("Only an owed or invoiced fee can be Written off.");
  });
});

describe("the ledger's totals and export", () => {
  const entry = (overrides: Partial<FeeEntry>): FeeEntry => ({
    id: "00000000-0000-4000-8000-000000000001",
    demo: false,
    associationId: "00000000-0000-4000-8000-0000000000a1",
    associationName: "Heron Reach",
    bidRequestTitle: "Landscape maintenance",
    businessName: "Palmetto Edge Landscaping",
    marketplaceId: "MP-1001",
    openedAt: new Date("2027-01-10T15:00:00Z"),
    termsLabel: "2027 terms",
    rateBasisPoints: 500,
    firstYearValueCents: 54_200_00,
    valuesRecorded: 1,
    status: "owed",
    invoicedOn: null,
    invoiceReference: null,
    paidOn: null,
    writeOffReason: null,
    ...overrides,
  });

  const entries = [
    entry({}),
    entry({ id: "00000000-0000-4000-8000-000000000002", firstYearValueCents: 10_000_00, status: "invoiced", invoicedOn: "2027-01-12", invoiceReference: "INV-7" }),
    entry({ id: "00000000-0000-4000-8000-000000000003", firstYearValueCents: 20_000_00, status: "paid", invoicedOn: "2027-01-12", invoiceReference: "INV-8", paidOn: "2027-01-20" }),
    entry({ id: "00000000-0000-4000-8000-000000000004", firstYearValueCents: 30_000_00, status: "written_off", writeOffReason: "Disputed" }),
    // A demo entry: never counted, never exported (D-152).
    entry({ id: "00000000-0000-4000-8000-000000000005", demo: true, associationName: "Heron Reach (demo)", firstYearValueCents: 99_999_00 }),
  ];

  it("totals each status in cents, leaving demo entries out", () => {
    expect(ledgerTotals(entries)).toEqual({
      owed: { entries: 1, amountCents: 2_710_00 },
      invoiced: { entries: 1, amountCents: 500_00 },
      paid: { entries: 1, amountCents: 1_000_00 },
      written_off: { entries: 1, amountCents: 1_500_00 },
    });
  });

  it("exports real entries oldest first, with the rate, value and amount, and no demo entry", () => {
    const csv = ledgerCsv(
      [entry({ id: "00000000-0000-4000-8000-000000000009", openedAt: new Date("2027-01-12T15:00:00Z"), status: "invoiced", invoicedOn: "2027-01-12", invoiceReference: "INV-7" }), ...entries.filter((e) => e.demo), entry({ firstYearValueCents: 1_234_56, rateBasisPoints: 750 })],
      "America/New_York",
    );
    expect(csv.split("\r\n")).toEqual([
      "Owed since,Association,Bid Request,Vendor,Marketplace ID,Referral Terms,Rate,First-year value,Amount,Status,Invoiced on,Invoice reference,Paid on,Write-off reason",
      "2027-01-10,Heron Reach,Landscape maintenance,Palmetto Edge Landscaping,MP-1001,2027 terms,7.5%,1234.56,92.59,Owed,,,,",
      "2027-01-12,Heron Reach,Landscape maintenance,Palmetto Edge Landscaping,MP-1001,2027 terms,5%,54200.00,2710.00,Invoiced,2027-01-12,INV-7,,",
      "",
    ]);
  });

  it("quotes cells with commas and keeps a spreadsheet from reading a cell as a formula", () => {
    const csv = ledgerCsv([entry({ businessName: "=HYPERLINK(\"x\")", bidRequestTitle: "Pool, spa and fountains" })], "America/New_York");
    expect(csv.split("\r\n")[1]).toBe(
      `2027-01-10,Heron Reach,"Pool, spa and fountains","'=HYPERLINK(""x"")",MP-1001,2027 terms,5%,54200.00,2710.00,Owed,,,,`,
    );
  });

  it("guards a cell starting with each character a spreadsheet would read as a formula", () => {
    for (const [name, written] of [
      ["=cmd", "'=cmd"],
      ["+1 555 0100", "'+1 555 0100"],
      ["-5 Elm St", "'-5 Elm St"],
      ["@SUM(A1)", "'@SUM(A1)"],
      ["\tTabbed", "'\tTabbed"],
      ["\rReturn", `"'\rReturn"`],
      ["-Pools, Inc.", `"'-Pools, Inc."`],
    ] as const) {
      const csv = ledgerCsv([entry({ businessName: name })], "America/New_York");
      expect(csv, name).toContain(`,Landscape maintenance,${written},MP-1001,`);
    }
  });
});
