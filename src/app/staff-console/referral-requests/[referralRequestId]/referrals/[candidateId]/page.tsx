import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { BidVersionCard } from "@/components/bid-version-card";
import { formatCalendarDate } from "@/lib/format";
import { openReferralRequest } from "@/server/staff-console/referral-requests";
import { staffServices } from "@/server/staff-console/runtime";
import { REFERRAL_STATUS_NAMES, referralOutcomeText } from "../../../../describe";
import { PageFrame } from "../../../../page-frame";
import { RecordReferralBidForm } from "../../../../referral-bid-forms";
import { requireStaff } from "../../../../session";

type Props = { params: Promise<{ referralRequestId: string; candidateId: string }> };

export const metadata: Metadata = { title: "Bid from a Referral" };

/**
 * One of staff's own Referrals and its Bid (D-103, D-108): every version, newest
 * first, with who entered it, the late and possible-duplicate flags and a link to
 * its original file, whose opening is logged (D-244), and the
 * one D-052 form to record the Bid or its next version while the Bid Request is
 * Open and the Referral Request not withdrawn. Opening it opens the Referral
 * Request, so the view is logged as Mercurius activity (D-114).
 */
export default async function ReferralBidPage({ params }: Props) {
  const staff = await requireStaff();
  const { referralRequestId, candidateId } = await params;
  const request = await openReferralRequest(staffServices(), staff, referralRequestId);
  const referral = request?.referralsMade.find((made) => made.candidateId === candidateId);
  if (!request || !referral) notFound();

  const versions = [...referral.bids].reverse();
  const latest = versions[0] ?? null;
  const recordable = request.state === "open" && !request.withdrawal && request.bidDueOn !== null;

  return (
    <PageFrame title={`Bid from ${referral.businessName}`} staff={staff}>
      <p className="mb-2">
        <Link href={`/referral-requests/${request.id}`} prefetch={false}>
          {request.title}
        </Link>
      </p>
      <p className="mb-2 text-lg">
        Referred by {referral.staffName} · Status: <strong>{REFERRAL_STATUS_NAMES[referral.status]}</strong> · Outcome:{" "}
        <strong>{referralOutcomeText(referral)}</strong>
      </p>
      <p className="mb-8 max-w-prose text-muted-foreground">
        Your view of this Referral, and each Bid file you open, is recorded as Mercurius activity.
      </p>

      <section aria-labelledby="versions-heading" className="border-t border-border pt-8">
        <h2 id="versions-heading" className="mb-4 text-2xl font-semibold">
          {versions.length > 1 ? `Versions (${versions.length})` : "As recorded"}
        </h2>
        {versions.length === 0 ? (
          <p>No Bid recorded yet.</p>
        ) : (
          <ol aria-label="Versions" className="space-y-6">
            {versions.map((version) => (
              <BidVersionCard
                key={version.id}
                version={version}
                latest={version === latest}
                scopeLines={request.bidScopeLines}
                timeZone={request.timeZone}
                fileHref={`/referral-bids/${version.id}/file`}
              />
            ))}
          </ol>
        )}
      </section>

      <section aria-labelledby="record-bid-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="record-bid-heading" className="mb-2 text-2xl font-semibold">
          {latest ? `Record version ${latest.version + 1}` : "Record the Bid"}
        </h2>
        {recordable ? (
          <>
            <p className="mb-6 max-w-prose">
              {latest
                ? "A revised price, or a correction, is a new version with its reason. The form starts from the latest version's answers; every version is kept, and the Manager sees who entered each."
                : `Record ${referral.businessName}'s Bid as it arrived, with the original file. The Manager sees it on the Bid Request, entered by you.`}{" "}
              Bids are due {formatCalendarDate(request.bidDueOn!)}. If the Manager has recorded the same Bid on the same
              day, both are kept and flagged as a possible duplicate.
            </p>
            <RecordReferralBidForm
              associationId={request.associationId}
              referralRequestId={request.id}
              candidate={{ id: referral.candidateId, businessName: referral.businessName }}
              scopeLines={request.bidScopeLines}
              bidDueOn={request.bidDueOn!}
              latest={latest}
            />
          </>
        ) : (
          <p className="max-w-prose">
            {request.withdrawal
              ? "The Manager withdrew this Referral Request, so the Manager records its Bids now."
              : "The Bid Request is no longer Open, so Mercurius Staff record nothing more. The Manager records any correction."}
          </p>
        )}
      </section>
    </PageFrame>
  );
}
