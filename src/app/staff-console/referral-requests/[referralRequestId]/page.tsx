import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { BID_REQUEST_STATE_NAMES, describeAmount } from "@/lib/bid-requests";
import { formatCalendarDate, formatInstant } from "@/lib/format";
import { openReferralRequest, type ReferralMade } from "@/server/staff-console/referral-requests";
import { referralChecksOn, type ReferralCheck } from "@/server/staff-console/referrals";
import { staffServices } from "@/server/staff-console/runtime";
import { referableVendors } from "@/server/staff-console/vendors";
import {
  QUEUE_STATUS_NAMES,
  REFERRAL_STATUS_NAMES,
  referralOutcomeText,
  STAFF_TIME_ZONE,
  termsStandingText,
} from "../../describe";
import { PageFrame } from "../../page-frame";
import { AnswerNoFitForm, MakeReferralForm } from "../../referral-forms";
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
 * view is logged as Mercurius activity (D-114). Staff answer it here with
 * Referrals (D-105 to D-107) or No Marketplace Vendor fits (D-109), and see their
 * own Referrals: each one's status, Bids and outcome, never who was selected
 * instead (D-103, ADR-0001).
 */
export default async function ReferralRequestPage({ params, searchParams }: Props) {
  const staff = await requireStaff();
  const { referralRequestId } = await params;
  const { done } = await searchParams;
  const request = await openReferralRequest(staffServices(), staff, referralRequestId);
  if (!request) notFound();

  const date = (value: string | null) => (value ? formatCalendarDate(value) : "Not given");
  const referable = !request.withdrawal && request.state === "open";
  const answerable = referable && request.status === "waiting";
  const services = staffServices();
  const checks = await referralChecksOn(services, request.id);
  const vendors = referable ? await referableVendors(services, { demo: request.demo }) : [];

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
      {(done === "referred" || done === "referred-with-warning") && (
        <p role="status" className="mb-6 font-semibold">
          Referred. The Vendor is a Candidate on the Bid Request, and its introduction is e-mailed with the Manager
          copied.
          {done === "referred-with-warning" && " Note the warning recorded with it below."}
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

          {referable && (
            <section aria-labelledby="refer-heading" className="mt-12 border-t border-border pt-8">
              <h2 id="refer-heading" className="mb-4 text-2xl font-semibold">
                Refer a Vendor
              </h2>
              {vendors.length === 0 ? (
                <p className="max-w-prose">
                  {request.demo
                    ? "There are no demo Vendors to refer."
                    : "There are no Vendor records yet. Add the Vendor from its Marketplace listing first."}
                </p>
              ) : (
                <MakeReferralForm
                  referralRequestId={request.id}
                  desiredStart={request.desiredStartOn ? formatCalendarDate(request.desiredStartOn) : null}
                  vendors={vendors.map((vendor) => ({
                    id: vendor.id,
                    label: `${vendor.businessName} (${vendor.marketplaceId}): ${termsStandingText(vendor.standing)}`,
                  }))}
                />
              )}
            </section>
          )}

          {answerable && (
            <section aria-labelledby="answer-heading" className="mt-12 border-t border-border pt-8">
              <h2 id="answer-heading" className="mb-4 text-2xl font-semibold">
                No Marketplace Vendor fits
              </h2>
              <p className="mb-6 max-w-prose">If no Marketplace Vendor fits this work, say so plainly.</p>
              <AnswerNoFitForm referralRequestId={request.id} />
            </section>
          )}
        </>
      )}

      <ReferralsMade referralRequestId={request.id} referrals={request.referralsMade} checks={checks} />
    </PageFrame>
  );
}

/**
 * Staff's own Referrals on this request (D-103): each one's status, its own Bids
 * and the outcome for it alone, with the check recorded when it was made, and a
 * link to its Bid in full, where staff record it (D-108).
 */
function ReferralsMade({
  referralRequestId,
  referrals,
  checks,
}: {
  referralRequestId: string;
  referrals: readonly ReferralMade[];
  checks: ReadonlyMap<string, ReferralCheck>;
}) {
  return (
    <section aria-labelledby="referrals-heading" className="mt-12 border-t border-border pt-8">
      <h2 id="referrals-heading" className="mb-4 text-2xl font-semibold">
        Your Referrals
      </h2>
      {referrals.length === 0 ? (
        <p>No Vendors have been referred to this Bid Request.</p>
      ) : (
        <ul aria-label="Your Referrals" className="space-y-4">
          {referrals.map((referral) => {
            const check = checks.get(referral.candidateId);
            return (
              <li key={referral.candidateId} className="rounded-md border-2 border-border p-4">
                <p className="text-lg font-semibold">
                  {referral.businessName} ({referral.marketplaceId})
                </p>
                <p>
                  Referred by {referral.staffName} on {formatInstant(referral.madeAt, STAFF_TIME_ZONE)}. The Manager
                  sees it as approved and active on Mercurius Marketplace as of {formatCalendarDate(referral.approvedOn)}.
                </p>
                <p className="mt-2">
                  Status: <strong>{REFERRAL_STATUS_NAMES[referral.status]}</strong> · Outcome:{" "}
                  <strong>{referralOutcomeText(referral)}</strong>
                </p>
                {referral.bids.length > 0 && (
                  <ol aria-label={`Bids from ${referral.businessName}`} className="mt-2 list-disc pl-6">
                    {referral.bids.map((bid) => (
                      <li key={bid.version}>
                        Version {bid.version}: {describeAmount(bid.amountCents, bid.priceBasis)}, received{" "}
                        {formatCalendarDate(bid.receivedOn)}, entered by {bid.enteredBy.name}
                        {bid.possibleDuplicateOf !== null && ` (possible duplicate of version ${bid.possibleDuplicateOf})`}
                      </li>
                    ))}
                  </ol>
                )}
                <p className="mt-2">
                  <Link href={`/referral-requests/${referralRequestId}/referrals/${referral.candidateId}`} prefetch={false}>
                    {referral.bids.length > 0 ? `${referral.businessName}'s Bid, in full` : `Record ${referral.businessName}'s Bid`}
                  </Link>
                </p>
                {check && (
                  <div className="mt-2">
                    <p className="text-muted-foreground">
                      Checked against {check.termsLabel}: licence expires {formatCalendarDate(check.licenceExpiresOn)},
                      insurance expires {formatCalendarDate(check.insuranceExpiresOn)}.
                    </p>
                    {check.warnings.map((warning) => (
                      <p key={warning} className="font-semibold">
                        Warning: {warning}
                      </p>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
