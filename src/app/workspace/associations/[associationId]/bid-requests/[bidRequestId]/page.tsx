import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  BID_REQUEST_STATE_NAMES,
  COMPETITIVE_BIDS_ANSWER_NAMES,
  describeCompetitiveBidsFigure,
} from "@/lib/bid-requests";
import { formatCalendarDate, formatInstant } from "@/lib/format";
import { getBidRequest } from "@/server/bid-requests/queries";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../../session";
import { AttachScopeDocumentForm } from "../bid-forms";
import { AddCandidateForm, CandidateList, EditDetailsForm, ScopeLinesEditor } from "../forms";

type Props = { params: Promise<{ associationId: string; bidRequestId: string }> };

export const metadata: Metadata = { title: "Bid Request" };

/**
 * One Bid Request while Open (D-042, D-043, D-051, D-110): its details and the
 * answer to "competitive Bids required?" with the 10% figure, its scope documents
 * and Scope Lines, and its Candidates with their source, outcome and Bid.
 */
export default async function BidRequestPage({ params }: Props) {
  const { associationId, bidRequestId } = await params;
  await requireManagerOf(associationId);
  const { database, clock } = peopleServices();
  const request = await getBidRequest(database, associationId, bidRequestId, clock.now());
  if (!request) notFound();

  const figure = describeCompetitiveBidsFigure(request.competitiveBids);
  const date = (value: string | null) => (value ? formatCalendarDate(value) : "Not given");

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p>
        <Link href={`/associations/${associationId}/bid-requests`} prefetch={false}>
          All Bid Requests
        </Link>
      </p>
      <h1 className="mt-4 text-3xl font-semibold">{request.title}</h1>
      <p className="mt-2 text-lg">
        <strong>{BID_REQUEST_STATE_NAMES[request.state]}</strong>, opened{" "}
        {formatInstant(request.createdAt, request.timeZone)}
      </p>
      <p className="mt-4">
        <Link href={`/associations/${associationId}/bid-requests/${request.id}/comparison`} prefetch={false}>
          Bid Comparison
        </Link>
        : the Bids side by side for the Board, with your notes.
      </p>

      <section aria-labelledby="details-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="details-heading" className="mb-4 text-2xl font-semibold">
          Details
        </h2>
        <dl className="grid max-w-3xl grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[14rem_1fr]">
          <dt className="font-semibold">Scope</dt>
          <dd className="max-w-prose whitespace-pre-line">{request.scope}</dd>
          <dt className="font-semibold">Bids due</dt>
          <dd>{formatCalendarDate(request.bidDueOn)}</dd>
          <dt className="font-semibold">Desired start</dt>
          <dd>{date(request.desiredStartOn)}</dd>
          <dt className="font-semibold">Incumbent&apos;s contract ends</dt>
          <dd>{date(request.incumbentContractEndsOn)}</dd>
          <dt className="font-semibold">Competitive Bids required?</dt>
          <dd>
            {COMPETITIVE_BIDS_ANSWER_NAMES[request.competitiveBidsRequired]}
            <span className="mt-1 block max-w-prose text-muted-foreground">{figure}</span>
          </dd>
        </dl>
        <details className="mt-6">
          <summary className="cursor-pointer underline underline-offset-4">Edit details</summary>
          <div className="mt-4">
            <EditDetailsForm associationId={associationId} bidRequestId={request.id} saved={request} figure={figure} />
          </div>
        </details>
      </section>

      <section aria-labelledby="scope-documents-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="scope-documents-heading" className="mb-4 text-2xl font-semibold">
          Scope documents
        </h2>
        {request.scopeDocuments.length === 0 ? (
          <p className="mb-6">No scope documents attached.</p>
        ) : (
          <ul aria-label="Scope documents" className="mb-6 list-disc space-y-1 pl-6">
            {request.scopeDocuments.map((document) => (
              <li key={document.id}>
                <a href={`/associations/${associationId}/files/${document.fileId}`}>{document.title}</a> (PDF), attached{" "}
                {formatInstant(document.attachedAt, request.timeZone)}
              </li>
            ))}
          </ul>
        )}
        <h3 id="attach-scope-document" className="mb-3 text-xl font-semibold">
          Attach a scope document
        </h3>
        <AttachScopeDocumentForm associationId={associationId} bidRequestId={request.id} />
      </section>

      <section aria-labelledby="scope-lines-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="scope-lines-heading" className="mb-4 text-2xl font-semibold">
          Scope Lines
        </h2>
        <p className="mb-6 max-w-prose">
          Each Bid is marked against every Scope Line as included, excluded, extra cost or not stated. You can change
          them while the Bid Request is Open; they lock when bidding closes.
        </p>
        <ScopeLinesEditor associationId={associationId} bidRequestId={request.id} lines={request.scopeLines} />
      </section>

      <section aria-labelledby="candidates-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="candidates-heading" className="mb-4 text-2xl font-semibold">
          Candidates
        </h2>
        <p className="mb-6 max-w-prose">
          The Vendors asked to bid, each with where it came from, how it has responded and its Bid. Record each Bid,
          with its original file, from the Candidate&apos;s link.
        </p>
        <CandidateList associationId={associationId} bidRequestId={request.id} candidates={request.candidates} />
        <h3 id="add-candidate" className="mb-3 text-xl font-semibold">
          Add a Candidate
        </h3>
        <AddCandidateForm associationId={associationId} bidRequestId={request.id} />
      </section>
    </main>
  );
}
