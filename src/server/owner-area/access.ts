import { sql } from "kysely";

import type { Database, Tx } from "@/server/db/database";

/**
 * Who has Owner Area access (D-018, D-059, D-060). A login has access through a
 * grant to one person on the Roster: an owner who is a person, or a named
 * representative of an entity owner. A grant gives access only while:
 *
 *   - for an owner: they hold at least one Parcel on the Roster and have no
 *     representatives (an entity's representatives have access, not the entity);
 *   - for a representative: they are still recorded, and the entity they act for
 *     holds at least one Parcel.
 *
 * This matches who the Roster's removals warn about (`accessHolders`). It is
 * worked out on every request and never stored, so a recorded sale, death or
 * removal ends access at once. A Manager's suspension of the login, while in
 * force, ends it too: for every person on the Roster the login acts as.
 */

/** A person on the Roster: an owner who is a person, or an entity's representative. */
export type RosterPerson = { ownerId: string } | { representativeId: string };

/** One person on the Roster a login has access as. */
export interface OwnerAreaIdentity {
  accessId: string;
  /** The owner whose Parcels give access: the person themself, or the entity they represent. */
  ownerId: string;
  /** Their name on the Roster. */
  name: string;
  /** For a representative: the entity and their stated basis. */
  onBehalfOf: { name: string; basis: string } | null;
  /** Whether they have acknowledged the "don't share your login" banner (D-062). */
  bannerAcknowledged: boolean;
}

/** The SQL condition that a grant `a`, through owner `o` and representative `r`, gives access now. The demo password script reads it too. */
export const GIVES_ACCESS = sql`
  not exists (
    select 1 from public.owner_login_suspension s
    where s.association_id = a.association_id and s.person_id = a.person_id and s.lifted_at is null
  )
  and (
    (a.roster_owner_id is not null and not exists (
      select 1 from public.roster_representative cr where cr.owner_id = o.id and cr.ended_at is null
    ))
    or (a.roster_representative_id is not null and r.ended_at is null)
  )
  and exists (
    select 1
    from public.roster_holding h
    join public.roster_parcel p on p.id = h.parcel_id
    where h.owner_id = o.id and h.ended_at is null and p.removed_at is null
  )
`;

/** The people on the Roster a login has Owner Area access as, now. Empty means no access. */
export async function activeAccess(tx: Tx, associationId: string, personId: string): Promise<OwnerAreaIdentity[]> {
  const { rows } = await sql<{
    accessId: string;
    ownerId: string;
    ownerName: string;
    representativeName: string | null;
    basis: string | null;
    bannerAcknowledgedAt: Date | null;
  }>`
    select a.id as "accessId", o.id as "ownerId", o.name as "ownerName",
      r.name as "representativeName", r.basis, a.banner_acknowledged_at as "bannerAcknowledgedAt"
    from public.owner_access a
    left join public.roster_representative r on r.id = a.roster_representative_id
    join public.roster_owner o on o.id = coalesce(a.roster_owner_id, r.owner_id)
    where a.association_id = ${associationId}::uuid
      and a.person_id = ${personId}::uuid
      and ${GIVES_ACCESS}
    order by a.granted_at, a.id
  `.execute(tx);
  return rows.map((row) => ({
    accessId: row.accessId,
    ownerId: row.ownerId,
    name: row.representativeName ?? row.ownerName,
    onBehalfOf: row.representativeName ? { name: row.ownerName, basis: row.basis! } : null,
    bannerAcknowledged: row.bannerAcknowledgedAt !== null,
  }));
}

export function ownerAreaAccess(database: Database, associationId: string, personId: string) {
  return database.inAssociation(associationId, (tx) => activeAccess(tx, associationId, personId));
}

/** A Manager's suspension of a login here, while it is in force (D-060). */
export interface Suspension {
  id: string;
  suspendedAt: Date;
  reason: string;
}

export async function suspensionInForce(tx: Tx, associationId: string, personId: string): Promise<Suspension | null> {
  const row = await tx
    .selectFrom("ownerLoginSuspension")
    .select(["id", "suspendedAt", "reason"])
    .where("associationId", "=", associationId)
    .where("personId", "=", personId)
    .where("liftedAt", "is", null)
    .executeTakeFirst();
  return row ?? null;
}

/** Owner Area access for a login and, when it has none, whether it is suspended here. */
export function ownerAreaAccessOrSuspension(database: Database, associationId: string, personId: string) {
  return database.inAssociation(associationId, async (tx) => {
    const identities = await activeAccess(tx, associationId, personId);
    if (identities.length > 0) return { identities, suspended: false };
    const suspended = (await suspensionInForce(tx, associationId, personId)) !== null;
    return { identities, suspended };
  });
}

// ---------------------------------------------------------------------------
// Your details (D-062)
// ---------------------------------------------------------------------------

/**
 * What the read-only Your details panel shows for one person on the Roster:
 * name, Parcels, mailing address and whether e-mail notice consent is on file.
 * Never the Roster's e-mail or telephone (§ 720.303(5)(g)6, L-22): this read
 * doesn't select them.
 */
export interface YourDetails {
  ownerId: string;
  name: string;
  onBehalfOf: { name: string; basis: string } | null;
  parcels: { parcelId: string; propertyAddress: string }[];
  mailingAddress: string;
  emailConsentOnFile: boolean;
}

export async function yourDetails(database: Database, associationId: string, personId: string): Promise<YourDetails[]> {
  return database.inAssociation(associationId, async (tx) => {
    const identities = await activeAccess(tx, associationId, personId);
    const details: YourDetails[] = [];
    for (const identity of identities) {
      const owner = await tx
        .selectFrom("rosterOwner")
        .select((eb) => ["mailingAddress", eb("noticeEmail", "is not", null).$castTo<boolean>().as("emailConsentOnFile")])
        .where("id", "=", identity.ownerId)
        .executeTakeFirstOrThrow();
      details.push({
        ownerId: identity.ownerId,
        name: identity.name,
        onBehalfOf: identity.onBehalfOf,
        parcels: await heldParcels(tx, identity.ownerId),
        mailingAddress: owner.mailingAddress,
        emailConsentOnFile: owner.emailConsentOnFile,
      });
    }
    return details;
  });
}

/** The Parcels on the Roster an owner holds now, by parcel identification. */
export async function heldParcels(tx: Tx, ownerId: string) {
  const parcels = await tx
    .selectFrom("rosterHolding as h")
    .innerJoin("rosterParcel as p", "p.id", "h.parcelId")
    .select(["p.parcelIdentification as parcelId", "p.propertyAddress"])
    .where("h.ownerId", "=", ownerId)
    .where("h.endedAt", "is", null)
    .where("p.removedAt", "is", null)
    .execute();
  return parcels.sort((a, b) => a.parcelId.localeCompare(b.parcelId, "en", { numeric: true }));
}

// ---------------------------------------------------------------------------
// A person on the Roster, as an invitation sees them
// ---------------------------------------------------------------------------

export interface RosterPersonFacts {
  /** The owner whose Parcels would give access. */
  ownerId: string;
  name: string;
  onBehalfOf: { name: string; basis: string } | null;
  parcels: { parcelId: string; propertyAddress: string }[];
  /**
   * Why the Roster gives them no access, or null when it does: an entity owner
   * (its representatives get access), a representative no longer recorded, or
   * an owner who holds no Parcel.
   */
  ineligible: "entity" | "representative_ended" | "no_parcel" | null;
  /** The grant they already have, if any: one login per person on the Roster (D-059). */
  accessId: string | null;
}

export async function rosterPersonFacts(tx: Tx, person: RosterPerson): Promise<RosterPersonFacts | null> {
  if ("representativeId" in person) {
    const rep = await tx
      .selectFrom("rosterRepresentative as r")
      .innerJoin("rosterOwner as o", "o.id", "r.ownerId")
      .select(["r.id", "r.name", "r.basis", "r.endedAt", "o.id as ownerId", "o.name as ownerName"])
      .where("r.id", "=", person.representativeId)
      .executeTakeFirst();
    if (!rep) return null;
    const parcels = await heldParcels(tx, rep.ownerId);
    const access = await tx
      .selectFrom("ownerAccess")
      .select("id")
      .where("rosterRepresentativeId", "=", rep.id)
      .executeTakeFirst();
    return {
      ownerId: rep.ownerId,
      name: rep.name,
      onBehalfOf: { name: rep.ownerName, basis: rep.basis },
      parcels,
      ineligible: rep.endedAt !== null ? "representative_ended" : parcels.length === 0 ? "no_parcel" : null,
      accessId: access?.id ?? null,
    };
  }

  const owner = await tx.selectFrom("rosterOwner").select(["id", "name"]).where("id", "=", person.ownerId).executeTakeFirst();
  if (!owner) return null;
  const parcels = await heldParcels(tx, owner.id);
  const representative = await tx
    .selectFrom("rosterRepresentative")
    .select("id")
    .where("ownerId", "=", owner.id)
    .where("endedAt", "is", null)
    .executeTakeFirst();
  const access = await tx.selectFrom("ownerAccess").select("id").where("rosterOwnerId", "=", owner.id).executeTakeFirst();
  return {
    ownerId: owner.id,
    name: owner.name,
    onBehalfOf: null,
    parcels,
    ineligible: representative ? "entity" : parcels.length === 0 ? "no_parcel" : null,
    accessId: access?.id ?? null,
  };
}
