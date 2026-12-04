import type { Metadata } from "next";
import Link from "next/link";

import { BID_REQUEST_STATE_NAMES, describeCompetitiveBidsFigure } from "@/lib/bid-requests";
import { formatCalendarDate } from "@/lib/format";
import { competitiveBidsFigureNow, listBidRequests } from "@/server/bid-requests/queries";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../session";
import { OpenBidRequestForm } from "./forms";

type Props = { params: Promise<{ associationId: string }> };

export const metadata: Metadata = { title: "Bid Requests" };

/** Every Bid Request, with a form to open one (D-042, D-051). */
export default async function BidRequestsPage({ params }: Props) {
  const { associationId } = await params;
  await requireManagerOf(associationId);
  const { database, clock } = peopleServices();
  const [bidRequests, figure] = await Promise.all([
    listBidRequests(database, associationId),
    competitiveBidsFigureNow(database, associationId, clock.now()),
  ]);

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-3xl font-semibold">Bid Requests</h1>
      <p className="mt-4 max-w-prose">
        A Bid Request gathers Bids for common-area work. Open one with its scope and Scope Lines, then add the Vendors
        you are asking to bid as Candidates.
      </p>

      <section aria-labelledby="list-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="list-heading" className="mb-4 text-2xl font-semibold">
          All Bid Requests
        </h2>
        {bidRequests.length === 0 ? (
          <p>No Bid Requests yet.</p>
        ) : (
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">Bid Requests, newest first</caption>
            <thead>
              <tr className="border-b-2 border-foreground/60">
                <th scope="col" className="py-2 pr-4">Bid Request</th>
                <th scope="col" className="py-2 pr-4">Bids due</th>
                <th scope="col" className="py-2 pr-4">Candidates</th>
                <th scope="col" className="py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {bidRequests.map((request) => (
                <tr key={request.id} className="border-b border-border align-top">
                  <th scope="row" className="py-3 pr-4 font-normal">
                    <Link href={`/associations/${associationId}/bid-requests/${request.id}`} prefetch={false}>
                      {request.title}
                    </Link>
                  </th>
                  <td className="py-3 pr-4">{formatCalendarDate(request.bidDueOn)}</td>
                  <td className="py-3 pr-4">{request.candidateCount}</td>
                  <td className="py-3">
                    <span className="font-semibold">{BID_REQUEST_STATE_NAMES[request.state]}</span>
                    {request.bidListAwaitsPublish && (
                      <span className="mt-1 block w-fit rounded-md bg-notice px-2 py-1 text-notice-foreground">
                        Bid List ready, not yet published
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section aria-labelledby="open-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="open-heading" className="mb-4 text-2xl font-semibold">
          Open a Bid Request
        </h2>
        <OpenBidRequestForm associationId={associationId} figure={describeCompetitiveBidsFigure(figure)} />
      </section>
    </main>
  );
}
