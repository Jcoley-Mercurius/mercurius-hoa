import type { AuditEntry } from "@/server/associations/queries";
import { associationWords } from "@/server/associations/words";
import type { ActorKind } from "@/server/commands/command";
import type { Database } from "@/server/db/database";
import { localDate } from "@/server/clock/calendar";
import { diffRoster, losingAccess, nameKey, readRosterUpload, type AccessHolder, type RosterDiff } from "./roster-csv";
import type { CsvProblem } from "./csv";
import { loadRoster, revokedConsents, rosterContents, type StoredOwner, type StoredRoster } from "./store";

/**
 * What the Workspace shows of the Roster (D-056). Only the Manager sees it, and
 * it is never Published (D-061, D-092).
 */

export interface RosterParcelSummary {
  id: string;
  parcelId: string;
  propertyAddress: string;
  owners: { id: string; name: string }[];
}

export interface RosterView {
  /** The Parcels on the Roster, by parcel ID. */
  parcels: RosterParcelSummary[];
  /** Owners holding at least one Parcel. */
  ownerCount: number;
  /** Every owner on record, holding a Parcel or not, by name: for choosing an owner. */
  owners: { id: string; name: string; holdsParcel: boolean }[];
}

export async function getRoster(database: Database, associationId: string): Promise<RosterView> {
  return database.inAssociation(associationId, async (tx) => {
    const stored = await loadRoster(tx, associationId);
    const names = new Map(stored.owners.map((o) => [o.id, o.name]));
    const holding = new Set(stored.holdings.map((h) => h.ownerId));
    return {
      parcels: stored.parcels
        .filter((p) => p.removedAt === null)
        .map((p) => ({
          id: p.id,
          parcelId: p.parcelId,
          propertyAddress: p.propertyAddress,
          owners: stored.holdings
            .filter((h) => h.parcelId === p.id)
            .map((h) => ({ id: h.ownerId, name: names.get(h.ownerId)! })),
        }))
        .sort((a, b) => a.parcelId.localeCompare(b.parcelId, "en", { numeric: true })),
      ownerCount: holding.size,
      owners: stored.owners
        .map((o) => ({ id: o.id, name: o.name, holdsParcel: holding.has(o.id) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  });
}

export interface RosterParcelView {
  id: string;
  parcelId: string;
  propertyAddress: string;
  owners: {
    id: string;
    name: string;
    /** Who would lose all access if this owner came off this Parcel. */
    losingAccessIfRemoved: AccessHolder[];
  }[];
  /** Who would lose all access if this Parcel came off the Roster. */
  losingAccessIfRemoved: AccessHolder[];
}

/** One Parcel on the Roster, or null if it isn't on it. */
export async function getRosterParcel(
  database: Database,
  associationId: string,
  parcelId: string,
): Promise<RosterParcelView | null> {
  return database.inAssociation(associationId, async (tx) => {
    const stored = await loadRoster(tx, associationId);
    const parcel = stored.parcels.find((p) => p.id === parcelId && p.removedAt === null);
    if (!parcel) return null;
    const before = rosterContents(stored);
    const owners = stored.holdings
      .filter((h) => h.parcelId === parcel.id)
      .map((h) => stored.owners.find((o) => o.id === h.ownerId)!);
    return {
      id: parcel.id,
      parcelId: parcel.parcelId,
      propertyAddress: parcel.propertyAddress,
      owners: owners.map((owner) => ({
        id: owner.id,
        name: owner.name,
        losingAccessIfRemoved: losingAccess(before, {
          ...before,
          parcels: before.parcels.map((p) =>
            p.parcelId === parcel.parcelId ? { ...p, owners: p.owners.filter((n) => nameKey(n) !== nameKey(owner.name)) } : p,
          ),
        }),
      })),
      losingAccessIfRemoved: losingAccess(before, {
        ...before,
        parcels: before.parcels.filter((p) => p.parcelId !== parcel.parcelId),
      }),
    };
  });
}

export interface RosterOwnerView {
  id: string;
  name: string;
  mailingAddress: string;
  /** Consent to e-mail notice: none, on file with its address, or revoked with only the dates (D-061). */
  emailConsent: EmailConsentView;
  telephone: string | null;
  representatives: {
    id: string;
    name: string;
    basis: string;
    /** Whether taking them off would leave them with no access at all. */
    losesAccessIfRemoved: boolean;
  }[];
  /** The Parcels they hold, by parcel ID. */
  parcels: { id: string; parcelId: string; propertyAddress: string }[];
}

/** One owner on record, holding a Parcel or not, or null. */
export async function getRosterOwner(
  database: Database,
  associationId: string,
  ownerId: string,
): Promise<RosterOwnerView | null> {
  return database.inAssociation(associationId, async (tx) => {
    const stored = await loadRoster(tx, associationId);
    const owner = stored.owners.find((o) => o.id === ownerId);
    if (!owner) return null;
    const before = rosterContents(stored);
    return {
      id: owner.id,
      name: owner.name,
      mailingAddress: owner.mailingAddress,
      emailConsent: emailConsentOf(owner),
      telephone: owner.telephone,
      representatives: owner.representatives.map((rep) => ({
        ...rep,
        losesAccessIfRemoved:
          losingAccess(before, {
            ...before,
            owners: before.owners.map((o) =>
              o.name === owner.name
                ? { ...o, representatives: o.representatives.filter((r) => nameKey(r.name) !== nameKey(rep.name)) }
                : o,
            ),
          }).length > 0,
      })),
      parcels: heldParcels(stored, owner.id),
    };
  });
}

export type EmailConsentView =
  | { state: "none" }
  | { state: "given"; address: string; consentedOn: string; consentSource: string }
  | { state: "revoked"; consentedOn: string; consentSource: string; revokedOn: string; revocationSource: string };

function emailConsentOf(owner: StoredOwner): EmailConsentView {
  const { noticeEmail, emailConsentedOn, emailConsentSource, emailConsentRevokedOn, emailRevocationSource } = owner;
  if (noticeEmail && emailConsentedOn && emailConsentSource) {
    return { state: "given", address: noticeEmail, consentedOn: emailConsentedOn, consentSource: emailConsentSource };
  }
  if (emailConsentedOn && emailConsentSource && emailConsentRevokedOn && emailRevocationSource) {
    return {
      state: "revoked",
      consentedOn: emailConsentedOn,
      consentSource: emailConsentSource,
      revokedOn: emailConsentRevokedOn,
      revocationSource: emailRevocationSource,
    };
  }
  return { state: "none" };
}

function heldParcels(stored: StoredRoster, ownerId: string) {
  return stored.holdings
    .filter((h) => h.ownerId === ownerId)
    .map((h) => stored.parcels.find((p) => p.id === h.parcelId)!)
    .map((p) => ({ id: p.id, parcelId: p.parcelId, propertyAddress: p.propertyAddress }))
    .sort((a, b) => a.parcelId.localeCompare(b.parcelId, "en", { numeric: true }));
}

export interface RosterUploadPreview {
  rowCount: number;
  /** Every problem in the file; nothing can be applied while there are any. */
  problems: CsvProblem[];
  /** What applying the file would do, once it has no problems. */
  diff: RosterDiff | null;
}

/**
 * The error preview and diff for an upload (D-056). Reads only: nothing is saved
 * until the Manager applies it.
 */
export async function previewRosterUpload(
  database: Database,
  associationId: string,
  csv: string,
  now: Date,
): Promise<RosterUploadPreview> {
  return database.inAssociation(associationId, async (tx) => {
    const { timeZone } = await tx
      .selectFrom("association")
      .select("timeZone")
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();
    const stored = await loadRoster(tx, associationId);
    const current = rosterContents(stored);
    const parsed = readRosterUpload(csv, {
      today: localDate(now, timeZone),
      current,
      revoked: revokedConsents(stored),
      words: await associationWords(tx, associationId),
    });
    if (!parsed.roster) return { rowCount: parsed.rowCount, problems: parsed.problems, diff: null };
    return { rowCount: parsed.rowCount, problems: [], diff: diffRoster(current, parsed.roster) };
  });
}

/** The Roster's change log, newest first (D-056: every change is logged). */
export async function listRosterChanges(database: Database, associationId: string, limit = 50): Promise<AuditEntry[]> {
  return database.inAssociation(associationId, async (tx) => {
    const rows = await tx
      .selectFrom("auditLog")
      .select(["occurredAt", "actorKind", "actorId", "actorName", "command", "detail"])
      .where("associationId", "=", associationId)
      .where("command", "like", "roster.%")
      .orderBy("occurredAt", "desc")
      .orderBy("id", "desc")
      .limit(limit)
      .execute();
    return rows.map((row) => ({
      occurredAt: row.occurredAt,
      actor: { kind: row.actorKind as ActorKind, id: row.actorId, name: row.actorName },
      command: row.command,
      detail: row.detail,
    }));
  });
}
