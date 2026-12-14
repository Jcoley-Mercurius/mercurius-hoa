import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  certificateKindLabel,
  hasExpiry,
  refileSectionsFor,
  sectionInfo,
  takesAmendments,
} from "@/lib/association-documents";
import { formatCalendarDate, formatFileSize, formatInstant } from "@/lib/format";
import {
  getAssociationDocumentDetail,
  type WorkspaceDocument,
  type WorkspaceDocumentFile,
  type WorkspaceDocumentVersion,
} from "@/server/association-documents/queries";
import { isExpired } from "@/server/association-documents/section-status";
import { fiscalYearMonths } from "@/server/associations/fiscal-year";
import { getAssociationRecord } from "@/server/associations/queries";
import { localDate } from "@/server/clock/calendar";
import { peopleServices } from "@/server/people/runtime";
import { listReminders } from "@/server/reminders/queries";
import { remindersOn } from "@/server/reminders/reminders";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { describeDisposal } from "@/server/retention/disposal-dates";
import { requireManagerOf } from "../../../../session";
import { RecordReminders } from "../../reminders";
import {
  AddAmendmentForm,
  DutyNotDoneForm,
  PublishDocumentForm,
  RefileDocumentForm,
  RemoveFromOwnerAreaForm,
  ReplaceDocumentForm,
  TickDutyForm,
} from "../forms";

type Props = {
  params: Promise<{ associationId: string; documentId: string }>;
  searchParams: Promise<{ added?: string; replaced?: string; sorted?: string; refiled?: string }>;
};

export const metadata: Metadata = { title: "Association document" };

/**
 * One Association document: its section, date and files, an insurance policy's
 * expiry, the accessibility warning on its posted copy if any (D-159), and where
 * it stands in the Owner Area, with the Publish form, with the (5)(g) checklist
 * and the authorising director (D-088), or Remove from Owner Area. Then its
 * copy-or-notice duty, if it has one (D-097), Replace, Add amendment for a base
 * document in a–c, and every earlier version with its publication and removal
 * records (D-010, D-087). A budget or financial report shows its fiscal year
 * (D-098); a director certificate, its director (D-093); the retention rules,
 * the Board's adoption (D-090). Each version shows its earliest lawful disposal
 * date, for information only (D-089). Its open Reminders head the page: a policy
 * expiring, or its copy-or-notice duty (D-134).
 */
export default async function AssociationDocumentPage({ params, searchParams }: Props) {
  const { associationId, documentId } = await params;
  const { added, replaced, sorted, refiled } = await searchParams;
  await requireManagerOf(associationId);
  const { database, clock } = peopleServices();
  const now = clock.now();
  const [detail, record, reminders] = await Promise.all([
    getAssociationDocumentDetail(database, associationId, documentId, now),
    getAssociationRecord(database, associationId),
    listReminders(database, associationId, now),
  ]);
  if (!detail) notFound();
  const { document, base, amendments, director, duty } = detail;
  const timeZone = record?.timeZone ?? "America/New_York";
  const today = localDate(now, timeZone);
  const chapter = record?.governingChapter ?? "720";
  const section = sectionInfo(document.section, chapter);
  // Filed under the other chapter's catalog, before staff corrected the chapter (D-260).
  const refileSections = refileSectionsFor(document, chapter);
  const documentLink = (id: string) => `/associations/${associationId}/documents/${id}`;
  const fileLink = (file: WorkspaceDocumentFile) => `/associations/${associationId}/files/${file.id}`;
  const { ownerArea } = document;
  const latestUnpublished = document.publication === null;

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p className="mb-4">
        <Link href={`/associations/${associationId}/documents`} prefetch={false}>
          Association documents
        </Link>
      </p>
      <h1 className="text-3xl font-semibold">{document.title}</h1>
      <RecordReminders
        associationId={associationId}
        reminders={remindersOn(reminders, { kind: "association_document", id: document.id })}
        timeZone={timeZone}
      />
      {added && latestUnpublished && (
        <p role="status" className="mt-4 font-semibold text-success">
          Document uploaded. It isn&apos;t in the Owner Area until you publish it below.
        </p>
      )}
      {sorted && latestUnpublished && (
        <p role="status" className="mt-4 font-semibold text-success">
          Sorted from Unsorted. It isn&apos;t in the Owner Area until you publish it below.
        </p>
      )}
      {refiled && (
        <p role="status" className="mt-4 font-semibold text-success">
          Re-filed under {section.heading}. Its versions and publish records are unchanged.
        </p>
      )}
      {refileSections.length > 0 && (
        <section aria-labelledby="refile-heading" className="mt-8 rounded-md border-2 border-problem p-4">
          <h2 id="refile-heading" className="text-xl font-semibold">
            Re-file this document
          </h2>
          <p className="mt-2 mb-4 max-w-prose">
            It is filed under {section.heading}, which the{" "}
            {chapter === "718" ? "condominium" : "Chapter 720"} document catalog doesn&apos;t have: Mercurius Staff
            corrected the Association&apos;s governing chapter after it was filed.{" "}
            {ownerArea.kind === "shown"
              ? "Owners still see it under that heading, after the catalog's sections, until you choose the section it belongs in now."
              : "Choose the section it belongs in now."}
          </p>
          <RefileDocumentForm
            associationId={associationId}
            documentId={document.id}
            sections={refileSections.map((info) => ({ value: info.section, label: info.heading }))}
          />
        </section>
      )}
      {replaced && latestUnpublished && (
        <p role="status" className="mt-4 font-semibold text-success">
          Version {replaced} uploaded. Owners don&apos;t see it until you publish it below.
        </p>
      )}

      <dl className="mt-6 grid max-w-3xl grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        <dt className="font-semibold">Section</dt>
        <dd>
          {section.heading}
          {section.citation && ` (${section.citation})`}
        </dd>
        {document.fiscalYear !== null && (
          <>
            <dt className="font-semibold">Fiscal year</dt>
            <dd>
              {document.fiscalYear} ({fiscalYearMonths(document.fiscalYear, record?.fiscalYearStartMonth ?? 1)})
              {document.proposed && ": proposed budget, not yet adopted. Owners see it as “Proposed” until the adopted budget for this year is published."}
            </dd>
          </>
        )}
        {director && (
          <>
            <dt className="font-semibold">Director</dt>
            <dd>
              <Link href={`/associations/${associationId}/documents/directors/${director.id}`} prefetch={false}>
                {director.directorName}
              </Link>
              {director.departure && `, no longer serving from ${formatCalendarDate(director.departure.leftOn)}`}
            </dd>
            <dt className="font-semibold">Certificate</dt>
            <dd>{certificateKindLabel(document.certificateKind!)}</dd>
          </>
        )}
        {base && (
          <>
            <dt className="font-semibold">Amends</dt>
            <dd>
              <Link href={documentLink(base.id)} prefetch={false}>
                {base.title}
              </Link>
            </dd>
          </>
        )}
        <dt className="font-semibold">
          {director ? "Completion date" : document.adoptionDirector ? "Adopted by the Board" : "Document date"}
        </dt>
        <dd>{formatCalendarDate(document.documentDate)}</dd>
        {document.adoptionDirector && (
          <>
            <dt className="font-semibold">Adoption confirmed by</dt>
            <dd>
              {document.adoptionDirector}
              {document.madeFromDraft && ". The app made the posted copy from the saved draft."}
            </dd>
          </>
        )}
        {document.expiresOn && (
          <>
            <dt className="font-semibold">Expires</dt>
            <dd className={isExpired(document.expiresOn, today) ? "font-semibold text-problem" : undefined}>
              {formatCalendarDate(document.expiresOn)}
              {isExpired(document.expiresOn, today) && ": expired. Replace it with the renewed policy."}
            </dd>
          </>
        )}
        <dt className="font-semibold">Version</dt>
        <dd>{document.version}</dd>
        <dt className="font-semibold">{document.madeFromDraft ? "Made" : "Uploaded"}</dt>
        <dd>
          {formatInstant(document.addedAt, timeZone)} by {document.addedByName}
        </dd>
        <dt className="font-semibold">Earliest disposal</dt>
        <dd>
          {describeDisposal(document.disposal, today)}. For information only: nothing is deleted.
        </dd>
      </dl>

      <section aria-labelledby="files-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="files-heading" className="mb-4 text-2xl font-semibold">
          Files
        </h2>
        <ul className="list-disc space-y-2 pl-6">
          <li>
            {document.postedCopy ? (
              <>
                <a href={fileLink(document.postedCopy)}>Posted copy</a> (
                {document.postedCopy.contentType === "application/pdf" ? "PDF" : (document.postedCopy.fileName ?? "file")},{" "}
                {formatFileSize(document.postedCopy.sizeBytes)}): what owners download once it is published.
              </>
            ) : (
              <>
                Posted as a link:{" "}
                <a href={document.postedLink!} className="break-all" rel="noopener noreferrer">
                  {document.postedLink}
                </a>
                . Owners follow it once it is published.
              </>
            )}
          </li>
          <li>
            {document.original ? (
              <>
                <a href={fileLink(document.original)}>Original</a>
                {document.original.fileName && ` (${document.original.fileName}, ${formatFileSize(document.original.sizeBytes)})`}:
                the Official Record, kept in the Workspace and never posted.
              </>
            ) : (
              "No separate original: the posted copy is the document as the Association holds it."
            )}
          </li>
        </ul>
        {document.accessibilityWarning && (
          <div className="mt-6 max-w-prose rounded-md border-2 border-problem bg-problem-background p-4">
            <h3 className="font-semibold text-problem">Accessibility warning</h3>
            <p className="mt-1">{document.accessibilityWarning}</p>
            <p className="mt-2 text-muted-foreground">
              It doesn&apos;t stop you publishing, and owners never see this warning.
            </p>
          </div>
        )}
      </section>

      <section aria-labelledby="owner-area-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="owner-area-heading" className="mb-4 text-2xl font-semibold">
          Owner Area
        </h2>
        <OwnerAreaSummary document={document} timeZone={timeZone} chapter={chapter} />
        {ownerArea.kind === "director_left" || director?.departure ? (
          <p className="mt-4 max-w-prose">
            {director?.directorName} is no longer serving, so this certificate isn&apos;t posted. It stays here.
          </p>
        ) : latestUnpublished && ownerArea.kind !== "removed" ? (
          <div className="mt-6">
            <p className="mb-6 max-w-prose">
              {ownerArea.kind === "shown"
                ? `Version ${document.version} isn't published. Owners still see version ${ownerArea.version} until you publish it; then they see only version ${document.version}, marked “Updated” with today's date.`
                : `Not published. Owners will see it under ${section.heading}, with its title, its date, “Posted” with today's date and ${document.postedLink ? "the link to the recording" : "a download of the posted copy"}.`}
            </p>
            <PublishDocumentForm associationId={associationId} documentId={document.id} chapter={chapter} />
          </div>
        ) : latestUnpublished ? (
          <div className="mt-6">
            <p className="mb-6 max-w-prose">
              Version {document.version} isn&apos;t published. Publishing it puts the document back in the Owner Area,
              marked &ldquo;Updated&rdquo;.
            </p>
            <PublishDocumentForm associationId={associationId} documentId={document.id} chapter={chapter} />
          </div>
        ) : ownerArea.kind === "removed" ? (
          <p className="mt-4 max-w-prose">To post it again, replace it with a new version below and publish that.</p>
        ) : null}
        {ownerArea.kind === "shown" && (
          <section aria-labelledby="remove-heading" className="mt-8">
            <h3 id="remove-heading" className="mb-2 text-xl font-semibold">
              Remove from the Owner Area
            </h3>
            <p className="mb-4 max-w-prose text-muted-foreground">
              Owners stop seeing it. Nothing is deleted: the document and every version stay here, with your reason.
            </p>
            <RemoveFromOwnerAreaForm associationId={associationId} documentId={document.id} />
          </section>
        )}
      </section>

      {duty && (
        <section aria-labelledby="duty-heading" className="mt-12 border-t border-border pt-8">
          <h2 id="duty-heading" className="mb-2 text-2xl font-semibold">
            Copies or notice to {chapter === "718" ? "Unit Owners" : "members"}
          </h2>
          <p className="mb-4 max-w-prose">
            {duty.description} ({duty.citation}). Posting it in the Owner Area doesn&apos;t count: the copies or notice go
            to each {chapter === "718" ? "Unit Owner" : "member"}.
          </p>
          {duty.done ? (
            <p className="font-semibold">
              Done on {formatCalendarDate(duty.done.doneOn)}, ticked by {duty.done.recordedByName}{" "}
              {formatInstant(duty.done.recordedAt, timeZone)}.
              {duty.done.affidavit && (
                <>
                  {" "}
                  Delivery affidavit: <Link href={documentLink(duty.done.affidavit.documentId)}>{duty.done.affidavit.title}</Link>.
                </>
              )}
            </p>
          ) : duty.notDone ? (
            <p className="font-semibold">
              Not done: {duty.notDone.reason} Closed by {duty.notDone.recordedByName}{" "}
              {formatInstant(duty.notDone.recordedAt, timeZone)}.
            </p>
          ) : (
            <>
              <p className={duty.dueOn < today ? "mb-4 font-semibold text-problem" : "mb-4"}>
                {duty.dueOn < today ? "Overdue: was due" : "Due"} {formatCalendarDate(duty.dueOn)}.
              </p>
              <TickDutyForm
                associationId={associationId}
                documentId={document.id}
                title={document.title}
                today={today}
                affidavit={
                  duty.needsAffidavit
                    ? { chapter, live: record?.siteStatus === "live", authorisingDirector: null }
                    : null
                }
              />
              {duty.dueOn < today && <DutyNotDoneForm associationId={associationId} documentId={document.id} title={document.title} />}
            </>
          )}
        </section>
      )}

      <section aria-labelledby="replace-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="replace-heading" className="mb-2 text-2xl font-semibold">
          Replace
        </h2>
        <p className="mb-6 max-w-prose text-muted-foreground">
          Upload a new version: for a wrong file, a restated document, new rules or a renewed policy. Owners see only the
          current version; every earlier one stays here.
        </p>
        {document.section === "retention_rules" && (
          <p className="mb-6 max-w-prose">
            New rules the Board adopts are a new version, recorded with the day it adopted them. Upload the adopted
            rules here, or{" "}
            <Link href={`/associations/${associationId}/documents/retention-rules`} prefetch={false}>
              edit the draft and record its adoption
            </Link>
            .
          </p>
        )}
        <ReplaceDocumentForm
          associationId={associationId}
          documentId={document.id}
          title={document.title}
          policy={hasExpiry(document.section)}
          adoption={document.section === "retention_rules"}
          fixed={document.biddingClosedOn !== null}
          recording={document.section === "recordings" || document.noticeId !== null}
        />
      </section>

      {takesAmendments(document.section) && !base && (
        <section aria-labelledby="amendments-heading" className="mt-12 border-t border-border pt-8">
          <h2 id="amendments-heading" className="mb-4 text-2xl font-semibold">
            Amendments
          </h2>
          {amendments.length === 0 ? (
            <p className="text-muted-foreground">No amendments added.</p>
          ) : (
            <ul className="list-disc space-y-2 pl-6">
              {amendments.map((amendment) => (
                <li key={amendment.id}>
                  <Link href={documentLink(amendment.id)} prefetch={false}>
                    {amendment.title}
                  </Link>
                  , dated {formatCalendarDate(amendment.documentDate)}.{" "}
                  {amendment.ownerArea.kind === "shown"
                    ? "In the Owner Area."
                    : amendment.ownerArea.kind === "removed"
                      ? "Removed from the Owner Area."
                      : "Not published."}
                </li>
              ))}
            </ul>
          )}
          <h3 id="amendment-heading" className="mt-8 mb-2 text-xl font-semibold">
            Add amendment
          </h3>
          <p className="mb-6 max-w-prose text-muted-foreground">
            Each amendment is a document of its own, listed under {document.title} in date order. Owners see every one
            that is published.
          </p>
          <AddAmendmentForm associationId={associationId} baseDocumentId={document.id} />
        </section>
      )}

      {document.versions.length > 1 && (
        <section aria-labelledby="versions-heading" className="mt-12 border-t border-border pt-8">
          <h2 id="versions-heading" className="mb-2 text-2xl font-semibold">
            Every version
          </h2>
          <p className="mb-4 max-w-prose text-muted-foreground">
            Each is kept as an Official Record. Owners see only the current one. Disposal dates are for information
            only: nothing is deleted.
          </p>
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">Every version of {document.title}, newest first</caption>
            <thead>
              <tr className="border-b-2 border-foreground/60">
                <th scope="col" className="py-2 pr-4">
                  Version
                </th>
                <th scope="col" className="py-2 pr-4">
                  Uploaded
                </th>
                <th scope="col" className="py-2 pr-4">
                  Owner Area
                </th>
                <th scope="col" className="py-2">
                  Earliest disposal
                </th>
              </tr>
            </thead>
            <tbody>
              {document.versions.map((version) => (
                <tr key={version.id} className="border-b border-border align-top">
                  <th scope="row" className="py-2 pr-4 font-normal">
                    <span className="font-semibold">Version {version.version}</span>: {version.title},{" "}
                    {version.adoptionDirector ? "adopted by the Board" : "dated"} {formatCalendarDate(version.documentDate)}
                    {version.adoptionDirector && `, confirmed by ${version.adoptionDirector}`}
                    {version.expiresOn && `, expires ${formatCalendarDate(version.expiresOn)}`}.{" "}
                    {version.postedCopy ? <a href={fileLink(version.postedCopy)}>Posted copy</a> : "Posted as a link"}
                    {version.original && (
                      <>
                        {" "}
                        and <a href={fileLink(version.original)}>original</a>
                      </>
                    )}
                    .
                  </th>
                  <td className="py-2 pr-4">
                    {formatInstant(version.addedAt, timeZone)} by {version.addedByName}
                  </td>
                  <td className="py-2 pr-4">
                    <VersionHistory version={version} timeZone={timeZone} />
                  </td>
                  <td className="py-2">{describeDisposal(version.disposal, today)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </main>
  );
}

function OwnerAreaSummary({
  document,
  timeZone,
  chapter,
}: {
  document: WorkspaceDocument;
  timeZone: string;
  chapter: GoverningChapter;
}) {
  const { ownerArea } = document;
  if (ownerArea.kind === "not_published") return null;
  const version = document.versions.find((candidate) => candidate.version === ownerArea.version)!;
  const publication = version.publication!;
  const published = (
    <>
      Version {version.version} was published {formatInstant(publication.publishedAt, timeZone)} by{" "}
      {publication.publisherName}, authorised by {publication.authorisingDirector}, after confirming the posted copy
      against each item of the {chapter === "718" ? "(c)5" : "(5)(g)"} checklist.
    </>
  );
  if (ownerArea.kind === "director_left") {
    return (
      <>
        <p className="font-semibold">Left the Owner Area: the director is no longer serving.</p>
        <p className="mt-2 max-w-prose">{published} Owners no longer see it.</p>
      </>
    );
  }
  if (ownerArea.kind === "past_year") {
    return (
      <>
        <p className="font-semibold">Left the Owner Area after {formatCalendarDate(ownerArea.lastDayShown)}.</p>
        <p className="mt-2 max-w-prose">
          {published}{" "}
          {document.section === "recordings"
            ? "A meeting's recording is posted for the 12 months after the meeting (§ 718.111(12)(g)2.f, a working reading, L-40)"
            : document.section === "other_bid_summaries"
            ? "A summary of a bid is posted for 12 months after the bid was received (§ 718.111(12)(g)2.g)"
            : `A list of bids is posted for 12 months after bidding closed (${sectionInfo("contracts_and_bids", chapter).citation})`}
          , so owners no longer see it. It stays here.
        </p>
      </>
    );
  }
  if (ownerArea.kind === "removed") {
    return (
      <>
        <p className="font-semibold">Removed from the Owner Area.</p>
        <p className="mt-2 max-w-prose">
          {published} {ownerArea.removedByName} removed it {formatInstant(ownerArea.removedAt, timeZone)}:{" "}
          &ldquo;{ownerArea.reason}&rdquo;. Owners no longer see it.
        </p>
      </>
    );
  }
  return (
    <>
      <p className="font-semibold">
        {ownerArea.updated
          ? `In the Owner Area, marked “Updated”: version ${ownerArea.version}.`
          : "Published to the Owner Area."}
      </p>
      <p className="mt-2 max-w-prose">
        {published} Owners see the title, the document date, &ldquo;{ownerArea.updated ? "Updated" : "Posted"}&rdquo; with
        the date and the download; never who published or authorised it.
      </p>
    </>
  );
}

function VersionHistory({ version, timeZone }: { version: WorkspaceDocumentVersion; timeZone: string }) {
  if (!version.publication) return <>Never published</>;
  return (
    <>
      Published {formatInstant(version.publication.publishedAt, timeZone)} by {version.publication.publisherName},
      authorised by {version.publication.authorisingDirector}.
      {version.removal && (
        <>
          {" "}
          Removed {formatInstant(version.removal.removedAt, timeZone)} by {version.removal.removedByName}: &ldquo;
          {version.removal.reason}&rdquo;.
        </>
      )}
    </>
  );
}
