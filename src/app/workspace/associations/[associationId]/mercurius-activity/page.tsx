import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { formatInstant } from "@/lib/format";
import { getAssociationRecord, listMercuriusActivity, type AuditEntry } from "@/server/associations/queries";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../session";

type Props = { params: Promise<{ associationId: string }> };

export const metadata: Metadata = { title: "Mercurius activity" };

type Detail = Record<string, unknown>;

/** What a Mercurius Staff action did, in a few words. */
function describe(entry: AuditEntry): string {
  const detail = (entry.detail ?? {}) as Detail;
  switch (entry.command) {
    case "association.create":
      return "Set up the Association";
    case "manager.invite":
      return `Invited ${String(detail.email)} to be a Manager`;
    case "manager.resend_invitation":
      return `Sent ${String(detail.email)} a new Manager invitation`;
    case "demo.add_fictional_manager":
      return `Added ${String(detail.name)} as the demonstration's fictional Manager`;
    default:
      return "Changed the Association's setup";
  }
}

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
        facts (names, county, Managers, address, demo flag and whether the site is live), never its budget, Roster,
        Owner Area or Bids.
      </p>
      {entries.length === 0 ? (
        <p>Mercurius Staff haven&apos;t done anything for this Association yet.</p>
      ) : (
        <ol className="space-y-3">
          {entries.map((entry, i) => (
            <li key={i} className="border-l-4 border-border pl-4">
              <p className="font-semibold">{describe(entry)}</p>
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
