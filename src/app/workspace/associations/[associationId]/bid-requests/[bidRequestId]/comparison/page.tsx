import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { formatInstant } from "@/lib/format";
import type { ComparisonCell, ComparisonRow } from "@/server/bid-requests/bid-comparison";
import { getBidComparison } from "@/server/bid-requests/queries";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../../../session";
import { ComparisonNoteForm } from "../../note-forms";

type Props = { params: Promise<{ associationId: string; bidRequestId: string }> };

export const metadata: Metadata = { title: "Bid Comparison" };

/**
 * A Bid Request's Bid Comparison (D-022, D-045, D-051 to D-053), from the same
 * model the Board Packet uses: Scope Lines down the side, Vendors across in
 * alphabetical order, the summary rows, Candidates without a Bid below, and the
 * Manager's notes with their names. Below it, the Manager writes those notes.
 */
export default async function BidComparisonPage({ params }: Props) {
  const { associationId, bidRequestId } = await params;
  await requireManagerOf(associationId);
  const { database, clock } = peopleServices();
  const found = await getBidComparison(database, associationId, bidRequestId, clock.now());
  if (!found) notFound();
  const { bidRequest, comparison, bidNotes } = found;
  const { vendors } = comparison;
  const base = `/associations/${associationId}`;

  return (
    <main className="mx-auto max-w-7xl px-6 py-10">
      <p>
        <Link href={`${base}/bid-requests/${bidRequestId}`} prefetch={false}>
          {bidRequest.title}
        </Link>
      </p>
      <h1 className="mt-4 text-3xl font-semibold">Bid Comparison</h1>
      <p className="mt-2 text-lg">{bidRequest.title}</p>
      <p data-testid="comparison-stamp" className="mt-4 inline-block rounded-md bg-notice px-3 py-2 text-lg font-semibold text-notice-foreground">
        {comparison.stamp}
      </p>
      <p className="mt-4 max-w-prose">{comparison.statement}</p>

      {vendors.length === 0 ? (
        <p className="mt-8">No Bids recorded yet. Each Bid appears here once it is recorded.</p>
      ) : (
        <div
          role="region"
          aria-labelledby="comparison-caption"
          tabIndex={0}
          className="mt-8 overflow-x-auto rounded-md border-2 border-border"
        >
          <table className="w-full border-collapse text-left align-top">
            <caption id="comparison-caption" className="sr-only">
              Bids for {bidRequest.title}, Vendors in alphabetical order
            </caption>
            <thead>
              <tr className="border-b-2 border-border bg-white">
                <td className="w-56 p-3" />
                {vendors.map((vendor) => (
                  <th key={vendor.candidateId} scope="col" className="min-w-56 p-3 align-top">
                    <span className="block text-lg">{vendor.businessName}</span>
                    <span className="block font-normal">{vendor.source}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <RowGroup title="Scope Lines" rows={comparison.scopeRows} span={vendors.length + 1} associationId={associationId} />
            <RowGroup title="The Bids" rows={comparison.summaryRows} span={vendors.length + 1} associationId={associationId} />
          </table>
        </div>
      )}

      <section aria-labelledby="without-bids-heading" className="mt-10">
        <h2 id="without-bids-heading" className="mb-3 text-2xl font-semibold">
          Candidates without a Bid
        </h2>
        {comparison.withoutBids.length === 0 ? (
          <p>Every Candidate in the comparison has sent a Bid.</p>
        ) : (
          <ul aria-label="Candidates without a Bid" className="list-disc space-y-1 pl-6">
            {comparison.withoutBids.map((candidate) => (
              <li key={candidate.candidateId}>
                <strong>{candidate.businessName}</strong> ({candidate.source}): {candidate.response}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="overall-note-heading" className="mt-10">
        <h2 id="overall-note-heading" className="mb-3 text-2xl font-semibold">
          Overall note
        </h2>
        {comparison.overallNote ? (
          <figure className="max-w-prose">
            <blockquote className="whitespace-pre-line border-l-4 border-border pl-4">{comparison.overallNote.text}</blockquote>
            <figcaption className="mt-2 text-muted-foreground">
              Note by {comparison.overallNote.writtenBy},{" "}
              {formatInstant(comparison.overallNote.writtenAt, bidRequest.timeZone)}
            </figcaption>
          </figure>
        ) : (
          <p>No overall note.</p>
        )}
      </section>

      <section aria-labelledby="notes-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="notes-heading" className="mb-2 text-2xl font-semibold">
          Your notes
        </h2>
        <p className="mb-6 max-w-prose">
          You can write one note on each Bid and one overall. Each is labelled with your name and always included in the
          Board Packet. Changing a note never makes a new version of a Bid; earlier wordings are kept.
        </p>
        <ComparisonNoteForm
          associationId={associationId}
          bidRequestId={bidRequestId}
          candidate={null}
          saved={comparison.overallNote?.text ?? null}
        />
        {vendors.map((vendor) => (
          <div key={vendor.candidateId} className="mt-8">
            <ComparisonNoteForm
              associationId={associationId}
              bidRequestId={bidRequestId}
              candidate={{ id: vendor.candidateId, businessName: vendor.businessName }}
              saved={bidNotes.get(vendor.candidateId)?.text ?? null}
            />
          </div>
        ))}
      </section>
    </main>
  );
}

function RowGroup({
  title,
  rows,
  span,
  associationId,
}: {
  title: string;
  rows: ComparisonRow[];
  span: number;
  associationId: string;
}) {
  return (
    <tbody>
      <tr className="border-b border-border bg-white">
        <th scope="rowgroup" colSpan={span} className="p-3 text-lg">
          {title}
        </th>
      </tr>
      {rows.map((row) => (
        <tr key={row.key} className="border-b border-border">
          <th scope="row" className="p-3 align-top">
            {row.label}
          </th>
          {row.cells.map((cell, index) => (
            <td key={index} className="p-3 align-top">
              <Cell cell={cell} associationId={associationId} />
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
}

function Cell({ cell, associationId }: { cell: ComparisonCell; associationId: string }) {
  return (
    <>
      {cell.lines.map((line, index) =>
        cell.fileId ? (
          <a key={index} href={`/associations/${associationId}/files/${cell.fileId}`} className="block">
            {line}
          </a>
        ) : (
          <span key={index} className={index === 0 ? "block whitespace-pre-line" : "mt-1 block whitespace-pre-line text-muted-foreground"}>
            {line}
          </span>
        ),
      )}
      {cell.writtenBy && <span className="mt-1 block text-muted-foreground">Note by {cell.writtenBy}</span>}
      {cell.flags.map((flag) => (
        <strong key={flag} className="mt-1 block">
          {flag}
        </strong>
      ))}
    </>
  );
}
