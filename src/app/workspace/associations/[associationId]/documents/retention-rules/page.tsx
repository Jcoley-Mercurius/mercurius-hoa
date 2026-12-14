import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { formatCalendarDate, formatInstant } from "@/lib/format";
import { getRetentionRulesWorkspace } from "@/server/association-documents/queries";
import { getAssociationRecord } from "@/server/associations/queries";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf, wordsOf } from "../../../../session";
import { AdoptRetentionDraftForm, RetentionDraftForm } from "../forms";

type Props = { params: Promise<{ associationId: string }> };

export const metadata: Metadata = { title: "Records retention rules" };

/**
 * The records retention rules draft (D-090; § 720.303(4)(c)). The app offers a
 * draft built from § 720.303(4)(a), a starting point for the Board and its
 * counsel. The Manager edits and saves it, then, once the Board has adopted it,
 * records the day it did and the typed director confirming it. The app makes
 * the rules from the saved draft, ready to Publish on the document's page. Only a
 * Chapter 720 Association has the section; for a condominium the page isn't found.
 */
export default async function RetentionRulesPage({ params }: Props) {
  const { associationId } = await params;
  await requireManagerOf(associationId);
  const { database, clock } = peopleServices();
  const [workspace, record] = await Promise.all([
    getRetentionRulesWorkspace(database, associationId, clock.now()),
    getAssociationRecord(database, associationId),
  ]);
  // A condominium has no retention rules section (§ 718.111(12)(g)2.).
  if (!workspace) notFound();
  const { savedDraft, appDraft, rules } = workspace;
  const timeZone = record?.timeZone ?? "America/New_York";
  const words = await wordsOf(associationId);

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p className="mb-4">
        <Link href={`/associations/${associationId}/documents`} prefetch={false}>
          Association documents
        </Link>
      </p>
      <h1 className="text-3xl font-semibold">Records retention rules</h1>
      <p className="mt-4 max-w-prose">
        The Association must adopt written rules for keeping its official records and make them available to{" "}
        {words.parcelOwners.toLowerCase()} on its website (§ 720.303(4)(c)). Owners see them under Records retention rules in the Owner Area.
      </p>
      <div className="mt-6 max-w-prose rounded-md border-2 border-border p-4">
        <h2 className="font-semibold">A starting point, not legal advice</h2>
        <p className="mt-1">
          The app&apos;s draft is a working reading of § 720.303(4)(a): the records it lists, kept 7 years from when they
          stop being current, or longer when the governing documents require it, and Bids kept 1 year from the close of
          bidding. The Board and its counsel decide what the rules say. Edit the draft to match the governing documents
          before the Board adopts it.
        </p>
      </div>

      {rules && (
        <p className="mt-6 max-w-prose">
          Current rules:{" "}
          <Link href={`/associations/${associationId}/documents/${rules.id}`} prefetch={false}>
            {rules.title}
          </Link>
          , version {rules.version}, adopted by the Board {formatCalendarDate(rules.documentDate)}.
        </p>
      )}

      <section aria-labelledby="draft-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="draft-heading" className="mb-2 text-2xl font-semibold">
          Draft
        </h2>
        <p className="mb-6 max-w-prose text-muted-foreground">
          {savedDraft
            ? `Saved ${formatInstant(savedDraft.savedAt, timeZone)} by ${savedDraft.savedByName}. Every saved draft is kept.`
            : "The app's draft, not saved yet. Edit it as the Board wants, then save it."}
        </p>
        <RetentionDraftForm associationId={associationId} body={savedDraft?.body ?? appDraft} />
        {savedDraft && (
          <details className="mt-6 max-w-prose">
            <summary className="cursor-pointer">The app&apos;s starting draft</summary>
            <p className="mt-2 text-muted-foreground">To start again from it, copy it into the draft above and save.</p>
            <div className="mt-2 space-y-3 whitespace-pre-line">{appDraft}</div>
          </details>
        )}
      </section>

      <section aria-labelledby="adopt-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="adopt-heading" className="mb-2 text-2xl font-semibold">
          Record the Board&apos;s adoption
        </h2>
        {savedDraft ? (
          <>
            <p className="mb-6 max-w-prose text-muted-foreground">
              Once the Board has adopted the saved draft, record the day it did and the director confirming it. The app
              makes the rules from the saved draft as a PDF, ending with the day the Board adopted them.{" "}
              {rules
                ? `They become version ${rules.version + 1} of the rules; owners keep seeing the current version until you publish it.`
                : "They can't be published until the adoption is recorded."}
            </p>
            <AdoptRetentionDraftForm associationId={associationId} draftId={savedDraft.id} />
          </>
        ) : (
          <p className="max-w-prose text-muted-foreground">
            Save the draft first. Once the Board has adopted it, record the day it did here.
          </p>
        )}
      </section>
    </main>
  );
}
