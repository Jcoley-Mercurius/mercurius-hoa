import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { describeCompetitiveBidsFigure } from "@/lib/bid-requests";
import { competitiveBidsFigureNow } from "@/server/bid-requests/queries";
import { rebidDraft } from "@/server/contracts/queries";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../../../session";
import { RebidForm } from "../../forms";

type Props = { params: Promise<{ associationId: string; contractId: string }> };

export const metadata: Metadata = { title: "Re-bid a Contract" };

/**
 * Re-bid a Contract (D-049, D-051): a new Bid Request, linked to the Contract,
 * starting from its subject and end date, with the Contract's party added as
 * the Incumbent. The Manager confirms the scope and writes the Scope Lines.
 */
export default async function RebidPage({ params }: Props) {
  const { associationId, contractId } = await params;
  await requireManagerOf(associationId);
  const { database, clock } = peopleServices();
  const [draft, figure] = await Promise.all([
    rebidDraft(database, associationId, contractId),
    competitiveBidsFigureNow(database, associationId, clock.now()),
  ]);
  if (!draft) notFound();

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p>
        <Link href={`/associations/${associationId}/contracts/${contractId}`} prefetch={false}>
          {draft.party}: {draft.subject}
        </Link>
      </p>
      <h1 className="mt-2 text-3xl font-semibold">Re-bid {draft.party}&apos;s contract</h1>
      <p className="mt-4 max-w-prose">
        Opens a new Bid Request linked to this Contract, with {draft.party} added as the Incumbent. The Contract itself
        doesn&apos;t change. Check the scope and write the Scope Lines each Bid is marked against.
      </p>
      <div className="mt-8">
        <RebidForm associationId={associationId} contractId={contractId} figure={describeCompetitiveBidsFigure(figure)} draft={draft} />
      </div>
    </main>
  );
}
