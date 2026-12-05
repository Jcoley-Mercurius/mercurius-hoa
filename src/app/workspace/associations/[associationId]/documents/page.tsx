import type { Metadata } from "next";
import Link from "next/link";

import { formatCalendarDate, formatInstant } from "@/lib/format";
import { listAssociationDocuments, type WorkspaceDocument } from "@/server/association-documents/queries";
import type { SectionStatus } from "@/server/association-documents/section-status";
import { getAssociationRecord } from "@/server/associations/queries";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../session";
import { ConfirmNoneForm, UploadDocumentForm } from "./forms";

type Props = { params: Promise<{ associationId: string }> };

export const metadata: Metadata = { title: "Association documents" };

/**
 * Association documents (D-085, D-087, D-094): the section checklist, which
 * never blocks anything; the upload form; and every section with its documents,
 * amendments under their base document, each with where it stands in the Owner
 * Area (published, updated, removed, or a newer version waiting), an insurance
 * policy's expiry, and a flag when its posted copy failed the accessibility
 * check (D-159).
 */
export default async function AssociationDocumentsPage({ params }: Props) {
  const { associationId } = await params;
  await requireManagerOf(associationId);
  const { database, clock } = peopleServices();
  const [{ sections, checklist }, record] = await Promise.all([
    listAssociationDocuments(database, associationId, clock.now()),
    getAssociationRecord(database, associationId),
  ]);
  const timeZone = record?.timeZone ?? "America/New_York";

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-3xl font-semibold">Association documents</h1>
      <p className="mt-4 max-w-prose">
        The documents § 720.303(4)(b) requires on the website, posted in the Owner Area in fixed sections. Owners see
        every section heading, with &ldquo;Not yet posted&rdquo; when it is empty. Uploading doesn&apos;t publish: each
        document is published on its own, after you check it against the (5)(g) list.
      </p>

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

      <section aria-labelledby="upload-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="upload-heading" className="mb-4 text-2xl font-semibold">
          Upload a document
        </h2>
        <UploadDocumentForm associationId={associationId} />
      </section>

      <section aria-labelledby="sections-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="sections-heading" className="mb-4 text-2xl font-semibold">
          Documents by section
        </h2>
        <p className="mb-6 max-w-prose text-muted-foreground">
          Contracts and bids (§ 720.303(4)(b)1.e) is made by the app from published Bid Lists, so nothing is uploaded
          there.
        </p>
        {sections.map(({ info, documents, status }) => {
          const headingId = `section-${info.section}`;
          return (
            <section key={info.section} aria-labelledby={headingId} className="mb-10">
              <h3 id={headingId} className="text-xl font-semibold">
                {info.heading}
                {info.citation && <span className="ml-2 text-base font-normal text-muted-foreground">{info.citation}</span>}
              </h3>
              {status && <p className="mt-1">{describeStatus(status)}</p>}
              {documents.length === 0 ? (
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
              {info.noneAllowed && status?.kind !== "posted" && (
                <ConfirmNoneForm associationId={associationId} section={info.section} heading={info.heading} />
              )}
            </section>
          );
        })}
      </section>
    </main>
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
    }
  })();
  return waiting ? `${shown}. Version ${document.version} not published.` : shown;
}

function describeStatus(status: SectionStatus): string {
  switch (status.kind) {
    case "posted":
      return "Posted";
    case "none_as_of":
      return `None as of ${formatCalendarDate(status.date)}`;
    case "missing":
      return "Missing";
    case "out_of_date":
      return `Out of date: ${status.reason}`;
  }
}
