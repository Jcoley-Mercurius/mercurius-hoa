import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { peopleServices } from "@/server/people/runtime";
import { getRosterOwner } from "@/server/roster/queries";
import { requireManagerOf } from "../../../../../session";
import { AddRepresentativeForm, EditOwnerForm, RemoveRepresentativeForm } from "../../forms";

type Props = { params: Promise<{ associationId: string; ownerId: string }> };

export const metadata: Metadata = { title: "Owner" };

/**
 * One owner on the Roster: their details, the Parcels they hold and, for an
 * entity, its representatives (D-056, D-059, D-061).
 */
export default async function OwnerPage({ params }: Props) {
  const { associationId, ownerId } = await params;
  await requireManagerOf(associationId);
  const { database } = peopleServices();
  const owner = await getRosterOwner(database, associationId, ownerId);
  if (!owner) notFound();

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p>
        <Link href={`/associations/${associationId}/roster`}>Back to the Roster</Link>
      </p>
      <h1 className="mt-4 text-3xl font-semibold">{owner.name}</h1>

      <section aria-labelledby="parcels-heading" className="mt-10 border-t border-border pt-8">
        <h2 id="parcels-heading" className="mb-4 text-2xl font-semibold">
          Parcels
        </h2>
        {owner.parcels.length === 0 ? (
          <p>Holds no Parcel on the Roster, so has no Owner Area access. Their record is kept.</p>
        ) : (
          <ul className="space-y-1">
            {owner.parcels.map((parcel) => (
              <li key={parcel.id}>
                <Link href={`/associations/${associationId}/roster/parcels/${parcel.id}`}>{parcel.parcelId}</Link>,{" "}
                {parcel.propertyAddress}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="details-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="details-heading" className="mb-4 text-2xl font-semibold">
          Details
        </h2>
        <EditOwnerForm associationId={associationId} owner={owner} />
      </section>

      <section aria-labelledby="representatives-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="representatives-heading" className="mb-4 text-2xl font-semibold">
          Representatives
        </h2>
        <p className="mb-4 max-w-prose">
          For an entity owner, such as an LLC, trust or estate: the named people who act for it, each with their basis.
          Each gets Owner Area access through the entity&apos;s Parcels.
        </p>
        {owner.representatives.length === 0 ? (
          <p className="mb-6">None. This owner is a person.</p>
        ) : (
          <ul className="mb-8 space-y-4">
            {owner.representatives.map((rep) => (
              <li key={rep.id} className="border-l-4 border-border pl-4">
                <p className="font-semibold">
                  {rep.name}, {rep.basis}
                </p>
                <RemoveRepresentativeForm associationId={associationId} ownerId={owner.id} representative={rep} />
              </li>
            ))}
          </ul>
        )}
        <h3 className="mb-4 text-xl font-semibold">Add a representative</h3>
        <AddRepresentativeForm associationId={associationId} ownerId={owner.id} />
      </section>
    </main>
  );
}
