import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { BID_REQUEST_STATE_NAMES } from "@/lib/bid-requests";
import { formatCalendarDate, formatInstant } from "@/lib/format";
import { openReferralRequest } from "@/server/staff-console/referral-requests";
import { staffServices } from "@/server/staff-console/runtime";
import { QUEUE_STATUS_NAMES, STAFF_TIME_ZONE } from "../../describe";
import { PageFrame } from "../../page-frame";
import { AnswerNoFitForm } from "../../referral-forms";
import { requireStaff } from "../../session";

type Props = {
  params: Promise<{ referralRequestId: string }>;
  searchParams: Promise<{ done?: string }>;
};

export const metadata: Metadata = { title: "Referral Request" };

/**
 * One Referral Request with only the D-103 fields: the title, scope, Scope Lines
 * and the scope documents the Manager shared; the county and ZIP; the bid due and
 * desired start dates; where bidding stands and the Association's name. Each
 * view is logged as Mercurius activity (D-114). Staff answer it here with No
 * Marketplace Vendor fits (D-109).
 */
export default async function ReferralRequestPage({ params, searchParams }: Props) {
  const staff = await requireStaff();
  const { referralRequestId } = await params;
  const { done } = await searchParams;
  const request = await openReferralRequest(staffServices(), staff, referralRequestId);
  if (!request) notFound();

  const date = (value: string | null) => (value ? formatCalendarDate(value) : "Not given");
  const answerable = request.status === "waiting" && request.state === "open";

  return (
    <PageFrame title={request.title} staff={staff}>
      <p className="mb-2">
        <Link href="/referral-requests" prefetch={false}>
          All Referral Requests
        </Link>
      </p>
      {done === "no-fit" && (
        <p role="status" className="mb-6 font-semibold">
          Answered: No Marketplace Vendor fits. The Manager sees it on the Bid Request.
        </p>
      )}
      <p className="mb-8 max-w-prose text-muted-foreground">Your view of this Referral Request is recorded as Mercurius activity.</p>

      <dl className="grid max-w-3xl grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[14rem_1fr]">
        <dt className="font-semibold">Association</dt>
        <dd>
          {request.associationName}
          {request.demo && " (demo)"}
        </dd>
        <dt className="font-semibold">Asked</dt>
        <dd>{formatInstant(request.requestedAt, STAFF_TIME_ZONE)}</dd>
        <dt className="font-semibold">Status</dt>
        <dd>{QUEUE_STATUS_NAMES[request.status]}</dd>
        <dt className="font-semibold">Bid Request</dt>
        <dd>{BID_REQUEST_STATE_NAMES[request.state]}</dd>
        {request.withdrawal && (
          <>
            <dt className="font-semibold">Withdrawn</dt>
            <dd>
              {formatInstant(request.withdrawal.withdrawnAt, STAFF_TIME_ZONE)}: {request.withdrawal.reason}
              <span className="mt-1 block text-muted-foreground">
                No new Referrals can be made. The scope below is as it was when it was withdrawn.
              </span>
            </dd>
          </>
        )}
        {request.noFit && (
          <>
            <dt className="font-semibold">Answered</dt>
            <dd>
              No Marketplace Vendor fits, {formatInstant(request.noFit.answeredAt, STAFF_TIME_ZONE)}
              {request.noFit.reason ? `: ${request.noFit.reason}` : ""}
            </dd>
          </>
        )}
      </dl>

      {request.closedOut ? (
        <p className="mt-10 max-w-prose">
          This Bid Request is {BID_REQUEST_STATE_NAMES[request.state]}, so its scope is no longer shown.
        </p>
      ) : (
        <>
          <section aria-labelledby="scope-heading" className="mt-10 border-t border-border pt-8">
            <h2 id="scope-heading" className="mb-4 text-2xl font-semibold">
              Scope
            </h2>
            <dl className="grid max-w-3xl grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[14rem_1fr]">
              <dt className="font-semibold">Scope</dt>
              <dd className="max-w-prose whitespace-pre-line">{request.scope}</dd>
              <dt className="font-semibold">Location</dt>
              <dd>
                {request.county} County, ZIP {request.communityZip}
              </dd>
              <dt className="font-semibold">Bids due</dt>
              <dd>{date(request.bidDueOn)}</dd>
              <dt className="font-semibold">Desired start</dt>
              <dd>{date(request.desiredStartOn)}</dd>
            </dl>
            <h3 className="mt-8 mb-3 text-xl font-semibold">Scope Lines</h3>
            <ol aria-label="Scope Lines" className="list-decimal space-y-1 pl-6">
              {request.scopeLines.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ol>
            <h3 className="mt-8 mb-3 text-xl font-semibold">Shared scope documents</h3>
            {request.documents.length === 0 ? (
              <p>The Manager shared no scope documents.</p>
            ) : (
              <ul aria-label="Shared scope documents" className="list-disc space-y-1 pl-6">
                {request.documents.map((document) => (
                  <li key={document.id}>
                    <a href={`/referral-requests/${request.id}/documents/${document.id}`}>{document.title}</a>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {answerable && (
            <section aria-labelledby="answer-heading" className="mt-12 border-t border-border pt-8">
              <h2 id="answer-heading" className="mb-4 text-2xl font-semibold">
                Answer
              </h2>
              <p className="mb-6 max-w-prose">
                If no Marketplace Vendor fits this work, say so plainly. Referrals come from the Vendor records in a later
                release.
              </p>
              <AnswerNoFitForm referralRequestId={request.id} />
            </section>
          )}
        </>
      )}
    </PageFrame>
  );
}
