import type { Metadata } from "next";
import Link from "next/link";

import { BID_REQUEST_STATE_NAMES } from "@/lib/bid-requests";
import { formatCalendarDate, formatInstant } from "@/lib/format";
import { listReferralQueue } from "@/server/staff-console/referral-requests";
import { staffServices } from "@/server/staff-console/runtime";
import { QUEUE_STATUS_NAMES, STAFF_TIME_ZONE } from "../describe";
import { PageFrame } from "../page-frame";
import { requireStaff } from "../session";

export const metadata: Metadata = { title: "Referral Requests" };

/**
 * The queue (D-109): every Referral Request, waiting ones first, named by its
 * Association and title. Opening one shows its scope and is logged (D-114).
 */
export default async function ReferralQueue() {
  const staff = await requireStaff();
  const queue = await listReferralQueue(staffServices());

  return (
    <PageFrame title="Referral Requests" staff={staff}>
      <p className="mb-8 max-w-prose">
        Each is a Manager asking Mercurius to refer Marketplace Vendors to one Bid Request. Opening one shows its scope and
        is recorded as Mercurius activity, which the Association&apos;s Managers read.
      </p>
      {queue.length === 0 ? (
        <p>No Referral Requests yet.</p>
      ) : (
        <table className="w-full border-collapse text-left">
          <caption className="sr-only">Referral Requests, waiting ones first, newest first</caption>
          <thead>
            <tr className="border-b-2 border-foreground/60">
              <th scope="col" className="py-2 pr-4">Bid Request</th>
              <th scope="col" className="py-2 pr-4">Association</th>
              <th scope="col" className="py-2 pr-4">Asked</th>
              <th scope="col" className="py-2 pr-4">Bids due</th>
              <th scope="col" className="py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {queue.map((request) => (
              <tr key={request.id} className="border-b border-border align-top">
                <th scope="row" className="py-3 pr-4 font-normal">
                  <Link href={`/referral-requests/${request.id}`} prefetch={false}>
                    {request.title}
                  </Link>
                </th>
                <td className="py-3 pr-4">
                  {request.associationName}
                  {request.demo && <span className="mt-1 block text-muted-foreground">Demo</span>}
                </td>
                <td className="py-3 pr-4">{formatInstant(request.requestedAt, STAFF_TIME_ZONE)}</td>
                <td className="py-3 pr-4">{request.bidDueOn ? formatCalendarDate(request.bidDueOn) : "—"}</td>
                <td className="py-3">
                  {QUEUE_STATUS_NAMES[request.status]}
                  <span className="mt-1 block text-muted-foreground">Bid Request {BID_REQUEST_STATE_NAMES[request.state]}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </PageFrame>
  );
}
