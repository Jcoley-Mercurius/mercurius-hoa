import type { Metadata } from "next";
import Link from "next/link";

import {
  certificateKindLabel,
  describeNone,
  inCatalog,
  isDirectorCertifications,
  sectionInfo,
} from "@/lib/association-documents";
import { formatCalendarDate, formatFileSize, formatInstant } from "@/lib/format";
import { MAX_UNSORTED_FILES } from "@/server/association-documents/commands";
import {
  isClosed,
  listAssociationDocuments,
  type UnsortedFile,
  type WorkspaceDirector,
  type WorkspaceDocument,
  type WorkspaceDuty,
} from "@/server/association-documents/queries";
import type { SectionStatus } from "@/server/association-documents/section-status";
import { fiscalYearMonths, fiscalYearOf } from "@/server/associations/fiscal-year";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { getAssociationRecord } from "@/server/associations/queries";
import { localDate } from "@/server/clock/calendar";
import { peopleServices } from "@/server/people/runtime";
import { isDocumentsLine } from "@/server/reminders/documents";
import { listReminders } from "@/server/reminders/queries";
import { requireManagerOf } from "../../../session";
import { RecordReminders } from "../reminders";
import { describeStanding } from "./describe";
import {
  AddDirectorForm,
  ConfirmNoneForm,
  DutyNotDoneForm,
  PreviousWebsiteBidListForm,
  TickDutyForm,
  UploadDocumentForm,
  UploadSeveralForm,
} from "./forms";

type Props = { params: Promise<{ associationId: string }> };

export const metadata: Metadata = { title: "Association documents" };

/**
 * Association documents (D-085, D-087, D-094): the section checklist, which
 * never blocks anything; the copy-or-notice duties (D-097); the upload form;
 * and every section with its documents, amendments under their base document,
 * budgets and financial reports by fiscal year (D-098), each with where it
 * stands in the Owner Area (published, updated, removed, or a newer version
 * waiting), an insurance policy's expiry, and a flag when its posted copy failed
 * the accessibility check (D-159). Director certifications list one entry per
 * director (D-093). The retention rules section leads to the app's draft (D-090).
 * Upload several puts files in the Unsorted tray, each sorted from its own page
 * (D-141), and the documents waiting to be published can be published together
 * with one redaction confirmation (D-142). The documents and copy-or-notice
 * Reminders head the page, each naming its section, document or director (D-134).
 * Section e is made from Contracts and Bid Lists; the one document uploaded there
 * is a list of bids brought across from the previous website (D-145).
 */
export default async function AssociationDocumentsPage({ params }: Props) {
  const { associationId } = await params;
  await requireManagerOf(associationId);
  const { database, clock } = peopleServices();
  const now = clock.now();
  const [{ chapter, sections, checklist, directors, duties, unsorted, waitingToPublish }, record, reminders] = await Promise.all([
    listAssociationDocuments(database, associationId, now),
    getAssociationRecord(database, associationId),
    listReminders(database, associationId, now),
  ]);
  const timeZone = record?.timeZone ?? "America/New_York";
  const startMonth = record?.fiscalYearStartMonth ?? 1;
  const today = localDate(now, timeZone);
  const currentFiscalYear = fiscalYearOf(now, startMonth, timeZone);
  // Filed under the other chapter's catalog, before staff corrected the chapter (D-260).
  const toRefile = sections
    .filter(({ info }) => !inCatalog(info.section, chapter))
    .flatMap(({ info, documents }) => documents.map((document) => ({ document, heading: info.heading })));
  const fiscalYears = Array.from({ length: 10 }, (_, index) => currentFiscalYear + 1 - index).map((year) => ({
    value: String(year),
    label: `${year} (${fiscalYearMonths(year, startMonth)})`,
  }));

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-3xl font-semibold">Association documents</h1>
      <p className="mt-4 max-w-prose">
        The documents {chapter === "718" ? "§ 718.111(12)(g)2." : "§ 720.303(4)(b)"} requires on the website, posted in
        the Owner Area in fixed sections. Owners see every section heading, with &ldquo;Not yet posted&rdquo; when it is
        empty. Uploading doesn&apos;t publish: each document is published on its own, after you check it against the{" "}
        {chapter === "718" ? "(c)5" : "(5)(g)"} list.
      </p>
      <RecordReminders
        associationId={associationId}
        reminders={reminders.filter((reminder) => isDocumentsLine(reminder.code))}
        timeZone={timeZone}
        named
      />

      {toRefile.length > 0 && (
        <section aria-labelledby="refile-list-heading" className="mt-8 rounded-md border-2 border-problem p-4">
          <h2 id="refile-list-heading" className="text-xl font-semibold">
            Documents to re-file
          </h2>
          <p className="mt-2 mb-4 max-w-prose">
            Mercurius Staff corrected the Association&apos;s governing chapter, and{" "}
            {toRefile.length === 1 ? "this document is" : `these ${toRefile.length} documents are`} filed in a section the{" "}
            {chapter === "718" ? "condominium" : "Chapter 720"} document catalog doesn&apos;t have. Nothing was unpublished:
            owners see each published one under its old heading until you re-file it from its page.
          </p>
          <ul className="list-disc space-y-1 pl-6">
            {toRefile.map(({ document, heading }) => (
              <li key={document.id}>
                <Link href={`/associations/${associationId}/documents/${document.id}`} prefetch={false}>
                  {document.title}
                </Link>
                , filed under {heading}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="checklist-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="checklist-heading" className="mb-2 text-2xl font-semibold">
          Section checklist
        </h2>
        <p className="mb-4 max-w-prose text-muted-foreground">Where each required section stands. It never stops anything.</p>
        <table className="w-full max-w-3xl border-collapse text-left">
          <caption className="sr-only">Each required section and its status</caption>
          <thead>
            <tr className="border-b-2 border-foreground/60">
              <th scope="col" className="py-2 pr-4">
                Section
              </th>
              <th scope="col" className="py-2">
                Status
              </th>
            </tr>
          </thead>
          <tbody>
            {checklist.map((item) => (
              <tr key={item.section} className="border-b border-border">
                <th scope="row" className="py-2 pr-4 font-normal">
                  <a href={`#section-${item.section}`}>{item.heading}</a>
                </th>
                <td className={item.status.kind === "missing" || item.status.kind === "out_of_date" ? "py-2 font-semibold text-problem" : "py-2"}>
                  {describeStatus(item.status)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section aria-labelledby="duties-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="duties-heading" className="mb-2 text-2xl font-semibold">
          Copies or notice to {chapter === "718" ? "Unit Owners" : "members"}
        </h2>
        {chapter === "718" ? (
          <p className="mb-4 max-w-prose text-muted-foreground">
            Each financial report must also go to every Unit Owner, as a copy or a notice that it is available, with an
            officer&apos;s or director&apos;s affidavit as the proof (§ 718.111(13)). Posting it in the Owner Area
            doesn&apos;t count. Tick each one, with the affidavit, when it is done. It never stops anything.
          </p>
        ) : (
          <p className="mb-4 max-w-prose text-muted-foreground">
            Each amendment, adopted budget and financial report must also go to every member, as a copy or a notice that
            it is available. Posting it in the Owner Area doesn&apos;t count. Tick each one when it is done. It never stops
            anything.
          </p>
        )}
        {duties.length === 0 ? (
          <p className="text-muted-foreground">
            {chapter === "718"
              ? "None yet: one appears when you upload a financial report."
              : "None yet: they appear when you upload an amendment, a budget or a financial report."}
          </p>
        ) : (
          <DutiesTable associationId={associationId} chapter={chapter} duties={duties} today={today} timeZone={timeZone} />
        )}
      </section>

      {waitingToPublish.length > 0 && (
        <section aria-labelledby="waiting-heading" className="mt-12 border-t border-border pt-8">
          <h2 id="waiting-heading" className="mb-2 text-2xl font-semibold">
            Waiting to be published
          </h2>
          <p className="max-w-prose">
            {waitingToPublish.length === 1
              ? "1 document is uploaded but not published."
              : `${waitingToPublish.length} documents are uploaded but not published.`}{" "}
            Publish each from its own page, or{" "}
            <Link href={`/associations/${associationId}/documents/publish`} prefetch={false}>
              publish several at once
            </Link>{" "}
            with one {chapter === "718" ? "(c)5" : "(5)(g)"} confirmation.
          </p>
        </section>
      )}

      <section aria-labelledby="unsorted-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="unsorted-heading" className="mb-2 text-2xl font-semibold">
          Unsorted
        </h2>
        <p className="mb-4 max-w-prose text-muted-foreground">
          Files uploaded with Upload several, waiting to be sorted into a section. Only Managers see them, and an unsorted
          file can never be published.
        </p>
        {unsorted.length === 0 ? (
          <p className="text-muted-foreground">Nothing unsorted.</p>
        ) : (
          <UnsortedTable associationId={associationId} files={unsorted} timeZone={timeZone} />
        )}
      </section>

      <section aria-labelledby="upload-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="upload-heading" className="mb-4 text-2xl font-semibold">
          Upload a document
        </h2>
        <UploadDocumentForm
          associationId={associationId}
          chapter={chapter}
          fiscalYears={fiscalYears}
          currentFiscalYear={currentFiscalYear}
        />
      </section>

      <section aria-labelledby="upload-several-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="upload-several-heading" className="mb-2 text-2xl font-semibold">
          Upload several
        </h2>
        <p className="mb-4 max-w-prose text-muted-foreground">
          For bringing many files across at once. They go into Unsorted; then you sort each into its section, with its
          title and date, before it can be published.
        </p>
        <UploadSeveralForm associationId={associationId} maxFiles={MAX_UNSORTED_FILES} />
      </section>

      <section aria-labelledby="sections-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="sections-heading" className="mb-4 text-2xl font-semibold">
          Documents by section
        </h2>
        <p className="mb-6 max-w-prose text-muted-foreground">
          Contracts and bids ({sectionInfo("contracts_and_bids", chapter).citation}) is made by the app from{" "}
          <Link href={`/associations/${associationId}/contracts`} prefetch={false}>
            Contracts
          </Link>{" "}
          and published Bid Lists. The one document uploaded there is a list of bids brought across from the previous
          website.
        </p>
        {sections.map(({ info, documents, status, flaggedContracts }) => {
          const headingId = `section-${info.section}`;
          return (
            <section key={info.section} aria-labelledby={headingId} className="mb-10">
              <h3 id={headingId} className="text-xl font-semibold">
                {info.heading}
                {info.citation && <span className="ml-2 text-base font-normal text-muted-foreground">{info.citation}</span>}
              </h3>
              {status && <p className="mt-1">{describeStatus(status)}</p>}
              {isDirectorCertifications(info.section) ? (
                <DirectorsSection associationId={associationId} chapter={chapter} directors={directors} />
              ) : documents.length === 0 ? (
                <p className="mt-2 text-muted-foreground">No documents uploaded.</p>
              ) : (
                <table className="mt-3 w-full border-collapse text-left">
                  <caption className="sr-only">Documents in {info.heading}</caption>
                  <thead>
                    <tr className="border-b-2 border-foreground/60">
                      <th scope="col" className="py-2 pr-4">
                        Document
                      </th>
                      <th scope="col" className="py-2 pr-4">
                        Date
                      </th>
                      <th scope="col" className="py-2">
                        Owner Area
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {documents.map((document) => (
                      <tr key={document.id} className="border-b border-border align-top">
                        <th scope="row" className={document.amendsDocumentId ? "py-2 pr-4 pl-6 font-normal" : "py-2 pr-4 font-normal"}>
                          {document.amendsDocumentId && <span className="block text-sm text-muted-foreground">Amendment</span>}
                          {document.fiscalYear !== null && (
                            <span className="block text-sm text-muted-foreground">
                              {document.proposed ? "Proposed budget, " : ""}Fiscal year {document.fiscalYear}
                            </span>
                          )}
                          <Link href={`/associations/${associationId}/documents/${document.id}`} prefetch={false}>
                            {document.title}
                          </Link>
                          {document.version > 1 && <span className="text-muted-foreground"> (version {document.version})</span>}
                          {document.expiresOn && (
                            <span className="block text-sm">Expires {formatCalendarDate(document.expiresOn)}</span>
                          )}
                          {document.accessibilityWarning && (
                            <span className="block text-sm font-semibold text-problem">Accessibility warning</span>
                          )}
                        </th>
                        <td className="py-2 pr-4">{formatCalendarDate(document.documentDate)}</td>
                        <td className="py-2">{describeOwnerArea(document, timeZone)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {flaggedContracts.length > 0 && (
                <ul className="mt-3 space-y-1" aria-label={`Contracts flagged for ${info.heading}`}>
                  {flaggedContracts.map((contract) => (
                    <li key={contract.contractId}>
                      Flagged Contract:{" "}
                      <Link href={`/associations/${associationId}/contracts/${contract.contractId}`} prefetch={false}>
                        {contract.party}: {contract.subject}
                      </Link>{" "}
                      {contract.publication ? (
                        "(document published)"
                      ) : (
                        <span className="font-semibold text-problem">(document not published)</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {info.section === "contracts_and_bids" && (
                <div className="mt-4">
                  <h4 id="previous-bid-list-heading" className="text-lg font-semibold">
                    Bids received on the previous website
                  </h4>
                  <p className="mt-1 mb-4 max-w-prose">
                    A list of bids received within the past year, from the Association&apos;s previous website, goes here
                    so it doesn&apos;t lapse at cut-over ({info.citation}). It isn&apos;t a Bid List: no Bid Request,
                    Candidate or Bid is made from it. It leaves the Owner Area 12 months after bidding closed.
                  </p>
                  <PreviousWebsiteBidListForm associationId={associationId} today={today} />
                </div>
              )}
              {info.section === "retention_rules" && (
                <p className="mt-3 max-w-prose">
                  <Link href={`/associations/${associationId}/documents/retention-rules`} prefetch={false}>
                    {documents.length === 0 ? "Start from the app's draft" : "Edit the draft"}
                  </Link>{" "}
                  and record the Board&apos;s adoption of it, or upload the rules the Board adopted. Either way, the rules
                  record the day the Board adopted them and the director confirming it before they can be published.
                </p>
              )}
              {info.noneAllowed && status?.kind !== "posted" && flaggedContracts.length === 0 && (
                <ConfirmNoneForm associationId={associationId} chapter={chapter} section={info.section} heading={info.heading} />
              )}
            </section>
          );
        })}
      </section>
    </main>
  );
}

function UnsortedTable({ associationId, files, timeZone }: { associationId: string; files: UnsortedFile[]; timeZone: string }) {
  return (
    <table className="w-full border-collapse text-left">
      <caption className="sr-only">Unsorted files, oldest first</caption>
      <thead>
        <tr className="border-b-2 border-foreground/60">
          <th scope="col" className="py-2 pr-4">
            File
          </th>
          <th scope="col" className="py-2 pr-4">
            Uploaded
          </th>
          <th scope="col" className="py-2">
            <span className="sr-only">Sort</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {files.map((unsorted) => (
          <tr key={unsorted.id} className="border-b border-border align-top">
            <th scope="row" className="py-2 pr-4 font-normal">
              <a href={`/associations/${associationId}/files/${unsorted.file.id}`}>{unsorted.file.fileName ?? "Unnamed file"}</a>
              <span className="block text-sm text-muted-foreground">
                {unsorted.isPdf ? "PDF" : "Not a PDF"}, {formatFileSize(unsorted.file.sizeBytes)}
              </span>
            </th>
            <td className="py-2 pr-4">
              {formatInstant(unsorted.uploadedAt, timeZone)} by {unsorted.uploadedByName}
            </td>
            <td className="py-2">
              <Link href={`/associations/${associationId}/documents/unsorted/${unsorted.id}`} prefetch={false}>
                Sort<span className="sr-only"> {unsorted.file.fileName ?? "this file"}</span>
              </Link>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Where a document stands in the Owner Area, and whether a newer version waits to be published. */
function describeOwnerArea(document: WorkspaceDocument, timeZone: string): string {
  const { ownerArea } = document;
  const waiting = document.publication === null && ownerArea.kind !== "not_published";
  const shown = (() => {
    switch (ownerArea.kind) {
      case "not_published":
        return "Not published";
      case "shown":
        return `${ownerArea.updated ? "Updated" : "Published"} ${formatInstant(ownerArea.publishedAt, timeZone)}`;
      case "removed":
        return `Removed ${formatInstant(ownerArea.removedAt, timeZone)}`;
      case "director_left":
        return `Left the Owner Area: no longer serving from ${formatCalendarDate(ownerArea.leftOn)}`;
      case "past_year":
        return `Left the Owner Area after ${formatCalendarDate(ownerArea.lastDayShown)}: 12 months after ${
          document.section === "recordings"
            ? "the meeting"
            : document.section === "other_bid_summaries"
              ? "the bid was received"
              : "bidding closed"
        }`;
    }
  })();
  return waiting ? `${shown}. Version ${document.version} not published.` : shown;
}

function DirectorsSection({
  associationId,
  chapter,
  directors,
}: {
  associationId: string;
  chapter: GoverningChapter;
  directors: WorkspaceDirector[];
}) {
  return (
    <>
      {directors.length === 0 ? (
        <p className="mt-2 text-muted-foreground">No directors added.</p>
      ) : (
        <table className="mt-3 w-full border-collapse text-left">
          <caption className="sr-only">Each director&apos;s entry and certification</caption>
          <thead>
            <tr className="border-b-2 border-foreground/60">
              <th scope="col" className="py-2 pr-4">
                Director
              </th>
              <th scope="col" className="py-2 pr-4">
                Elected or appointed
              </th>
              <th scope="col" className="py-2">
                Certification
              </th>
            </tr>
          </thead>
          <tbody>
            {directors.map((director) => (
              <tr key={director.id} className="border-b border-border align-top">
                <th scope="row" className="py-2 pr-4 font-normal">
                  <Link href={`/associations/${associationId}/documents/directors/${director.id}`} prefetch={false}>
                    {director.directorName}
                  </Link>
                  {director.certificates.map((certificate) => (
                    <span key={certificate.id} className="block text-sm text-muted-foreground">
                      {certificateKindLabel(certificate.certificateKind!)}, {formatCalendarDate(certificate.documentDate)}:{" "}
                      {certificate.ownerArea.kind === "shown" ? "published" : "not in the Owner Area"}
                    </span>
                  ))}
                </th>
                <td className="py-2 pr-4">
                  {director.tookOfficeBy === "appointed" ? "Appointed" : "Elected"} {formatCalendarDate(director.tookOfficeOn)}
                </td>
                <td className={director.standing.kind === "pending" ? "py-2 font-semibold" : "py-2"}>
                  {describeStanding(director.standing)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h4 id="add-director-heading" className="mt-6 mb-2 text-lg font-semibold">
        Add a director
      </h4>
      <p className="mb-4 max-w-prose text-muted-foreground">
        One entry per director. Add their certificates from the entry. This doesn&apos;t change who can authorise a
        Publish: that director is always typed.
      </p>
      <AddDirectorForm associationId={associationId} chapter={chapter} />
    </>
  );
}

function DutiesTable({
  associationId,
  chapter,
  duties,
  today,
  timeZone,
}: {
  associationId: string;
  chapter: GoverningChapter;
  duties: WorkspaceDuty[];
  today: string;
  timeZone: string;
}) {
  const owners = chapter === "718" ? "Unit Owners" : "members";
  return (
    <table className="w-full border-collapse text-left">
      <caption className="sr-only">
        {chapter === "718"
          ? "Copies or notice to Unit Owners for each financial report"
          : "Copies or notice to members for each amendment, budget and financial report"}
      </caption>
      <thead>
        <tr className="border-b-2 border-foreground/60">
          <th scope="col" className="py-2 pr-4">
            Document
          </th>
          <th scope="col" className="py-2 pr-4">
            What goes to {owners}
          </th>
          <th scope="col" className="py-2">
            Done
          </th>
        </tr>
      </thead>
      <tbody>
        {duties.map((duty) => (
          <tr key={duty.documentId} className="border-b border-border align-top">
            <th scope="row" className="py-2 pr-4 font-normal">
              <Link href={`/associations/${associationId}/documents/${duty.documentId}`} prefetch={false}>
                {duty.title}
              </Link>
            </th>
            <td className="py-2 pr-4">
              {duty.description} ({duty.citation}).
              {!isClosed(duty) && (
                <span className={duty.dueOn < today ? "block font-semibold text-problem" : "block"}>
                  {duty.dueOn < today ? "Overdue: was due" : "Due"} {formatCalendarDate(duty.dueOn)}.
                </span>
              )}
            </td>
            <td className="py-2">
              {duty.done ? (
                <>
                  Done on {formatCalendarDate(duty.done.doneOn)}
                  <span className="block text-sm text-muted-foreground">
                    Ticked by {duty.done.recordedByName}, {formatInstant(duty.done.recordedAt, timeZone)}
                  </span>
                  {duty.done.affidavit && (
                    <Link
                      href={`/associations/${associationId}/documents/${duty.done.affidavit.documentId}`}
                      prefetch={false}
                      className="block"
                    >
                      Delivery affidavit
                    </Link>
                  )}
                </>
              ) : duty.notDone ? (
                <>
                  Not done: {duty.notDone.reason}
                  <span className="block text-sm text-muted-foreground">
                    Closed by {duty.notDone.recordedByName}, {formatInstant(duty.notDone.recordedAt, timeZone)}
                  </span>
                </>
              ) : (
                <>
                  {duty.needsAffidavit ? (
                    // The affidavit form is long: it has the document's page to itself (D-283).
                    <Link href={`/associations/${associationId}/documents/${duty.documentId}#duty-heading`} prefetch={false}>
                      Tick done with the delivery affidavit
                    </Link>
                  ) : (
                    <TickDutyForm associationId={associationId} documentId={duty.documentId} title={duty.title} today={today} />
                  )}
                  {duty.dueOn < today && <DutyNotDoneForm associationId={associationId} documentId={duty.documentId} title={duty.title} />}
                </>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function describeStatus(status: SectionStatus): string {
  switch (status.kind) {
    case "posted":
      return "Posted";
    case "none_as_of":
      return describeNone({ answer: status.answer, asOf: status.date, reason: status.reason });
    case "missing":
      return status.reason ? `Missing: ${status.reason}` : "Missing";
    case "out_of_date":
      return `Out of date: ${status.reason}`;
  }
}
