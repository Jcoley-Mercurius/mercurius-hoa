import type { Metadata } from "next";
import Link from "next/link";

import { certificateKindLabel, sectionInfo } from "@/lib/association-documents";
import { listAssociationDocuments, type WorkspaceDocument } from "@/server/association-documents/queries";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { getAssociationRecord } from "@/server/associations/queries";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../../session";
import { PublishBatchForm, type BatchDocument } from "../forms";

type Props = { params: Promise<{ associationId: string }> };

export const metadata: Metadata = { title: "Publish several documents" };

/**
 * Batch Publish (D-142): every document waiting to be published, by title and
 * section, each ticked until the Manager unticks it. One redaction confirmation and
 * one authorising director cover the ticked ones, and each is recorded and
 * audited on its own (§ 720.303(4)(b)4). Unsorted files are never listed: they
 * aren't documents until sorted (D-141).
 */
export default async function PublishSeveralPage({ params }: Props) {
  const { associationId } = await params;
  await requireManagerOf(associationId);
  const { database, clock } = peopleServices();
  const [{ chapter, waitingToPublish, sections, directors, unsorted }, record] = await Promise.all([
    listAssociationDocuments(database, associationId, clock.now()),
    getAssociationRecord(database, associationId),
  ]);
  const titles = new Map(sections.flatMap((section) => section.documents).map((document) => [document.id, document.title]));
  const directorNames = new Map(directors.map((director) => [director.id, director.directorName]));
  const documents = waitingToPublish.map(
    (document): BatchDocument => ({
      id: document.id,
      title: document.title,
      where: describeWhere(document, titles, directorNames, chapter),
      versionNote:
        document.ownerArea.kind === "shown"
          ? `Version ${document.version}: owners see version ${document.ownerArea.version} until it is published, then only this one, marked “Updated”.`
          : document.ownerArea.kind === "removed"
            ? `Version ${document.version}: publishing it puts the document back in the Owner Area, marked “Updated”.`
            : null,
      accessibilityWarning: document.accessibilityWarning !== null,
    }),
  );
  const status = record?.siteStatus ?? "not_launched";

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p className="mb-4">
        <Link href={`/associations/${associationId}/documents`} prefetch={false}>
          Association documents
        </Link>
      </p>
      <h1 id="batch-heading" className="text-3xl font-semibold">
        Publish several documents
      </h1>
      <p className="mt-4 max-w-prose">
        One {chapter === "718" ? "(c)5" : "(5)(g)"} confirmation covers every document you leave ticked. Check each one&apos;s posted copy first. The
        confirmation, you as publisher and the authorising director are recorded with each document, never shown to
        owners.
      </p>
      {unsorted.length > 0 && (
        <p className="mt-4 max-w-prose">
          {unsorted.length === 1 ? "1 file is" : `${unsorted.length} files are`} still in Unsorted. An unsorted file
          can&apos;t be published: sort it into its section first.
        </p>
      )}
      <div className="mt-8">
        {status !== "live" ? (
          <p className="max-w-prose font-semibold">
            {status === "offline"
              ? "The Public Site is offline, so nothing can be published."
              : "The Public Site hasn't launched yet, so nothing can be published. Documents wait here until it does."}
          </p>
        ) : documents.length === 0 ? (
          <p>Nothing is waiting to be published.</p>
        ) : (
          <PublishBatchForm associationId={associationId} chapter={chapter} documents={documents} />
        )}
      </div>
    </main>
  );
}

/** A document's section and what places it there, as one line. */
function describeWhere(
  document: WorkspaceDocument,
  titles: Map<string, string>,
  directors: Map<string, string>,
  chapter: GoverningChapter,
): string {
  const { heading, citation } = sectionInfo(document.section, chapter);
  const section = citation ? `${heading} (${citation})` : heading;
  if (document.amendsDocumentId) {
    const base = titles.get(document.amendsDocumentId);
    return `${section}: amendment${base ? ` to ${base}` : ""}`;
  }
  if (document.fiscalYear !== null) {
    return `${section}: ${document.proposed ? "proposed budget, " : ""}fiscal year ${document.fiscalYear}`;
  }
  if (document.directorEntryId) {
    return `${section}: ${directors.get(document.directorEntryId) ?? "director"}, ${certificateKindLabel(document.certificateKind!).toLowerCase()}`;
  }
  return section;
}
