import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { formatCalendarDate, formatInstant } from "@/lib/format";
import { formatDollars } from "@/lib/money";
import { feeAmountCents, FEE_STATUS_LABELS, movesFrom, referralFeeCents } from "@/server/referrals/fee";
import { formatRate } from "@/server/referrals/terms";
import { getReferralFee, type FeeMoveRecord } from "@/server/staff-console/referral-fees";
import { staffServices } from "@/server/staff-console/runtime";
import { mercuriusToday } from "@/server/staff-console/vendors";
import { STAFF_TIME_ZONE } from "../../describe";
import { PageFrame } from "../../page-frame";
import { InvoiceFeeForm, MarkFeePaidForm, WriteOffFeeForm } from "../../referral-fee-forms";
import { requireStaff } from "../../session";

export const metadata: Metadata = { title: "Referral Fee" };

type Props = {
  params: Promise<{ feeId: string }>;
  searchParams: Promise<{ done?: string }>;
};

const DONE: Record<string, string> = {
  invoiced: "Invoice recorded.",
  paid: "Payment recorded.",
  written_off: "Written off.",
};

function describeMove(move: FeeMoveRecord): string {
  switch (move.status) {
    case "invoiced":
      return `Invoiced on ${formatCalendarDate(move.invoicedOn!)}, reference ${move.invoiceReference}`;
    case "paid":
      return `Paid on ${formatCalendarDate(move.paidOn!)}`;
    case "written_off":
      return `Written off: ${move.reason}`;
  }
}

/**
 * One Referral Fee entry (D-113): what it was worked out from, each value it
 * followed while owed, each move staff made, and the moves still open to it.
 * A demo entry is shown but never moved (D-152).
 */
export default async function ReferralFee({ params, searchParams }: Props) {
  const staff = await requireStaff();
  const { feeId } = await params;
  const { done } = await searchParams;
  const services = staffServices();
  const entry = await getReferralFee(services, feeId);
  if (!entry) notFound();
  const today = mercuriusToday(services);
  const moves = entry.demo ? [] : movesFrom(entry.status);

  return (
    <PageFrame title={`Referral Fee: ${entry.businessName}`} staff={staff}>
      <p className="mb-6">
        <Link href={entry.demo ? `/associations/${entry.associationId}` : "/referral-fees"} prefetch={false}>
          {entry.demo ? entry.associationName : "All Referral Fees"}
        </Link>
      </p>
      {done && Object.hasOwn(DONE, done) && (
        <p role="status" className="mb-6 font-semibold">
          {DONE[done]}
        </p>
      )}
      {entry.demo && (
        <p className="mb-6 w-fit rounded-md bg-notice px-2 py-1 text-notice-foreground">
          A demo entry, from a demo Association. It is left out of the ledger&apos;s totals and export, and isn&apos;t moved.
        </p>
      )}

      <dl className="grid max-w-3xl grid-cols-[max-content_1fr] gap-x-6 gap-y-2">
        <dt className="font-semibold">Status</dt>
        <dd>{FEE_STATUS_LABELS[entry.status]}</dd>
        <dt className="font-semibold">Amount</dt>
        <dd>
          {formatDollars(feeAmountCents(entry))}: {formatRate(entry.rateBasisPoints)} of the first-year value,{" "}
          {formatDollars(entry.firstYearValueCents)}
        </dd>
        <dt className="font-semibold">Referral Terms</dt>
        <dd>{entry.termsLabel}, accepted before the Referral</dd>
        <dt className="font-semibold">Vendor</dt>
        <dd>
          {entry.businessName} ({entry.marketplaceId})
        </dd>
        <dt className="font-semibold">Association</dt>
        <dd>{entry.associationName}</dd>
        <dt className="font-semibold">Bid Request</dt>
        <dd>{entry.bidRequestTitle}</dd>
        <dt className="font-semibold">Owed since</dt>
        <dd>{formatCalendarDate(entry.owedOn)}, when the Contract was signed</dd>
      </dl>

      <section aria-labelledby="history-heading" className="mt-10">
        <h2 id="history-heading" className="mb-2 text-2xl font-semibold">
          History
        </h2>
        <ol className="max-w-3xl list-disc pl-6">
          {entry.values.map((value, index) => (
            <li key={`value-${value.contractVersion}`} className="mb-2">
              {formatInstant(value.recordedAt, STAFF_TIME_ZONE)}:{" "}
              {index === 0 ? "Owed, from the Contract as signed" : `Recalculated from version ${value.contractVersion} of the Contract`}{" "}
              ({value.recordedByName}, Manager): first-year value {formatDollars(value.firstYearValueCents)}, fee{" "}
              {formatDollars(referralFeeCents(value.firstYearValueCents, entry.rateBasisPoints))}.
            </li>
          ))}
          {entry.moves.map((move) => (
            <li key={`move-${move.status}`} className="mb-2">
              {formatInstant(move.recordedAt, STAFF_TIME_ZONE)}: {describeMove(move)} ({move.staffName}).
            </li>
          ))}
        </ol>
      </section>

      {moves.length > 0 && (
        <section aria-labelledby="move-heading" className="mt-10 border-t border-border pt-8">
          <h2 id="move-heading" className="mb-4 text-2xl font-semibold">
            Move this fee
          </h2>
          {moves.includes("invoiced") && (
            <section aria-labelledby="invoice-heading" className="mb-8">
              <h3 id="invoice-heading" className="mb-2 text-xl font-semibold">
                Invoiced
              </h3>
              <InvoiceFeeForm feeId={entry.id} today={today} />
            </section>
          )}
          {moves.includes("paid") && (
            <section aria-labelledby="paid-heading" className="mb-8">
              <h3 id="paid-heading" className="mb-2 text-xl font-semibold">
                Paid
              </h3>
              <MarkFeePaidForm feeId={entry.id} today={today} />
            </section>
          )}
          {moves.includes("written_off") && (
            <section aria-labelledby="write-off-heading" className="mb-8">
              <h3 id="write-off-heading" className="mb-2 text-xl font-semibold">
                Written off
              </h3>
              <WriteOffFeeForm feeId={entry.id} />
            </section>
          )}
        </section>
      )}
    </PageFrame>
  );
}
