import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  BID_REQUEST_STATE_NAMES,
  COMPETITIVE_BIDS_ANSWER_NAMES,
  describeAmount,
  describeCompetitiveBidsFigure,
  REFERRAL_FEE_LINE,
} from "@/lib/bid-requests";
import { formatCalendarDate, formatInstant } from "@/lib/format";
import { boardMeetingName, meetingWhen } from "@/lib/meetings";
import { formatDollars } from "@/lib/money";
import {
  getBidRequest,
  type BidListView,
  type BiddingEventView,
  type BidRequestDetail,
  type SelectionView,
} from "@/server/bid-requests/queries";
import { peopleServices } from "@/server/people/runtime";
import { getReferralSide, type ReferralSide } from "@/server/referrals/referral-requests";
import { NOT_RESPONDED } from "@/server/referrals/response";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { bidDisposal, describeDisposal } from "@/server/retention/disposal-dates";
import { needsBidSummary } from "@/server/bid-requests/bid-summary";
import { openRecord } from "@/server/reminders/commands";
import { chapterOf, requireManagerOf } from "../../../../session";
import { RecordReminders } from "../../reminders";
import { AttachScopeDocumentForm } from "../bid-forms";
import { CancelBidRequestForm, CloseBiddingForm, PublishBidListForm, ReopenBiddingForm } from "../closing-forms";
import { AddCandidateForm, CandidateList, EditDetailsForm, ScopeLinesEditor } from "../forms";
import { MakeReferralRequestForm, WithdrawReferralRequestForm } from "../referral-forms";
import { AttachContractForm, RecordSelectionForm, UndoSelectionForm } from "../selection-forms";

type Props = { params: Promise<{ associationId: string; bidRequestId: string }> };

export const metadata: Metadata = { title: "Bid Request" };

/**
 * One Bid Request (D-042 to D-046, D-051, D-110): where bidding stands, with the
 * prompt to close once the due date has passed, and closing, reopening and
 * cancelling; the Bid List once bidding closes; the Board's Selection and the
 * signed Contract (D-045, D-047); its details and the answer to
 * "competitive Bids required?" with the competitive-bid figure; its scope documents and Scope
 * Lines; and its Candidates with their source, outcome and Bid, and the Bids'
 * earliest disposal date, for information only (D-089). Only an Open Bid
 * Request can be changed.
 */
export default async function BidRequestPage({ params }: Props) {
  const { associationId, bidRequestId } = await params;
  const { person } = await requireManagerOf(associationId);
  const services = peopleServices();
  const { database, clock } = services;
  const request = await getBidRequest(database, associationId, bidRequestId, clock.now());
  if (!request) notFound();
  const chapter = await chapterOf(associationId);
  const referrals = await getReferralSide(database, associationId, bidRequestId, clock.now());
  if (!referrals) notFound();
  // Opening it clears a new Referral or "No Marketplace Vendor fits" to review (B3, D-135).
  const reminders = await openRecord(
    services,
    { kind: "manager", id: person.id, name: person.name },
    associationId,
    { kind: "bid_request", id: bidRequestId },
    clock.now(),
  );

  const open = request.state === "open";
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
      <RecordReminders associationId={associationId} reminders={reminders} timeZone={request.timeZone} />
      {request.rebidOf && (
        <p className="mt-2">
          Re-bid of{" "}
          <Link href={`/associations/${associationId}/contracts/${request.rebidOf.contractId}`} prefetch={false}>
            {request.rebidOf.party}&apos;s contract ({request.rebidOf.subject})
          </Link>
        </p>
      )}
      <p className="mt-4">
        <Link href={`/associations/${associationId}/bid-requests/${request.id}/comparison`} prefetch={false}>
          Bid Comparison
        </Link>
        : the Bids side by side for the Board, with your notes.
      </p>

      <Bidding associationId={associationId} request={request} />
      <MercuriusReferrals associationId={associationId} request={request} referrals={referrals} />
      {(!open || request.bidLists.length > 0) && <BidList associationId={associationId} request={request} chapter={chapter} />}
      {request.state !== "cancelled" || request.selections.length > 0 ? (
        <Selection associationId={associationId} request={request} chapter={chapter} />
      ) : null}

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
        {open && (
          <details className="mt-6">
            <summary className="cursor-pointer underline underline-offset-4">Edit details</summary>
            <div className="mt-4">
              <EditDetailsForm associationId={associationId} bidRequestId={request.id} saved={request} figure={figure} />
            </div>
          </details>
        )}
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
        {open && (
          <>
            <h3 id="attach-scope-document" className="mb-3 text-xl font-semibold">
              Attach a scope document
            </h3>
            <AttachScopeDocumentForm associationId={associationId} bidRequestId={request.id} />
          </>
        )}
      </section>

      <section aria-labelledby="scope-lines-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="scope-lines-heading" className="mb-4 text-2xl font-semibold">
          Scope Lines
        </h2>
        {open ? (
          <>
            <p className="mb-6 max-w-prose">
              Each Bid is marked against every Scope Line as included, excluded, extra cost or not stated. You can change
              them while the Bid Request is Open; they lock when bidding closes.
            </p>
            <ScopeLinesEditor associationId={associationId} bidRequestId={request.id} lines={request.scopeLines} />
          </>
        ) : (
          <>
            <p className="mb-6 max-w-prose">Locked when bidding closed.</p>
            <ol aria-label="Scope Lines" className="list-decimal space-y-1 pl-6">
              {request.scopeLines.map((line) => (
                <li key={line.id}>{line.description}</li>
              ))}
            </ol>
          </>
        )}
      </section>

      <section aria-labelledby="candidates-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="candidates-heading" className="mb-4 text-2xl font-semibold">
          Candidates
        </h2>
        <p className="mb-6 max-w-prose">
          {open
            ? "The Vendors asked to bid, each with where it came from, how it has responded and its Bid. Record each Bid, with its original file, from the Candidate's link."
            : "The Vendors asked to bid, each with how it responded and its Bid. A Bid already recorded can still be corrected from the Candidate's link; no new Candidate or Bid can be added."}
        </p>
        <CandidateList
          associationId={associationId}
          bidRequestId={request.id}
          candidates={request.candidates}
          open={open}
        />
        {request.candidates.length > 0 && (
          <p className="mb-6 max-w-prose text-muted-foreground">
            Each Bid is an Official Record, kept at least 1 year from the close of bidding (§ 720.303(4)(a)9). Earliest
            disposal: {describeDisposal(bidDisposal(open ? null : request.closedOn), request.today)}. For information only: nothing is
            deleted.
          </p>
        )}
        {open && (
          <>
            <h3 id="add-candidate" className="mb-3 text-xl font-semibold">
              Add a Candidate
            </h3>
            <AddCandidateForm associationId={associationId} bidRequestId={request.id} />
          </>
        )}
      </section>
    </main>
  );
}

/**
 * Asking Mercurius to refer Marketplace Vendors (D-102, D-103, D-109): the
 * Referral Request, what it shares, how Mercurius has answered, and withdrawing it.
 */
function MercuriusReferrals({
  associationId,
  request,
  referrals,
}: {
  associationId: string;
  request: BidRequestDetail;
  referrals: ReferralSide;
}) {
  const made = referrals.referralRequest;
  return (
    <section aria-labelledby="referrals-heading" className="mt-12 border-t border-border pt-8">
      <h2 id="referrals-heading" className="mb-4 text-2xl font-semibold">
        Mercurius referrals
      </h2>

      {!made && request.state === "open" && (
        <>
          <p className="mb-6 max-w-prose">
            Ask Mercurius to refer Vendors approved and active on Mercurius Marketplace. Mercurius Staff see nothing of
            this Bid Request until you ask. They then see its title, scope and Scope Lines, the scope documents you tick,
            the county and ZIP, the bid due and desired start dates, where bidding stands and the Association&apos;s name;
            never the Incumbent&apos;s contract end, other Candidates or their Bids.
          </p>
          <MakeReferralRequestForm
            associationId={associationId}
            bidRequestId={request.id}
            county={referrals.county}
            documents={request.scopeDocuments.map((document) => ({ id: document.id, title: document.title }))}
            lastCommunityZip={referrals.lastCommunityZip}
          />
        </>
      )}

      {!made && request.state !== "open" && (
        <p className="max-w-prose">Mercurius was not asked to refer Vendors. A Referral Request can be made only while the Bid Request is Open.</p>
      )}

      {made && (
        <>
          <p className="mb-4 max-w-prose">
            {made.requestedByName} asked Mercurius to refer Vendors on {formatInstant(made.requestedAt, request.timeZone)}, sharing{" "}
            {referrals.county} County and ZIP {made.communityZip}
            {made.sharedDocuments.length === 0 ? " and no scope documents" : <> and {made.sharedDocuments.map((d) => d.title).join(", ")}</>}.
          </p>
          {made.response.kind === "referred" && (
            <p className="mb-4 max-w-prose">
              Mercurius referred {made.response.referrals === 1 ? "1 Vendor" : `${made.response.referrals} Vendors`}, listed
              under Candidates as Referred by Mercurius. Each was approved and active on Mercurius Marketplace on the day
              shown; deal with them directly.
            </p>
          )}
          {made.response.kind === "waiting" && (
            <p className="mb-4 max-w-prose">Waiting for Mercurius to refer Vendors or say that none fits.</p>
          )}
          {made.response.kind === "not_responded" && (
            <p className="mb-4 max-w-prose rounded-md bg-notice p-4 font-semibold text-notice-foreground">{NOT_RESPONDED}.</p>
          )}
          {made.response.kind === "no_fit" && (
            <p className="mb-4 max-w-prose">
              <strong>No Marketplace Vendor fits</strong>, Mercurius answered on {formatInstant(made.response.answeredAt, request.timeZone)}
              {made.response.reason ? <>: {made.response.reason}</> : "."}
            </p>
          )}
          {made.withdrawal ? (
            <p className="max-w-prose">
              Withdrawn by {made.withdrawal.withdrawnByName} on {formatInstant(made.withdrawal.withdrawnAt, request.timeZone)}:{" "}
              {made.withdrawal.reason}. No new Vendors can be referred. Mercurius Staff still see the scope as it was when
              it was withdrawn.
            </p>
          ) : (
            <details>
              <summary className="cursor-pointer underline underline-offset-4">Withdraw the Referral Request</summary>
              <div className="mt-4">
                <WithdrawReferralRequestForm associationId={associationId} bidRequestId={request.id} />
              </div>
            </details>
          )}
        </>
      )}
    </section>
  );
}

/** Where bidding stands, and closing, reopening and cancelling (D-044). */
function Bidding({ associationId, request }: { associationId: string; request: BidRequestDetail }) {
  const lastClose = request.history.findLast((event) => event.kind === "closed");
  const cancel = request.history.find((event) => event.kind === "cancelled");
  const due = formatCalendarDate(request.bidDueOn);

  return (
    <section aria-labelledby="bidding-heading" className="mt-12 border-t border-border pt-8">
      <h2 id="bidding-heading" className="mb-4 text-2xl font-semibold">
        Bidding
      </h2>

      {request.state === "open" && request.closePrompt && (
        <>
          <div className="mb-6 max-w-prose rounded-md bg-notice p-4 text-notice-foreground">
            <p className="font-semibold">Bids were due on {due}. Close bidding once you have every Bid you expect.</p>
            <p className="mt-1">Bidding never closes by itself. A Bid that arrives before you close is still recorded, marked late.</p>
          </div>
          <CloseBiddingForm associationId={associationId} bidRequestId={request.id} today={request.today} />
        </>
      )}

      {request.state === "open" && !request.closePrompt && (
        <>
          <p className="mb-4 max-w-prose">
            Open. Bids are due on {due}. Once that date has passed, you&apos;ll be asked to close bidding; it never closes by
            itself.
          </p>
          <details>
            <summary className="cursor-pointer underline underline-offset-4">Close bidding now</summary>
            <div className="mt-4">
              <CloseBiddingForm associationId={associationId} bidRequestId={request.id} today={request.today} />
            </div>
          </details>
        </>
      )}

      {(request.state === "bidding_closed" || request.state === "selected" || request.state === "contracted") && (
        <>
          <p className="mb-4 max-w-prose">
            Bidding closed on <strong>{date(request.closedOn)}</strong>
            {lastClose?.authorisingDirector && <>, authorised by {lastClose.authorisingDirector}</>}. No new Candidates or
            Bids can be added, and the Scope Lines are locked.
          </p>
          {request.state === "bidding_closed" && (
            <details>
              <summary className="cursor-pointer underline underline-offset-4">Reopen bidding</summary>
              <div className="mt-4">
                <ReopenBiddingForm associationId={associationId} bidRequestId={request.id} />
              </div>
            </details>
          )}
          {request.state === "selected" && (
            <p className="max-w-prose text-muted-foreground">
              To reopen bidding, first undo the Selection, with a reason.
            </p>
          )}
        </>
      )}

      {request.state === "cancelled" && cancel && (
        <p className="mb-4 max-w-prose">
          Cancelled {formatInstant(cancel.at, request.timeZone)} by {cancel.by}: {cancel.reason}
          <span className="block">Bidding closed on {date(request.closedOn)}.</span>
        </p>
      )}

      {request.state !== "cancelled" && request.state !== "contracted" && (
        <details className="mt-4">
          <summary className="cursor-pointer underline underline-offset-4">Cancel this Bid Request</summary>
          <div className="mt-4">
            <CancelBidRequestForm associationId={associationId} bidRequestId={request.id} open={request.state === "open"} />
          </div>
        </details>
      )}

      {request.history.length > 0 && (
        <>
          <h3 className="mt-8 mb-3 text-xl font-semibold">History</h3>
          <ol aria-label="Bidding history" className="list-disc space-y-2 pl-6">
            {request.history.map((event, index) => (
              <li key={index} className="max-w-prose">
                <HistoryEntry event={event} timeZone={request.timeZone} />
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

function HistoryEntry({ event, timeZone }: { event: BiddingEventView; timeZone: string }) {
  const when = `${formatInstant(event.at, timeZone)} by ${event.by}`;
  switch (event.kind) {
    case "closed":
      return (
        <>
          <strong>Bidding closed</strong> as of {date(event.closedOn)}, authorised by {event.authorisingDirector}. Recorded{" "}
          {when}.
        </>
      );
    case "reopened":
      return (
        <>
          <strong>Bidding reopened</strong> {when}: {event.reason}
        </>
      );
    case "cancelled":
      return (
        <>
          <strong>Cancelled</strong> {when}
          {event.closedOn && <>, closing bidding as of {date(event.closedOn)}</>}: {event.reason}
        </>
      );
  }
}

/**
 * The Board's Selection and the signed Contract (D-045, D-047, D-082, D-149):
 * the form to record it once bidding is closed (or, from Open, closing bidding
 * in the same step); the Selection standing, with its warnings, the form to
 * attach the signed Contract and the form to undo it; and every Selection
 * recorded, undone ones included.
 */
function Selection({
  associationId,
  request,
  chapter,
}: {
  associationId: string;
  request: BidRequestDetail;
  chapter: GoverningChapter;
}) {
  const standing = request.selections.findLast((selection) => selection.undone === null);
  const selectable = request.candidates.flatMap((candidate) =>
    candidate.bid
      ? [
          {
            id: candidate.id,
            label:
              `${candidate.businessName}: ${describeAmount(candidate.bid.latest.amountCents, candidate.bid.latest.priceBasis)}` +
              (candidate.notConsidered ? " (Not considered)" : ""),
          },
        ]
      : [],
  );
  const meetings = request.meetingNotices.map((notice) => ({
    noticeId: notice.noticeId,
    label: `${boardMeetingName(notice.meetingKind)}, ${meetingWhen(notice)}`,
  }));
  const canRecord = request.state === "open" || request.state === "bidding_closed";

  return (
    <section aria-labelledby="selection-heading" className="mt-12 border-t border-border pt-8">
      <h2 id="selection-heading" className="mb-4 text-2xl font-semibold">
        Selection
      </h2>

      {canRecord &&
        (selectable.length === 0 ? (
          <p className="max-w-prose">
            No Candidate has a Bid yet. The Board&apos;s Selection must be a Candidate with a Bid
            {request.state === "open" ? ": record its Bid first." : ", so reopen bidding to record one."}
          </p>
        ) : (
          <>
            <p className="mb-6 max-w-prose">
              Record the Vendor the Board selected at its meeting. The minutes stay the record of the vote: the app
              doesn&apos;t count votes or ask why a Bid was chosen.
            </p>
            {request.state === "open" ? (
              <details>
                <summary className="cursor-pointer underline underline-offset-4">Record the Board&apos;s Selection</summary>
                <div className="mt-4">
                  <RecordSelectionForm
                    associationId={associationId}
                    bidRequestId={request.id}
                    candidates={selectable}
                    meetings={meetings}
                    open
                  />
                </div>
              </details>
            ) : (
              <RecordSelectionForm
                associationId={associationId}
                bidRequestId={request.id}
                candidates={selectable}
                meetings={meetings}
                open={false}
              />
            )}
          </>
        ))}

      {request.state === "selected" && standing && (
        <>
          <SelectionSummary associationId={associationId} selection={standing} timeZone={request.timeZone} />
          <h3 id="attach-contract" className="mt-8 mb-3 text-xl font-semibold">
            Attach the signed Contract
          </h3>
          <AttachContractForm
            associationId={associationId}
            bidRequestId={request.id}
            chapter={chapter}
            party={standing.vendor}
            subject={request.title}
            firstYearValueCents={standing.firstYearValueCents}
          />
          <details className="mt-6">
            <summary className="cursor-pointer underline underline-offset-4">Undo the Selection</summary>
            <div className="mt-4">
              <UndoSelectionForm associationId={associationId} bidRequestId={request.id} />
            </div>
          </details>
        </>
      )}

      {request.state === "contracted" && standing && (
        <>
          <SelectionSummary associationId={associationId} selection={standing} timeZone={request.timeZone} />
          {standing.contract && (
            <p className="mt-4 max-w-prose">
              <strong>Contracted.</strong> The signed Contract is attached:{" "}
              <Link href={`/associations/${associationId}/contracts/${standing.contract.contractId}`} prefetch={false}>
                {standing.contract.party}&apos;s contract ({standing.contract.subject})
              </Link>
              . It is on the owners&apos; list of current contracts from its start date to its end date.
            </p>
          )}
        </>
      )}

      {request.selections.some((selection) => selection.undone !== null) && (
        <>
          <h3 className="mt-8 mb-3 text-xl font-semibold">Selection history</h3>
          <ol aria-label="Selection history" className="list-disc space-y-2 pl-6">
            {request.selections.map((selection) => (
              <li key={selection.id} className="max-w-prose">
                <strong>{selection.vendor}</strong> selected at the meeting of {formatCalendarDate(selection.meetingOn)}.
                Recorded {formatInstant(selection.recordedAt, request.timeZone)} by {selection.recordedBy}.
                {selection.undone && (
                  <>
                    {" "}
                    <strong>Undone</strong> {formatInstant(selection.undone.at, request.timeZone)} by {selection.undone.by}:{" "}
                    {selection.undone.reason}
                  </>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

function SelectionSummary({
  associationId,
  selection,
  timeZone,
}: {
  associationId: string;
  selection: SelectionView;
  timeZone: string;
}) {
  return (
    <>
      {selection.warnings.map((warning) => (
        <p key={warning} className="mb-4 max-w-prose rounded-md bg-notice p-4 font-semibold text-notice-foreground">
          {warning}.
        </p>
      ))}
      <dl className="grid max-w-3xl grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[14rem_1fr]">
        <dt className="font-semibold">Selected</dt>
        <dd>{selection.vendor}</dd>
        <dt className="font-semibold">Its Bid</dt>
        <dd>
          {describeAmount(selection.bid.amountCents, selection.bid.priceBasis)} (version {selection.bid.version})
        </dd>
        <dt className="font-semibold">Meeting</dt>
        <dd>
          {formatCalendarDate(selection.meetingOn)}
          {selection.notice && (
            <>
              {", "}
              <Link href={`/associations/${associationId}/notices/${selection.notice.noticeId}`} prefetch={false}>
                its Notice
              </Link>
              {selection.notice.withdrawn && " (since withdrawn)"}
            </>
          )}
        </dd>
        <dt className="font-semibold">First-year Contract value</dt>
        <dd>{formatDollars(selection.firstYearValueCents)}</dd>
        <dt className="font-semibold">Recorded</dt>
        <dd>
          {formatInstant(selection.recordedAt, timeZone)} by {selection.recordedBy}
        </dd>
      </dl>
    </>
  );
}

/**
 * The Bid List (D-046): the latest version, flagged until the Manager Publishes
 * it, and every earlier version, each with its Publish if it had one. A Bid
 * corrected after close makes a new version, which is Published in its turn.
 * A condominium's is Published with a Bid Summary of each Bid over $500 (D-261,
 * D-278).
 */
function BidList({
  associationId,
  request,
  chapter,
}: {
  associationId: string;
  request: BidRequestDetail;
  chapter: GoverningChapter;
}) {
  const [latest, ...earlier] = request.bidLists;
  const inOwnerArea = request.bidLists.find((list) => list.published);
  return (
    <section aria-labelledby="bid-list-heading" className="mt-12 border-t border-border pt-8">
      <h2 id="bid-list-heading" className="mb-4 text-2xl font-semibold">
        Bid List
      </h2>
      {!latest ? (
        <p className="max-w-prose">No Bids were received, so there is no Bid List.</p>
      ) : (
        <>
          {request.state === "open" && (
            <p className="mb-4 max-w-prose">
              Bidding was reopened. This version lists the Bids as of the close on {formatCalendarDate(latest.closedOn)};
              closing again prepares the next version.
              {inOwnerArea && <> Version {inOwnerArea.version} stays in the Owner Area meanwhile.</>}
            </p>
          )}
          {request.bidListAwaitsPublish && (
            <p className="mb-4 max-w-prose rounded-md bg-notice p-4 font-semibold text-notice-foreground">
              {inOwnerArea
                ? `Correction ready, not yet published. Owners see version ${inOwnerArea.version} until you publish it.`
                : "Ready, not yet published."}
            </p>
          )}
          {request.state !== "open" && latest.published && (
            <p className="mb-4 max-w-prose">
              Published to the Owner Area. It leaves the Owner Area 12 months after bidding closed, and stays here.
            </p>
          )}
          <BidListVersion list={latest} timeZone={request.timeZone} />
          {request.bidListAwaitsPublish && (
            <PublishBidListForm
              associationId={associationId}
              bidRequestId={request.id}
              bidListVersionId={latest.id}
              version={latest.version}
              correction={inOwnerArea !== undefined}
              bidSummaries={
                chapter === "718"
                  ? latest.entries.filter((entry) => needsBidSummary(entry)).map((entry) => entry.businessName)
                  : null
              }
            />
          )}
          {earlier.length > 0 && (
            <details className="mt-6">
              <summary className="cursor-pointer underline underline-offset-4">Earlier versions ({earlier.length})</summary>
              <div className="mt-4 space-y-8">
                {earlier.map((list) => (
                  <BidListVersion key={list.id} list={list} timeZone={request.timeZone} />
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </section>
  );
}

const CAUSES: Record<BidListView["cause"], string> = {
  bidding_closed: "when bidding closed",
  cancelled: "when the Bid Request was cancelled",
  bid_corrected: "after a Bid was corrected",
};

function BidListVersion({ list, timeZone }: { list: BidListView; timeZone: string }) {
  const caption = `Bid List version ${list.version}, for bidding closed ${formatCalendarDate(list.closedOn)}`;
  return (
    <div>
      <p className="mb-1">
        <strong>Version {list.version}</strong>, prepared {formatInstant(list.preparedAt, timeZone)} {CAUSES[list.cause]}.
      </p>
      <p className="mb-1">
        {list.published ? (
          <>
            Published {formatInstant(list.published.at, timeZone)} by {list.published.by}, authorised by{" "}
            {list.published.authorisingDirector}
            {list.published.bidSummaries && ", with its Bid Summaries"}.
          </>
        ) : (
          "Not published."
        )}
      </p>
      {list.correctedBid && (
        <p className="mb-3 max-w-prose text-muted-foreground">
          {list.correctedBid.businessName}&apos;s Bid, version {list.correctedBid.version}
          {list.correctedBid.reason && <>: {list.correctedBid.reason}</>}
        </p>
      )}
      {list.entries.length === 0 ? (
        <p>No Bids are listed.</p>
      ) : (
        <table className="mt-3 w-full max-w-3xl border-collapse text-left">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b-2 border-foreground/60">
              <th scope="col" className="py-2 pr-4">
                Vendor
              </th>
              <th scope="col" className="py-2 pr-4">
                Amount
              </th>
              <th scope="col" className="py-2">
                Received
              </th>
            </tr>
          </thead>
          <tbody>
            {list.entries.map((entry) => (
              <tr key={entry.candidateId} className="border-b border-border">
                <th scope="row" className="py-2 pr-4 font-semibold">
                  {entry.businessName}
                  {entry.referred && <span className="block text-sm font-normal">{REFERRAL_FEE_LINE}</span>}
                </th>
                <td className="py-2 pr-4">{describeAmount(entry.amountCents, entry.priceBasis)}</td>
                <td className="py-2">{formatCalendarDate(entry.receivedOn)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function date(value: string | null): string {
  return value ? formatCalendarDate(value) : "a date not recorded";
}
