import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  BID_CHANNEL_NAMES,
  BID_STATEMENT_NAMES,
  CANDIDATE_OUTCOME_NAMES,
  CANDIDATE_SOURCE_NAMES,
  describeAmount,
  describeAnnualEquivalent,
  GENERAL_LIABILITY_NAMES,
  SCOPE_LINE_MARK_NAMES,
  WORKERS_COMP_NAMES,
} from "@/lib/bid-requests";
import { formatCalendarDate, formatInstant } from "@/lib/format";
import { getCandidateBids, type BidVersionView, type ScopeLineView } from "@/server/bid-requests/queries";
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
              <VersionCard
                key={version.id}
                associationId={associationId}
                version={version}
                latest={version === latest}
                scopeLines={bidRequest.scopeLines}
                timeZone={bidRequest.timeZone}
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

function VersionCard({
  associationId,
  version,
  latest,
  scopeLines,
  timeZone,
}: {
  associationId: string;
  version: BidVersionView;
  latest: boolean;
  scopeLines: ScopeLineView[];
  timeZone: string;
}) {
  const headingId = `version-${version.version}`;
  const date = (value: string | null) => (value ? formatCalendarDate(value) : "Not stated");
  const cover = (name: string, expires: string | null) => (expires ? `${name}, expires ${formatCalendarDate(expires)}` : name);
  const text = (value: string | null) => value ?? "None given";
  return (
    <li aria-labelledby={headingId} className="rounded-md border-2 border-border p-5">
      <h3 id={headingId} className="text-xl font-semibold">
        Version {version.version}
        {latest && " (latest)"}
      </h3>
      <p className="mt-1 text-muted-foreground">
        Entered by {version.enteredBy.name}, {formatInstant(version.recordedAt, timeZone)}
      </p>
      {version.reason && (
        <p className="mt-2">
          <strong>Why a new version:</strong> {version.reason}
        </p>
      )}
      {version.late && (
        <p className="mt-3 max-w-prose rounded-md bg-notice p-3 text-notice-foreground">
          <strong>Late:</strong> received after the bid due date. It is recorded all the same; the due date is advisory.
        </p>
      )}
      {version.possibleDuplicateOf !== null && (
        <p className="mt-3 max-w-prose rounded-md bg-notice p-3 text-notice-foreground">
          <strong>Possible duplicate:</strong> received the same day as version {version.possibleDuplicateOf}. Check it
          isn&apos;t the same Bid entered twice. Both versions are kept.
        </p>
      )}
      <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-[16rem_1fr]">
        <dt className="font-semibold">Original file</dt>
        <dd>
          <a href={`/associations/${associationId}/files/${version.fileId}`}>
            Version {version.version} as received (PDF)
          </a>
        </dd>
        <dt className="font-semibold">Received</dt>
        <dd>
          {formatCalendarDate(version.receivedOn)}, by {BID_CHANNEL_NAMES[version.channel].toLowerCase()}
        </dd>
        <dt className="font-semibold">Amount</dt>
        <dd>{describeAmount(version.amountCents, version.priceBasis)}</dd>
        <dt className="font-semibold">Annual equivalent</dt>
        <dd>{describeAnnualEquivalent(version.annualEquivalentCents)}</dd>
        <dt className="font-semibold">Price terms</dt>
        <dd className="whitespace-pre-line">{text(version.priceTerms)}</dd>
        <dt className="font-semibold">Term offered</dt>
        <dd>{version.termMonths === null ? "Not stated" : `${version.termMonths} months`}</dd>
        <dt className="font-semibold">Start offered</dt>
        <dd>{date(version.startOn)}</dd>
        <dt className="font-semibold">Board may cancel on 30 days&apos; notice</dt>
        <dd>{BID_STATEMENT_NAMES[version.thirtyDayCancellation]}</dd>
        <dt className="font-semibold">General liability</dt>
        <dd>{cover(GENERAL_LIABILITY_NAMES[version.generalLiability], version.generalLiabilityExpiresOn)}</dd>
        <dt className="font-semibold">Workers&apos; compensation</dt>
        <dd>{cover(WORKERS_COMP_NAMES[version.workersComp], version.workersCompExpiresOn)}</dd>
        <dt className="font-semibold">Beyond the scope</dt>
        <dd className="whitespace-pre-line">{text(version.beyondScope)}</dd>
        <dt className="font-semibold">Other exclusions</dt>
        <dd className="whitespace-pre-line">{text(version.otherExclusions)}</dd>
        <dt className="font-semibold">Licences stated (not verified)</dt>
        <dd className="whitespace-pre-line">{text(version.licencesStated)}</dd>
      </dl>
      <table className="mt-5 w-full max-w-3xl border-collapse text-left">
        <caption className="mb-2 text-left font-semibold">Scope Lines, version {version.version}</caption>
        <thead>
          <tr className="border-b-2 border-border">
            <th scope="col" className="py-2 pr-4">
              Scope Line
            </th>
            <th scope="col" className="py-2 pr-4">
              Marked
            </th>
            <th scope="col" className="py-2">
              Note or extra cost
            </th>
          </tr>
        </thead>
        <tbody>
          {scopeLines.map((line) => {
            const mark = version.marks.find((m) => m.scopeLineId === line.id);
            return (
              <tr key={line.id} className="border-b border-border">
                <th scope="row" className="py-2 pr-4 font-normal">
                  {line.position}. {line.description}
                </th>
                <td className="py-2 pr-4">{SCOPE_LINE_MARK_NAMES[mark?.mark ?? "not_stated"]}</td>
                <td className="py-2">{mark?.note ?? ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </li>
  );
}
