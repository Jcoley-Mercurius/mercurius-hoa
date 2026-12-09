import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { BidVersionCard } from "@/components/bid-version-card";
import { CANDIDATE_OUTCOME_NAMES, CANDIDATE_SOURCE_NAMES } from "@/lib/bid-requests";
import { formatInstant } from "@/lib/format";
import { getCandidateBids } from "@/server/bid-requests/queries";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../../../../session";
import { RecordBidForm } from "../../../bid-forms";
import { ComparisonNoteForm } from "../../../note-forms";
import { ReferralFacts } from "../../../referral-facts";

type Props = { params: Promise<{ associationId: string; bidRequestId: string; candidateId: string }> };

export const metadata: Metadata = { title: "Bid" };

/**
 * One Candidate's Bid (D-043, D-052, D-108): every version, newest first, each
 * with its original file, late and possible-duplicate flags and who entered it;
 * the Manager's note on the Bid (D-053); and the one form to record the Bid or
 * its next version.
 */
export default async function CandidateBidPage({ params }: Props) {
  const { associationId, bidRequestId, candidateId } = await params;
  await requireManagerOf(associationId);
  const { database } = peopleServices();
  const found = await getCandidateBids(database, associationId, bidRequestId, candidateId);
  if (!found) notFound();
  const { bidRequest, candidate, versions, note } = found;
  const latest = versions[0] ?? null;
  const open = bidRequest.state === "open";
  // After close, only a Bid already recorded can be corrected (D-044).
  const recordable = open || latest !== null;

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p>
        <Link href={`/associations/${associationId}/bid-requests/${bidRequestId}`} prefetch={false}>
          {bidRequest.title}
        </Link>
      </p>
      <h1 className="mt-4 text-3xl font-semibold">Bid from {candidate.businessName}</h1>
      <p className="mt-2 text-lg">
        {CANDIDATE_SOURCE_NAMES[candidate.source]} · Outcome: <strong>{CANDIDATE_OUTCOME_NAMES[candidate.outcome]}</strong>
      </p>
      {candidate.referral && <ReferralFacts referral={candidate.referral} />}
      {candidate.notConsidered && (
        <p className="mt-4 max-w-prose rounded-md bg-notice p-3 text-notice-foreground">
          <strong>Not considered:</strong> {candidate.notConsidered.reason}
        </p>
      )}

      <section aria-labelledby="versions-heading" className="mt-12 border-t border-border pt-8">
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
                scopeLines={bidRequest.scopeLines}
                timeZone={bidRequest.timeZone}
                fileHref={`/associations/${associationId}/files/${version.fileId}`}
              />
            ))}
          </ol>
        )}
      </section>

      {latest && (
        <section aria-labelledby="note-heading" className="mt-12 border-t border-border pt-8">
          <h2 id="note-heading" className="mb-4 text-2xl font-semibold">
            Your note on this Bid
          </h2>
          <p className="mb-4 max-w-prose">
            {note
              ? `Note by ${note.writtenBy}, ${formatInstant(note.writtenAt, bidRequest.timeZone)}.`
              : "No note yet."}{" "}
            It shows in the{" "}
            <Link href={`/associations/${associationId}/bid-requests/${bidRequestId}/comparison`} prefetch={false}>
              Bid Comparison
            </Link>{" "}
            with the name of the Manager who wrote it. Changing it never makes a new version of the Bid.
          </p>
          <ComparisonNoteForm
            associationId={associationId}
            bidRequestId={bidRequestId}
            candidate={candidate}
            saved={note?.text ?? null}
          />
        </section>
      )}

      {!recordable && (
        <section aria-labelledby="record-bid-heading" className="mt-12 border-t border-border pt-8">
          <h2 id="record-bid-heading" className="mb-2 text-2xl font-semibold">
            Record the Bid
          </h2>
          <p className="max-w-prose">
            {bidRequest.state === "cancelled" ? (
              "This Bid Request is Cancelled, so no Bid can be added."
            ) : bidRequest.state === "contracted" ? (
              "This Bid Request is Contracted, so no Bid can be added."
            ) : bidRequest.state === "selected" ? (
              "The Board's Selection is recorded, so no new Bid can be added. Undo the Selection, with a reason, then reopen bidding to record one."
            ) : (
              <>
                Bidding is closed, so no new Bid can be added. To record one, reopen bidding, with a reason, on the{" "}
                <Link href={`/associations/${associationId}/bid-requests/${bidRequestId}`} prefetch={false}>
                  Bid Request
                </Link>
                .
              </>
            )}
          </p>
        </section>
      )}

      {recordable && (
        <section aria-labelledby="record-bid-heading" className="mt-12 border-t border-border pt-8">
          <h2 id="record-bid-heading" className="mb-2 text-2xl font-semibold">
            {!latest ? "Record the Bid" : open ? `Record version ${latest.version + 1}` : `Correct this Bid: version ${latest.version + 1}`}
          </h2>
          <p className="mb-6 max-w-prose">
            {!latest
              ? `Record ${candidate.businessName}'s Bid as it arrived, with the original file.`
              : open
                ? "A revised price, or a correction, is a new version with its reason. The form starts from the latest version's answers; every version is kept."
                : "Bidding is closed, so this records a correction: a new version with its reason, and a new version of the Bid List. The form starts from the latest version's answers; every version is kept."}
          </p>
          <RecordBidForm
            associationId={associationId}
            bidRequestId={bidRequestId}
            candidate={candidate}
            scopeLines={bidRequest.scopeLines}
            bidDueOn={bidRequest.bidDueOn}
            latest={latest}
          />
        </section>
      )}
    </main>
  );
}
