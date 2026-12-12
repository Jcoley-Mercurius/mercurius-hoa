import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { formatInstant } from "@/lib/format";
import { describeMercuriusActivity } from "@/lib/mercurius-activity";
import { getAssociationRecord, listMercuriusActivity } from "@/server/associations/queries";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../session";

type Props = { params: Promise<{ associationId: string }> };

export const metadata: Metadata = { title: "Mercurius activity" };

type Detail = Record<string, unknown>;

/**
 * Every Staff Console action touching this Association (D-114), so the Manager
 * can see what Mercurius did. Mercurius Staff see only setup facts and what a
 * Referral needs (ADR-0001); everything they change is listed here.
 */
export default async function MercuriusActivityPage({ params }: Props) {
  const { associationId } = await params;
  await requireManagerOf(associationId);
  const { database } = peopleServices();
  const record = await getAssociationRecord(database, associationId);
  if (!record) notFound();
  const entries = await listMercuriusActivity(database, associationId);

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-3xl font-semibold">Mercurius activity</h1>
      <p className="mt-4 mb-8 max-w-prose">
        Everything Mercurius Staff have done for this Association, newest first. Mercurius Staff see only its setup
        facts (names, county, Managers, address, demo flag, whether the site is live and the Management Firm&apos;s
        name and telephone), never its budget, Roster, Owner Area or Bids beyond those of the Vendors they referred.
      </p>
      {entries.length === 0 ? (
        <p>Mercurius Staff haven&apos;t done anything for this Association yet.</p>
      ) : (
        <ol className="space-y-3">
          {entries.map((entry, i) => (
            <li key={i} className="border-l-4 border-border pl-4">
              <p className="font-semibold">{describeMercuriusActivity(entry)}</p>
              {entry.command === "association.change_firm" && (
                <p>
                  <a href={`/associations/${associationId}/files/${String((entry.detail as Detail).instructionFileId)}`}>
                    Open the written instruction
                    {(entry.detail as Detail).instructionFileName
                      ? ` (${String((entry.detail as Detail).instructionFileName)})`
                      : ""}
                  </a>
                </p>
              )}
              <p className="text-muted-foreground">
                {entry.actor.name}, Mercurius Staff, {formatInstant(entry.occurredAt, record.timeZone)}
              </p>
            </li>
          ))}
        </ol>
      )}
    </main>
  );
}
