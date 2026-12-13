import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { takesAmendments } from "@/lib/association-documents";
import { formatFileSize, formatInstant } from "@/lib/format";
import { getUnsortedFile, listAssociationDocuments } from "@/server/association-documents/queries";
import { fiscalYearMonths, fiscalYearOf } from "@/server/associations/fiscal-year";
import { getAssociationRecord } from "@/server/associations/queries";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../../../session";
import { SortUnsortedForm, type BaseChoice } from "../../forms";

type Props = { params: Promise<{ associationId: string; unsortedFileId: string }> };

export const metadata: Metadata = { title: "Sort a file" };

/**
 * Sorting one Unsorted file (D-141): the file, with a download to check it, and
 * the form that places it in one section as a new document, with its title and
 * its own date. The app never suggests where it goes. Once sorted, it leaves the
 * tray and opens as a document, ready to Publish.
 */
export default async function SortUnsortedFilePage({ params }: Props) {
  const { associationId, unsortedFileId } = await params;
  await requireManagerOf(associationId);
  const { database, clock } = peopleServices();
  const now = clock.now();
  const [unsorted, { chapter, sections, directors }, record] = await Promise.all([
    getUnsortedFile(database, associationId, unsortedFileId),
    listAssociationDocuments(database, associationId, now),
    getAssociationRecord(database, associationId),
  ]);
  if (!unsorted) notFound();
  const timeZone = record?.timeZone ?? "America/New_York";
  const startMonth = record?.fiscalYearStartMonth ?? 1;
  const currentFiscalYear = fiscalYearOf(now, startMonth, timeZone);
  const fiscalYears = Array.from({ length: 10 }, (_, index) => currentFiscalYear + 1 - index).map((year) => ({
    value: String(year),
    label: `${year} (${fiscalYearMonths(year, startMonth)})`,
  }));
  const bases: BaseChoice[] = sections
    .filter(({ info }) => takesAmendments(info.section))
    .flatMap(({ documents }) => documents.filter((document) => document.amendsDocumentId === null))
    .map((document) => ({ id: document.id, section: document.section, title: document.title }));
  const name = unsorted.file.fileName ?? "Unnamed file";

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p className="mb-4">
        <Link href={`/associations/${associationId}/documents`} prefetch={false}>
          Association documents
        </Link>
      </p>
      <h1 className="text-3xl font-semibold">Sort {name}</h1>

      <dl className="mt-6 grid max-w-3xl grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        <dt className="font-semibold">File</dt>
        <dd>
          <a href={`/associations/${associationId}/files/${unsorted.file.id}`}>{name}</a> (
          {unsorted.isPdf ? "PDF" : "not a PDF"}, {formatFileSize(unsorted.file.sizeBytes)})
        </dd>
        <dt className="font-semibold">Uploaded</dt>
        <dd>
          {formatInstant(unsorted.uploadedAt, timeZone)} by {unsorted.uploadedByName}
        </dd>
      </dl>
      <p className="mt-6 max-w-prose">
        Open the file to see what it is, then choose the one section it belongs in. It becomes a document there, with
        the title and date you give it. Until then it stays in Unsorted, where only Managers see it, and it can&apos;t be
        published.
      </p>
      {!unsorted.isPdf && (
        <p className="mt-4 max-w-prose font-semibold">
          This file isn&apos;t a PDF. Owners download PDFs only, so you&apos;ll add a PDF of it to post; this file stays
          in the Workspace as the original.
        </p>
      )}

      <section aria-labelledby="sort-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="sort-heading" className="mb-4 text-2xl font-semibold">
          Sort into a section
        </h2>
        <SortUnsortedForm
          associationId={associationId}
          chapter={chapter}
          unsortedFileId={unsorted.id}
          isPdf={unsorted.isPdf}
          bases={bases}
          directors={directors
            .filter((director) => director.departure === null)
            .map((director) => ({ id: director.id, directorName: director.directorName }))}
          fiscalYears={fiscalYears}
          currentFiscalYear={currentFiscalYear}
        />
      </section>
    </main>
  );
}
