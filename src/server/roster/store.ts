import type { Tx } from "@/server/db/database";
import {
  nameKey,
  parcelKey,
  type Representative,
  type RevokedConsent,
  type RosterContents,
  type RosterOwner,
} from "./roster-csv";

/**
 * The Roster as stored, read in one go for a command or a query. Small enough
 * to hold whole: an Association has a few hundred Parcels at most.
 */

export interface StoredParcel {
  id: string;
  parcelId: string;
  propertyAddress: string;
  removedAt: Date | null;
}

export interface StoredRepresentative extends Representative {
  id: string;
}

export interface StoredOwner {
  id: string;
  name: string;
  mailingAddress: string;
  noticeEmail: string | null;
  emailConsentedOn: string | null;
  emailConsentSource: string | null;
  /** When consent was revoked, and how the revocation was received; null unless revoked (D-061). */
  emailConsentRevokedOn: string | null;
  emailRevocationSource: string | null;
  telephone: string | null;
  /** Current representatives, in the order added. */
  representatives: StoredRepresentative[];
}

export interface StoredHolding {
  id: string;
  parcelId: string;
  ownerId: string;
}

export interface StoredRoster {
  /** Every Parcel ever on the Roster, removed ones included. */
  parcels: StoredParcel[];
  /** Every owner ever on the Roster, those holding nothing included. */
  owners: StoredOwner[];
  /** The holds that haven't ended. */
  holdings: StoredHolding[];
}

export async function loadRoster(tx: Tx, associationId: string): Promise<StoredRoster> {
  const [parcels, owners, representatives, holdings] = await Promise.all([
    tx
      .selectFrom("rosterParcel")
      .select(["id", "parcelIdentification as parcelId", "propertyAddress", "removedAt"])
      .where("associationId", "=", associationId)
      .execute(),
    tx
      .selectFrom("rosterOwner")
      .select([
        "id",
        "name",
        "mailingAddress",
        "noticeEmail",
        "emailConsentedOn",
        "emailConsentSource",
        "emailConsentRevokedOn",
        "emailRevocationSource",
        "telephone",
      ])
      .where("associationId", "=", associationId)
      .execute(),
    tx
      .selectFrom("rosterRepresentative")
      .select(["id", "ownerId", "name", "basis"])
      .where("associationId", "=", associationId)
      .where("endedAt", "is", null)
      .orderBy("addedAt")
      .orderBy("sequence")
      .execute(),
    tx
      .selectFrom("rosterHolding")
      .select(["id", "parcelId", "ownerId"])
      .where("associationId", "=", associationId)
      .where("endedAt", "is", null)
      .orderBy("startedAt")
      .orderBy("sequence")
      .execute(),
  ]);
  return {
    parcels,
    owners: owners.map((owner) => ({
      ...owner,
      representatives: representatives
        .filter((r) => r.ownerId === owner.id)
        .map(({ id, name, basis }) => ({ id, name, basis })),
    })),
    holdings,
  };
}

/** What the diff sees: the Parcels on the Roster and the owners who hold them. */
export function rosterContents(roster: StoredRoster): RosterContents {
  const owners = new Map(roster.owners.map((owner) => [owner.id, owner]));
  const parcels = roster.parcels
    .filter((parcel) => parcel.removedAt === null)
    .map((parcel) => ({
      parcelId: parcel.parcelId,
      propertyAddress: parcel.propertyAddress,
      owners: roster.holdings.filter((h) => h.parcelId === parcel.id).map((h) => owners.get(h.ownerId)!.name),
    }));
  const holding = new Set(roster.holdings.map((h) => h.ownerId));
  return {
    parcels,
    owners: roster.owners.filter((owner) => holding.has(owner.id)).map(asRosterOwner),
  };
}

export function asRosterOwner(owner: StoredOwner): RosterOwner {
  return {
    name: owner.name,
    mailingAddress: owner.mailingAddress,
    noticeEmail:
      owner.noticeEmail && owner.emailConsentedOn && owner.emailConsentSource
        ? { address: owner.noticeEmail, consentedOn: owner.emailConsentedOn, consentSource: owner.emailConsentSource }
        : null,
    telephone: owner.telephone,
    representatives: owner.representatives.map(({ name, basis }) => ({ name, basis })),
  };
}

/** The owner's revoked consent, or null if they have none revoked (D-061). */
export function revokedConsent(owner: StoredOwner): RevokedConsent | null {
  if (!owner.emailConsentRevokedOn || !owner.emailConsentedOn || !owner.emailConsentSource) return null;
  return {
    name: owner.name,
    consentedOn: owner.emailConsentedOn,
    consentSource: owner.emailConsentSource,
    revokedOn: owner.emailConsentRevokedOn,
  };
}

/** Every revoked consent on the Roster, for checking an upload against. */
export function revokedConsents(roster: StoredRoster): RevokedConsent[] {
  return roster.owners.map(revokedConsent).filter((consent) => consent !== null);
}

export function parcelByKey(roster: StoredRoster, parcelId: string): StoredParcel | undefined {
  const key = parcelKey(parcelId);
  return roster.parcels.find((parcel) => parcelKey(parcel.parcelId) === key);
}

export function ownerByName(roster: StoredRoster, name: string): StoredOwner | undefined {
  const key = nameKey(name);
  return roster.owners.find((owner) => nameKey(owner.name) === key);
}
