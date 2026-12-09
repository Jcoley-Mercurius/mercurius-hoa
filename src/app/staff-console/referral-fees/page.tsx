import type { Metadata } from "next";
import Link from "next/link";

import { formatCalendarDate } from "@/lib/format";
import { formatDollars } from "@/lib/money";
import { feeAmountCents, FEE_STATUS_LABELS, ledgerTotals, type FeeStatus } from "@/server/referrals/fee";
import { formatRate } from "@/server/referrals/terms";
import { listReferralFees } from "@/server/staff-console/referral-fees";
import { staffServices } from "@/server/staff-console/runtime";
import { localDate } from "@/server/clock/calendar";
import { STAFF_TIME_ZONE } from "../describe";
import { PageFrame } from "../page-frame";
import { requireStaff } from "../session";

export const metadata: Metadata = { title: "Referral Fees" };

const STATUSES: FeeStatus[] = ["owed", "invoiced", "paid", "written_off"];

/**
 * The Referral Fee ledger (D-033, D-113): one entry for each referred Selection
 * that became Contracted, newest first, with the totals by status and the CSV
 * export for Mercurius finance. Demo entries are never listed here (D-152).
 */
export default async function ReferralFees() {
  const staff = await requireStaff();
  const entries = await listReferralFees(staffServices());
  const totals = ledgerTotals(entries);

  return (
    <PageFrame title="Referral Fees" staff={staff}>
      <p className="mb-6 max-w-prose">
        A Referral Fee is owed when a Vendor that Mercurius referred is selected and its Contract is signed: the rate in the
        Referral Terms it had accepted at the Referral, times the Contract&apos;s first-year value. While a fee is owed it
        follows any correction the Manager makes to that value. Managers and Boards see only that a fee exists.
      </p>

      <h2 className="mb-2 text-2xl font-semibold">Totals</h2>
      <table className="mb-4 border-collapse text-left">
        <caption className="sr-only">Totals by status</caption>
        <thead>
          <tr className="border-b-2 border-foreground/60">
            <th scope="col" className="py-2 pr-8">Status</th>
            <th scope="col" className="py-2 pr-8 text-right">Entries</th>
            <th scope="col" className="py-2 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {STATUSES.map((status) => (
            <tr key={status} className="border-b border-border">
              <th scope="row" className="py-2 pr-8 font-normal">{FEE_STATUS_LABELS[status]}</th>
              <td className="py-2 pr-8 text-right">{totals[status].entries}</td>
              <td className="py-2 text-right">{formatDollars(totals[status].amountCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mb-10">
        <a href="/referral-fees/export" download>
          Export the ledger (CSV)
        </a>
      </p>

      <h2 className="mb-2 text-2xl font-semibold">Entries</h2>
      {entries.length === 0 ? (
        <p>No Referral Fees yet.</p>
      ) : (
        <table className="w-full border-collapse text-left">
          <caption className="sr-only">Referral Fee entries, newest first</caption>
          <thead>
            <tr className="border-b-2 border-foreground/60">
              <th scope="col" className="py-2 pr-4">Vendor</th>
              <th scope="col" className="py-2 pr-4">Association and Bid Request</th>
              <th scope="col" className="py-2 pr-4">Owed since</th>
              <th scope="col" className="py-2 pr-4 text-right">Amount</th>
              <th scope="col" className="py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id} className="border-b border-border align-top">
                <th scope="row" className="py-3 pr-4 font-normal">
                  <Link href={`/referral-fees/${entry.id}`} prefetch={false}>
                    {entry.businessName}
                  </Link>
                  <span className="block text-muted-foreground">{entry.marketplaceId}</span>
                </th>
                <td className="py-3 pr-4">
                  {entry.associationName}
                  <span className="block">{entry.bidRequestTitle}</span>
                </td>
                <td className="py-3 pr-4">{formatCalendarDate(localDate(entry.openedAt, STAFF_TIME_ZONE))}</td>
                <td className="py-3 pr-4 text-right">
                  {formatDollars(feeAmountCents(entry))}
                  <span className="block text-muted-foreground">
                    {formatRate(entry.rateBasisPoints)} of {formatDollars(entry.firstYearValueCents)}
                  </span>
                </td>
                <td className="py-3">{FEE_STATUS_LABELS[entry.status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </PageFrame>
  );
}
