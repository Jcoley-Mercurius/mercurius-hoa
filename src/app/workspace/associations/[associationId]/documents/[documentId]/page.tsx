import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { sectionInfo } from "@/lib/association-documents";
import { formatCalendarDate, formatFileSize, formatInstant } from "@/lib/format";
import { getAssociationDocument, type WorkspaceDocumentFile } from "@/server/association-documents/queries";
import { getAssociationRecord } from "@/server/associations/queries";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../../session";
import { PublishDocumentForm } from "../forms";

type Props = {
  params: Promise<{ associationId: string; documentId: string }>;
  searchParams: Promise<{ added?: string }>;
};

export const metadata: Metadata = { title: "Association document" };

/**
 * One Association document: its section, date and files, the accessibility
 * warning on its posted copy if any (D-159), and either its Publish form, with
 * the (5)(g) checklist and the authorising director (D-088), or the record of
 * its Publish (D-010).
 */
export default async function AssociationDocumentPage({ params, searchParams }: Props) {
  const { associationId, documentId } = await params;
  const { added } = await searchParams;
  await requireManagerOf(associationId);
  const { database } = peopleServices();
  const [document, record] = await Promise.all([
    getAssociationDocument(database, associationId, documentId),
    getAssociationRecord(database, associationId),
  ]);
  if (!document) notFound();
  const timeZone = record?.timeZone ?? "America/New_York";
  const section = sectionInfo(document.section);
  const fileLink = (file: WorkspaceDocumentFile) => `/associations/${associationId}/files/${file.id}`;

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p className="mb-4">
        <Link href={`/associations/${associationId}/documents`} prefetch={false}>
          Association documents
        </Link>
      </p>
      <h1 className="text-3xl font-semibold">{document.title}</h1>
      {added && !document.publication && (
        <p role="status" className="mt-4 font-semibold text-success">
          Document uploaded. It isn&apos;t in the Owner Area until you publish it below.
        </p>
      )}

      <dl className="mt-6 grid max-w-3xl grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        <dt className="font-semibold">Section</dt>
        <dd>
          {section.heading}
          {section.citation && ` (${section.citation})`}
        </dd>
        <dt className="font-semibold">Document date</dt>
        <dd>{formatCalendarDate(document.documentDate)}</dd>
        <dt className="font-semibold">Uploaded</dt>
        <dd>
          {formatInstant(document.addedAt, timeZone)} by {document.addedByName}
        </dd>
      </dl>

      <section aria-labelledby="files-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="files-heading" className="mb-4 text-2xl font-semibold">
          Files
        </h2>
        <ul className="list-disc space-y-2 pl-6">
          <li>
            <a href={fileLink(document.postedCopy)}>Posted copy</a> (PDF, {formatFileSize(document.postedCopy.sizeBytes)}): what
            owners download once it is published.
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
        {document.publication ? (
          <>
            <p className="font-semibold">Published to the Owner Area.</p>
            <p className="mt-2">
              Published {formatInstant(document.publication.publishedAt, timeZone)} by {document.publication.publisherName},
              authorised by {document.publication.authorisingDirector}, after confirming the posted copy against each item
              of the (5)(g) checklist. Owners see the title, the document date, &ldquo;Posted&rdquo; with the date, and the
              download; never who published or authorised it.
            </p>
          </>
        ) : (
          <>
            <p className="mb-6 max-w-prose">
              Not published. Owners will see it under {section.heading}, with its title, its date, &ldquo;Posted&rdquo;
              with today&apos;s date and a download of the posted copy.
            </p>
            <PublishDocumentForm associationId={associationId} documentId={document.id} />
          </>
        )}
      </section>
    </main>
  );
}
