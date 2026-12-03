import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { peopleServices } from "@/server/people/runtime";
import { getRoster, getRosterParcel } from "@/server/roster/queries";
import { describeHolder } from "@/server/roster/roster-csv";
import { requireManagerOf } from "../../../../../session";
import { AddOwnerForm, EditParcelForm, RemoveOwnerForm, RemoveParcelForm } from "../../forms";

type Props = { params: Promise<{ associationId: string; parcelId: string }> };

export const metadata: Metadata = { title: "Parcel" };

/** One Parcel on the Roster: its details and owners, each change logged (D-056, D-060). */
export default async function ParcelPage({ params }: Props) {
  const { associationId, parcelId } = await params;
  await requireManagerOf(associationId);
  const { database } = peopleServices();
  const [parcel, roster] = await Promise.all([
    getRosterParcel(database, associationId, parcelId),
    getRoster(database, associationId),
  ]);
  if (!parcel) notFound();
  const owners = roster.owners.filter((o) => !parcel.owners.some((p) => p.id === o.id));

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p>
        <Link href={`/associations/${associationId}/roster`}>Back to the Roster</Link>
      </p>
      <h1 className="mt-4 text-3xl font-semibold">Parcel {parcel.parcelId}</h1>
      <p className="mt-2 text-lg">{parcel.propertyAddress}</p>

      <section aria-labelledby="owners-heading" className="mt-10 border-t border-border pt-8">
        <h2 id="owners-heading" className="mb-4 text-2xl font-semibold">
          Owners
        </h2>
        {parcel.owners.length === 0 ? (
          <p>Nobody owns this Parcel on the Roster. Add its owner below.</p>
        ) : (
          <ul className="space-y-4">
            {parcel.owners.map((owner) => (
              <li key={owner.id} className="border-l-4 border-border pl-4">
                <Link href={`/associations/${associationId}/roster/owners/${owner.id}`} className="font-semibold">
                  {owner.name}
                </Link>
                <RemoveOwnerForm
                  associationId={associationId}
                  parcelId={parcel.id}
                  owner={owner}
                  losing={owner.losingAccessIfRemoved.map(describeHolder)}
                />
              </li>
            ))}
          </ul>
        )}
        <h3 className="mt-8 mb-4 text-xl font-semibold">Add an owner</h3>
        <p className="mb-4 max-w-prose">
          For a sale, add the buyers, then take the sellers off. A seller who holds no other Parcel loses Owner Area
          access when taken off.
        </p>
        <AddOwnerForm associationId={associationId} parcelId={parcel.id} owners={owners} />
      </section>

      <section aria-labelledby="details-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="details-heading" className="mb-4 text-2xl font-semibold">
          Parcel details
        </h2>
        <EditParcelForm associationId={associationId} parcel={parcel} />
      </section>

      <section aria-labelledby="remove-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="remove-heading" className="mb-4 text-2xl font-semibold">
          Take this Parcel off the Roster
        </h2>
        <RemoveParcelForm
          associationId={associationId}
          parcelId={parcel.id}
          parcelLabel={parcel.parcelId}
          losing={parcel.losingAccessIfRemoved.map(describeHolder)}
        />
      </section>
    </main>
  );
}
