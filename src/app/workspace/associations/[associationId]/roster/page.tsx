import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ownerContactsLaw } from "@/lib/association-documents";
import { parcelCountNotes } from "@/server/associations/parcel-count";
import { getAssociationRecord } from "@/server/associations/queries";
import { peopleServices } from "@/server/people/runtime";
import { listReminders } from "@/server/reminders/queries";
import { remindersOn } from "@/server/reminders/reminders";
import { getRoster, listRosterChanges } from "@/server/roster/queries";
import { CheckboxField, SubmitButton } from "@/components/form";
import { requireManagerOf, wordsOf } from "../../../session";
import { RecordReminders } from "../reminders";
import { AddParcelForm } from "./forms";
import { RosterHistory } from "./history";

type Props = {
  params: Promise<{ associationId: string }>;
  searchParams: Promise<{ uploaded?: string; removed?: string; invited?: string }>;
};

export const metadata: Metadata = { title: "Roster" };

/**
 * The Roster (D-056): every Parcel and its owners. Only Managers see it, and it
 * is never Published (D-061, D-092).
 */
export default async function RosterPage({ params, searchParams }: Props) {
  const { associationId } = await params;
  const { uploaded, removed, invited } = await searchParams;
  await requireManagerOf(associationId);
  const words = await wordsOf(associationId);
  const { database, clock } = peopleServices();
  const [record, roster, changes, reminders] = await Promise.all([
    getAssociationRecord(database, associationId),
    getRoster(database, associationId),
    listRosterChanges(database, associationId, 20),
    listReminders(database, associationId, clock.now()),
  ]);
  if (!record) notFound();
  const differs = parcelCountNotes({
    governingChapter: record.governingChapter,
    containsTimeshareUnits: record.containsTimeshareUnits,
    declared: record.declaredParcelCount,
    onRoster: record.rosterParcelCount,
  }).find(
    (note) => note.kind === "roster_differs",
  );

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-3xl font-semibold">Roster</h1>
      <RecordReminders
        associationId={associationId}
        reminders={remindersOn(reminders, { kind: "roster", id: associationId })}
        timeZone={record.timeZone}
      />
      <p className="mt-4 max-w-prose">
        Every {words.parcel} and its owners, with each owner&apos;s mailing address and any notice e-mail they consented
        to. Owner Area access follows it: a person holding no {words.parcel} here has no access. Only Managers see the Roster, and
        it is never published.
      </p>
      <p role="status" className="mt-4 min-h-6 font-semibold text-success">
        {uploaded
          ? "The upload was applied to the Roster."
          : removed
            ? `${words.parcel} ${removed} was taken off the Roster.`
            : invited
              ? `${invited} ${invited === "1" ? "invitation was" : "invitations were"} sent. The Roster is unchanged.`
              : null}
      </p>

      <section aria-labelledby="summary-heading" className="mt-8 border-t border-border pt-8">
        <h2 id="summary-heading" className="mb-4 text-2xl font-semibold">
          {words.parcels} and owners
        </h2>
        <dl className="grid max-w-md grid-cols-[auto_1fr] gap-x-6 gap-y-2">
          <dt className="font-semibold">{words.parcels} on the Roster</dt>
          <dd>{roster.parcels.length}</dd>
          <dt className="font-semibold">Declared {words.parcel.toLowerCase()} count</dt>
          <dd>{record.declaredParcelCount ?? "Not entered"}</dd>
          <dt className="font-semibold">Owners</dt>
          <dd>{roster.ownerCount}</dd>
        </dl>
        {differs && (
          <p className="mt-4 max-w-prose rounded-md bg-notice p-4 text-notice-foreground">
            <strong>The counts differ.</strong> The Roster has {differs.onRoster} {words.parcels}; the declared count on the
            Association record is {differs.declared}. Check the Roster or the declared count. Nothing is held up meanwhile.
          </p>
        )}
        <p className="mt-6">
          <Link href={`/associations/${associationId}/roster/upload`} className="font-semibold">
            {roster.parcels.length === 0 ? "Load the Roster from a CSV" : "Upload a new Roster CSV"}
          </Link>
        </p>
        {roster.parcels.length > 0 && (
          <p className="mt-2">
            <Link href={`/associations/${associationId}/roster/invite`} className="font-semibold">
              Invite owners to the Owner Area in bulk
            </Link>
          </p>
        )}
      </section>

      <section aria-labelledby="list-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="list-heading" className="mb-4 text-2xl font-semibold">
          Every {words.parcel}
        </h2>
        {roster.parcels.length === 0 ? (
          <p>
            No {words.parcels} yet. Load the Roster from a CSV, or add {words.parcels} one at a time below.
          </p>
        ) : (
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">
              {words.parcels} on the Roster, by {words.parcel.toLowerCase()} ID
            </caption>
            <thead>
              <tr className="border-b-2 border-foreground/60">
                <th scope="col" className="py-2 pr-4">{words.parcel} ID</th>
                <th scope="col" className="py-2 pr-4">Property address</th>
                <th scope="col" className="py-2">Owners</th>
              </tr>
            </thead>
            <tbody>
              {roster.parcels.map((parcel) => (
                <tr key={parcel.id} className="border-b border-border align-top">
                  <th scope="row" className="py-2 pr-4 font-normal whitespace-nowrap">
                    <Link href={`/associations/${associationId}/roster/parcels/${parcel.id}`} prefetch={false}>
                      {parcel.parcelId}
                    </Link>
                  </th>
                  <td className="py-2 pr-4">{parcel.propertyAddress}</td>
                  <td className="py-2">
                    <ul>
                      {parcel.owners.map((owner) => (
                        <li key={owner.id}>
                          <Link href={`/associations/${associationId}/roster/owners/${owner.id}`} prefetch={false}>
                            {owner.name}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section aria-labelledby="export-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="export-heading" className="mb-4 text-2xl font-semibold">
          Export the Roster
        </h2>
        <p className="mb-4 max-w-prose">
          A CSV in the template&apos;s columns, which you can edit and upload again. Notice e-mails and telephones are left
          out unless you include them, and every export is logged with whether it did.
        </p>
        <form method="post" action={`/associations/${associationId}/roster/export`} aria-label="Export the Roster">
          <CheckboxField
            name="includeContacts"
            label="Include notice e-mails and telephones"
            hint={`With each e-mail's consent date and source. Keep the file private: owners' e-mail addresses and telephone numbers are not accessible to other owners (${ownerContactsLaw(words.chapter)}).`}
          />
          <SubmitButton>Download the Roster CSV</SubmitButton>
        </form>
      </section>

      <section aria-labelledby="add-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="add-heading" className="mb-4 text-2xl font-semibold">
          Add a {words.parcel}
        </h2>
        <AddParcelForm associationId={associationId} owners={roster.owners} words={words} />
      </section>

      <section aria-labelledby="history-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="history-heading" className="mb-4 text-2xl font-semibold">
          Latest changes
        </h2>
        <RosterHistory entries={changes} timeZone={record.timeZone} words={words} />
      </section>
    </main>
  );
}
