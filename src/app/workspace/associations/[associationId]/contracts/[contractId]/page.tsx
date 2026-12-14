import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { sectionInfo } from "@/lib/association-documents";
import { BID_REQUEST_STATE_NAMES, CONTRACT_REFERRAL_FEE_LINE } from "@/lib/bid-requests";
import { formatCalendarDate, formatFileSize, formatInstant } from "@/lib/format";
import { formatDollars } from "@/lib/money";
import { getContract, type ContractHistoryEntry } from "@/server/contracts/queries";
import { peopleServices } from "@/server/people/runtime";
import { describeDisposal } from "@/server/retention/disposal-dates";
import { listReminders } from "@/server/reminders/queries";
import { remindersOn } from "@/server/reminders/reminders";
import { chapterOf, requireManagerOf } from "../../../../session";
import { RecordReminders } from "../../reminders";
import { CorrectContractForm, PublishContractForm, RenewContractForm } from "../forms";

type Props = { params: Promise<{ associationId: string; contractId: string }> };

export const metadata: Metadata = { title: "Contract" };

const STANDING = {
  current: "On the Owner Area's list of current contracts",
  upcoming: "Not started: owners see it from its start date",
  ended: "Ended: no longer on the Owner Area's list",
} as const;

const CHANGE = { entered: "Entered", corrected: "Corrected", renewed: "Renewed" } as const;

/**
 * One Contract (D-047, D-049, D-086, D-088, D-096): where it stands on the
 * executory-contracts list, its details and signed file, its document's
 * Publish (with the accessibility check, D-159), its history of corrections and
 * renewals with any recorded warning, its re-bids, its earliest disposal date
 * (D-089), and the forms to publish, renew, correct and re-bid it.
 */
export default async function ContractPage({ params }: Props) {
  const { associationId, contractId } = await params;
  await requireManagerOf(associationId);
  const { database, clock } = peopleServices();
  const now = clock.now();
  const [detail, reminders, chapter] = await Promise.all([
    getContract(database, associationId, contractId, now),
    listReminders(database, associationId, now),
    chapterOf(associationId),
  ]);
  if (!detail) notFound();
  const { contract, history, publications, rebids, fromBidRequest, referralFee, disposal, today, timeZone } = detail;
  const fileHref = (fileId: string) => `/associations/${associationId}/files/${fileId}`;

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p>
        <Link href={`/associations/${associationId}/contracts`} prefetch={false}>
          Contracts
        </Link>
      </p>
      <h1 className="mt-2 text-3xl font-semibold">
        {contract.party}: {contract.subject}
      </h1>
      <p className="mt-2 font-semibold">{STANDING[contract.standing]}.</p>
      <RecordReminders
        associationId={associationId}
        reminders={remindersOn(reminders, { kind: "contract", id: contractId })}
        timeZone={timeZone}
      />
      {fromBidRequest && (
        <p className="mt-2">
          Signed after the Board&apos;s Selection on{" "}
          <Link href={`/associations/${associationId}/bid-requests/${fromBidRequest.bidRequestId}`} prefetch={false}>
            {fromBidRequest.title}
          </Link>
        </p>
      )}
      {referralFee && <p className="mt-2">{CONTRACT_REFERRAL_FEE_LINE}</p>}
      {contract.flaggedSections.map((section) => (
        <p key={section} className="mt-2 w-fit rounded-md bg-notice px-2 py-1 text-notice-foreground">
          Flagged: also listed under {sectionInfo(section, chapter).heading} ({sectionInfo(section, chapter).citation}).
        </p>
      ))}

      <dl className="mt-6 grid max-w-3xl grid-cols-[max-content_1fr] gap-x-6 gap-y-2">
        <dt className="font-semibold">Signed</dt>
        <dd>{formatCalendarDate(contract.signedOn)}</dd>
        <dt className="font-semibold">Starts</dt>
        <dd>{formatCalendarDate(contract.startsOn)}</dd>
        <dt className="font-semibold">Ends</dt>
        <dd>{contract.endsOn ? formatCalendarDate(contract.endsOn) : "No fixed end date"}</dd>
        <dt className="font-semibold">First-year value</dt>
        <dd>
          {contract.firstYearValueCents ? formatDollars(contract.firstYearValueCents) : "Not recorded"}{" "}
          <span className="text-muted-foreground">(never shown to owners)</span>
        </dd>
        <dt className="font-semibold">30-day cancellation</dt>
        <dd>{contract.thirtyDayCancellation ? "Yes: the Board may cancel on 30 days' notice" : "No"}</dd>
        <dt className="font-semibold">Signed file</dt>
        <dd>
          <a href={fileHref(contract.signedFileId)}>{contract.signedFileName ?? "Signed contract"}</a> (PDF,{" "}
          {formatFileSize(contract.signedSizeBytes)}). Workspace only: the Official Record.
        </dd>
        <dt className="font-semibold">Earliest disposal</dt>
        <dd>{describeDisposal(disposal, today)}. For information only: nothing is deleted.</dd>
      </dl>

      <section aria-labelledby="document-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="document-heading" className="mb-2 text-2xl font-semibold">
          Document in the Owner Area
        </h2>
        {contract.publication ? (
          <PublicationNote publication={contract.publication} timeZone={timeZone} fileHref={fileHref} />
        ) : (
          <>
            <p className="max-w-prose">
              {contract.documentNeeded ? (
                <span className="font-semibold text-problem">
                  Not published. This Contract is flagged, so its document must be published: the section checklist
                  shows it as a gap until it is.
                </span>
              ) : contract.latestPublication ? (
                "Owners see an earlier document. The current signed file, from the latest renewal, isn't published."
              ) : (
                "Not published. Owners see the Contract on the list without its document. Publishing it is your choice."
              )}
            </p>
            {contract.signedAccessibilityWarning && (
              <p className="mt-3 max-w-prose rounded-md border-2 border-notice bg-notice/20 p-3">
                <span className="font-semibold">Accessibility: </span>
                {contract.signedAccessibilityWarning} This doesn&apos;t stop publishing.
              </p>
            )}
            <h3 id="publish-contract" className="mb-4 mt-6 text-xl font-semibold">
              Publish the document
            </h3>
            <PublishContractForm associationId={associationId} contractId={contract.contractId} chapter={chapter} />
          </>
        )}
        {publications.filter((publication) => publication.publicationId !== contract.publication?.publicationId).length > 0 && (
          <details className="mt-6">
            <summary className="cursor-pointer underline underline-offset-4">Earlier publications</summary>
            <ul className="mt-3 space-y-3">
              {publications
                .filter((publication) => publication.publicationId !== contract.publication?.publicationId)
                .map((publication) => (
                  <li key={publication.publicationId}>
                    <PublicationNote publication={publication} timeZone={timeZone} fileHref={fileHref} />
                  </li>
                ))}
            </ul>
          </details>
        )}
      </section>

      <section aria-labelledby="rebid-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="rebid-heading" className="mb-2 text-2xl font-semibold">
          Renew or re-bid
        </h2>
        <p className="max-w-prose">
          <Link href={`/associations/${associationId}/contracts/${contract.contractId}/rebid`} prefetch={false} className="font-semibold">
            Re-bid this Contract
          </Link>
          : a new Bid Request linked to it, with {contract.party} as the Incumbent.
        </p>
        {rebids.length > 0 && (
          <ul className="mt-3 space-y-1">
            {rebids.map((rebid) => (
              <li key={rebid.bidRequestId}>
                Re-bid:{" "}
                <Link href={`/associations/${associationId}/bid-requests/${rebid.bidRequestId}`} prefetch={false}>
                  {rebid.title}
                </Link>{" "}
                ({BID_REQUEST_STATE_NAMES[rebid.state]}, opened {formatInstant(rebid.createdAt, timeZone)})
              </li>
            ))}
          </ul>
        )}
        {contract.endsOn && (
          <>
            <h3 id="renew-contract" className="mb-2 mt-8 text-xl font-semibold">
              Record a renewal
            </h3>
            <p className="mb-4 max-w-prose text-muted-foreground">
              {chapter === "718" ? (
                <>
                  Renewed without re-bidding: recorded on this Contract with its new end date. Chapter 718 has no
                  exemption for renewals, so competitive Bids may be needed (§ 718.3026); the app warns on every renewal
                  and records it, and never stops the renewal.
                </>
              ) : (
                <>
                  Renewed without re-bidding: recorded on this Contract with its new end date. Without a 30-day
                  cancellation right, competitive Bids may be needed (§ 720.3055(2)(a)2); the app warns and records it,
                  and never stops the renewal.
                </>
              )}
            </p>
            <RenewContractForm
              associationId={associationId}
              contractId={contract.contractId}
              thirtyDayCancellation={contract.thirtyDayCancellation}
              chapter={chapter}
            />
          </>
        )}
      </section>

      <section aria-labelledby="history-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="history-heading" className="mb-4 text-2xl font-semibold">
          History
        </h2>
        <ol className="space-y-4">
          {history.map((entry) => (
            <HistoryEntry key={entry.version} entry={entry} timeZone={timeZone} fileHref={fileHref} />
          ))}
        </ol>
      </section>

      <section aria-labelledby="correct-contract" className="mt-12 border-t border-border pt-8">
        <h2 id="correct-contract" className="mb-2 text-2xl font-semibold">
          Correct the details
        </h2>
        <p className="mb-6 max-w-prose text-muted-foreground">
          Including the {chapter === "718" ? "k and l" : "j and k"} flags. Each correction is kept in the history; the signed file stays.
        </p>
        <CorrectContractForm
          associationId={associationId}
          contractId={contract.contractId}
          chapter={chapter}
          saved={{
            party: contract.party,
            subject: contract.subject,
            signedOn: contract.signedOn,
            startsOn: contract.startsOn,
            endsOn: contract.endsOn,
            firstYearValueCents: contract.firstYearValueCents,
            thirtyDayCancellation: contract.thirtyDayCancellation,
            directorOfficerInterest: contract.directorOfficerInterest,
            conflictOfInterest: contract.conflictOfInterest,
          }}
        />
      </section>
    </main>
  );
}

function PublicationNote({
  publication,
  timeZone,
  fileHref,
}: {
  publication: NonNullable<Awaited<ReturnType<typeof getContract>>>["publications"][number];
  timeZone: string;
  fileHref: (fileId: string) => string;
}) {
  return (
    <div className="max-w-prose">
      <p>
        Published {formatInstant(publication.publishedAt, timeZone)} by {publication.publisherName}, authorised by{" "}
        {publication.authorisingDirector}, after the (5)(g) confirmation.
      </p>
      <p className="mt-1">
        Owners download{" "}
        <a href={fileHref(publication.postedFileId)}>
          {publication.redacted ? "the redacted copy" : "the signed contract as it is"}
        </a>{" "}
        (PDF, {formatFileSize(publication.postedSizeBytes)}).
      </p>
      {publication.accessibilityWarning && (
        <p className="mt-3 rounded-md border-2 border-notice bg-notice/20 p-3">
          <span className="font-semibold">Accessibility: </span>
          {publication.accessibilityWarning}
        </p>
      )}
    </div>
  );
}

function HistoryEntry({
  entry,
  timeZone,
  fileHref,
}: {
  entry: ContractHistoryEntry;
  timeZone: string;
  fileHref: (fileId: string) => string;
}) {
  return (
    <li className="rounded-md border-2 border-border p-4">
      <p className="font-semibold">
        {CHANGE[entry.change]} {formatInstant(entry.recordedAt, timeZone)} by {entry.recordedByName}
      </p>
      {entry.change === "corrected" && entry.changed.length > 0 && <p className="mt-1">Changed: {entry.changed.join(", ")}.</p>}
      {entry.change === "renewed" && (
        <>
          <p className="mt-1">
            Renewed to {entry.endsOn ? formatCalendarDate(entry.endsOn) : "no fixed end date"}, signed{" "}
            {formatCalendarDate(entry.signedOn)}, authorised by {entry.authorisingDirector}.{" "}
            {entry.firstYearValueCents ? `First-year value ${formatDollars(entry.firstYearValueCents)}. ` : ""}
            30-day cancellation: {entry.thirtyDayCancellation ? "yes" : "no"}.
          </p>
          <p className="mt-1">
            <a href={fileHref(entry.signedFileId)}>{entry.signedFileName ?? "Signed renewal"}</a>
          </p>
        </>
      )}
      {entry.warning && (
        <p className="mt-2 rounded-md border-2 border-notice bg-notice/20 p-3">
          <span className="font-semibold">Warning recorded: </span>
          {entry.warning}
        </p>
      )}
    </li>
  );
}
