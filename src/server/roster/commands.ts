import { randomUUID } from "node:crypto";

import type { Words } from "@/lib/words";
import { associationWords } from "@/server/associations/words";
import { localDate } from "@/server/clock/calendar";
import { CommandRefused, defineCommand, type CommandContext } from "@/server/commands/command";
import { isCalendarDate, optionalText, requiredText } from "@/server/commands/fields";
import type { Insertable } from "kysely";

import type {
  Json,
  RosterHolding as RosterHoldingTable,
  RosterOwner as RosterOwnerTable,
  RosterParcel as RosterParcelTable,
  RosterRepresentative as RosterRepresentativeTable,
} from "@/server/db/schema.generated";
import {
  applyDiff,
  consentAfterRevocationProblem,
  describeHolder,
  diffChangesAnything,
  diffRemovesAnything,
  diffRoster,
  isTelephone,
  losingAccess,
  nameKey,
  noticeEmailProblem,
  parcelKey,
  readRosterUpload,
  rosterCsv,
  type AccessHolder,
  type RosterContents,
} from "./roster-csv";
import {
  loadRoster,
  ownerByName,
  parcelByKey,
  revokedConsent,
  revokedConsents,
  rosterContents,
  type StoredOwner,
  type StoredRoster,
} from "./store";

/**
 * Keeping the Roster (D-056, D-059, D-060, D-061). The Manager loads it by CSV,
 * through the error preview and diff, and keeps it current with the edits below.
 * Every change is logged with an optional reason. Anything that would leave a
 * person with no access at all needs the Manager's confirmation, naming them.
 * Audit entries say that an e-mail or telephone changed, never what it is.
 */

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------

export interface ApplyRosterUploadInput {
  associationId: string;
  /** The CSV's text, as previewed. */
  csv: string;
  /**
   * The Manager's confirmation of the preview's removals, with the people it
   * named as losing access. Needed when the upload takes anything off.
   */
  confirmed?: { losingAccess: string[] } | null;
  reason?: string | null;
}

export const applyRosterUpload = defineCommand<ApplyRosterUploadInput, { parcels: number }>({
  name: "roster.apply_upload",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, associationId } = context;
    const stored = await loadRoster(tx, associationId);
    const current = rosterContents(stored);
    const words = await associationWords(tx, associationId);
    const parsed = readRosterUpload(input.csv, {
      today: await today(context),
      current,
      revoked: revokedConsents(stored),
      words,
    });
    if (!parsed.roster) {
      const count = parsed.problems.length;
      throw new CommandRefused(
        this.name,
        `The file has ${count} ${count === 1 ? "problem" : "problems"}. Fix ${count === 1 ? "it" : "them"} and upload it again.`,
      );
    }
    const diff = diffRoster(current, parsed.roster);
    if (!diffChangesAnything(diff)) throw new CommandRefused(this.name, "The file matches the Roster: nothing would change.");

    const named = diff.losingAccess.map(describeHolder);
    if (diffRemovesAnything(diff)) {
      if (!input.confirmed) {
        throw new CommandRefused(
          this.name,
          named.length > 0
            ? `This upload ends Owner Area access for ${listOf(named)}. Confirm the removals to apply it.`
            : `This upload removes ${words.parcels} or owners. Confirm the removals to apply it.`,
        );
      }
      if (!sameNames(input.confirmed.losingAccess, named)) {
        throw new CommandRefused(
          this.name,
          "The Roster has changed since this preview. Upload the file again to see what it would do now.",
        );
      }
    }

    await writeUpload(context, stored, applyDiff(current, parsed.roster));

    return {
      output: { parcels: parsed.roster.parcels.length },
      audit: {
        rows: parsed.rowCount,
        parcelsAdded: diff.addedParcels.map((p) => p.parcelId),
        parcelsChanged: diff.changedParcels.map((p) => p.parcelId),
        parcelsRemoved: diff.removedParcels.map((p) => p.parcelId),
        ownersAdded: diff.addedOwners,
        ownersChanged: diff.changedOwners.map((o) => ({ owner: o.name, fields: o.fields })),
        losingAccess: named,
        reason: optionalText(input.reason),
      },
    };
  },
});

/**
 * Makes the stored Roster match `next`, matched on parcel identification and
 * owner name. New rows go in one insert per table, so a first upload of a few
 * hundred Parcels is a handful of statements; updates are per row, and few.
 */
async function writeUpload(context: CommandContext, stored: StoredRoster, next: RosterContents): Promise<void> {
  const { tx, now, associationId } = context;
  const newOwners: Insertable<RosterOwnerTable>[] = [];
  const newRepresentatives: Insertable<RosterRepresentativeTable>[] = [];
  const newParcels: Insertable<RosterParcelTable>[] = [];
  const newHoldings: Insertable<RosterHoldingTable>[] = [];
  const endedHoldings: string[] = [];

  // Owners: an owner the Roster has ever held is matched by name and updated;
  // anyone else is added.
  const ownerIds = new Map<string, string>();
  for (const owner of next.owners) {
    const existing = ownerByName(stored, owner.name);
    // A blank e-mail in the file leaves the consent on record as it is, given
    // or revoked, even for a returning owner: only a revocation of consent
    // removes a notice e-mail (D-061). An e-mail in the file is a signed consent,
    // replacing any revoked one (readRosterUpload has checked it is newer).
    const email = owner.noticeEmail;
    const fields = {
      name: owner.name,
      mailingAddress: owner.mailingAddress,
      telephone: owner.telephone,
      ...(email && {
        noticeEmail: email.address,
        emailConsentedOn: email.consentedOn,
        emailConsentSource: email.consentSource,
        emailConsentRevokedOn: null,
        emailRevocationSource: null,
      }),
    };
    const ownerId = existing?.id ?? randomUUID();
    ownerIds.set(nameKey(owner.name), ownerId);
    if (!existing) {
      newOwners.push({ id: ownerId, associationId, createdAt: now, ...fields });
    } else if (changed(existing, fields)) {
      await tx.updateTable("rosterOwner").set(fields).where("id", "=", existing.id).execute();
    }

    const currentReps = existing?.representatives ?? [];
    for (const rep of currentReps) {
      const kept = owner.representatives.find((r) => nameKey(r.name) === nameKey(rep.name));
      if (!kept) {
        await tx.updateTable("rosterRepresentative").set({ endedAt: now }).where("id", "=", rep.id).execute();
      } else if (kept.basis !== rep.basis) {
        await tx.updateTable("rosterRepresentative").set({ basis: kept.basis }).where("id", "=", rep.id).execute();
      }
    }
    for (const rep of owner.representatives) {
      if (currentReps.some((r) => nameKey(r.name) === nameKey(rep.name))) continue;
      newRepresentatives.push({ id: randomUUID(), associationId, ownerId, addedAt: now, name: rep.name, basis: rep.basis });
    }
  }

  // Parcels: take off those not in the file; put back, update or add the rest.
  const inFile = new Set(next.parcels.map((parcel) => parcelKey(parcel.parcelId)));
  const removed = stored.parcels.filter((p) => p.removedAt === null && !inFile.has(parcelKey(p.parcelId)));
  if (removed.length > 0) {
    await tx
      .updateTable("rosterParcel")
      .set({ removedAt: now })
      .where("id", "in", removed.map((p) => p.id))
      .execute();
    for (const parcel of removed) {
      endedHoldings.push(...stored.holdings.filter((h) => h.parcelId === parcel.id).map((h) => h.id));
    }
  }
  for (const parcel of next.parcels) {
    const existing = parcelByKey(stored, parcel.parcelId);
    const id = existing?.id ?? randomUUID();
    if (!existing) {
      newParcels.push({
        id,
        associationId,
        createdAt: now,
        parcelIdentification: parcel.parcelId,
        propertyAddress: parcel.propertyAddress,
      });
    } else if (
      existing.removedAt !== null ||
      existing.propertyAddress !== parcel.propertyAddress ||
      existing.parcelId !== parcel.parcelId
    ) {
      await tx
        .updateTable("rosterParcel")
        .set({ parcelIdentification: parcel.parcelId, propertyAddress: parcel.propertyAddress, removedAt: null })
        .where("id", "=", existing.id)
        .execute();
    }

    // Its owners, in the file's order.
    const owners = parcel.owners.map((name) => ownerIds.get(nameKey(name))!);
    const holdings = stored.holdings.filter((h) => h.parcelId === id);
    endedHoldings.push(...holdings.filter((h) => !owners.includes(h.ownerId)).map((h) => h.id));
    for (const ownerId of owners) {
      if (holdings.some((h) => h.ownerId === ownerId)) continue;
      newHoldings.push({ id: randomUUID(), associationId, parcelId: id, ownerId, startedAt: now });
    }
  }

  if (newOwners.length > 0) await tx.insertInto("rosterOwner").values(newOwners).execute();
  if (newRepresentatives.length > 0) await tx.insertInto("rosterRepresentative").values(newRepresentatives).execute();
  if (newParcels.length > 0) await tx.insertInto("rosterParcel").values(newParcels).execute();
  await endHoldings(context, endedHoldings);
  // One insert keeps the file's order in the holds' sequence.
  if (newHoldings.length > 0) await tx.insertInto("rosterHolding").values(newHoldings).execute();
}

function changed(owner: StoredOwner, fields: Partial<StoredOwner>): boolean {
  return (Object.keys(fields) as (keyof typeof fields)[]).some((key) => owner[key] !== fields[key]);
}

async function endHoldings({ tx, now }: CommandContext, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx.updateTable("rosterHolding").set({ endedAt: now }).where("id", "in", ids).execute();
}

// ---------------------------------------------------------------------------
// Edits in the Workspace
// ---------------------------------------------------------------------------

/** An owner for a Parcel: one already on the Roster, or someone new. */
export type OwnerChoice = { ownerId: string } | { name: string; mailingAddress: string };

interface WithReason {
  associationId: string;
  /** Why, recorded with the change (optional). */
  reason?: string | null;
}

/** Confirms that the change ends access for the people it names. */
interface WithConfirmation {
  confirmLossOfAccess?: boolean;
}

export const addParcel = defineCommand<
  WithReason & { parcelIdentification: string; propertyAddress: string; owner: OwnerChoice },
  { parcelId: string; ownerId: string }
>({
  name: "roster.add_parcel",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, associationId } = context;
    const words = await associationWords(tx, associationId);
    const parcelIdentification = requiredText(this.name, `The ${words.parcel.toLowerCase()} ID`, input.parcelIdentification);
    const propertyAddress = requiredText(this.name, "The property address", input.propertyAddress);
    const stored = await loadRoster(tx, associationId);
    const existing = parcelByKey(stored, parcelIdentification);
    if (existing?.removedAt === null) {
      throw new CommandRefused(this.name, `${words.parcel} ${existing.parcelId} is already on the Roster.`);
    }

    let parcelId = existing?.id;
    if (existing) {
      // A Parcel taken off earlier comes back with its history.
      await tx
        .updateTable("rosterParcel")
        .set({ parcelIdentification, propertyAddress, removedAt: null })
        .where("id", "=", existing.id)
        .execute();
    } else {
      parcelId = randomUUID();
      await tx
        .insertInto("rosterParcel")
        .values({ id: parcelId, associationId, createdAt: now, parcelIdentification, propertyAddress })
        .execute();
    }
    const owner = await chooseOwner(context, this.name, stored, input.owner);
    await hold(context, parcelId!, owner.id);

    return {
      output: { parcelId: parcelId!, ownerId: owner.id },
      audit: {
        parcel: parcelIdentification,
        propertyAddress,
        owner: owner.name,
        newOwner: owner.isNew,
        returning: existing !== undefined,
        reason: optionalText(input.reason),
      },
    };
  },
});

export const editParcel = defineCommand<
  WithReason & { parcelId: string; changes: { parcelIdentification?: string; propertyAddress?: string } },
  void
>({
  name: "roster.edit_parcel",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, associationId }, input) {
    const stored = await loadRoster(tx, associationId);
    const words = await associationWords(tx, associationId);
    const parcel = currentParcel(this.name, stored, input.parcelId, words);
    const next = {
      parcelIdentification:
        input.changes.parcelIdentification === undefined
          ? parcel.parcelId
          : requiredText(this.name, `The ${words.parcel.toLowerCase()} ID`, input.changes.parcelIdentification),
      propertyAddress:
        input.changes.propertyAddress === undefined
          ? parcel.propertyAddress
          : requiredText(this.name, "The property address", input.changes.propertyAddress),
    };
    const clash = parcelByKey(stored, next.parcelIdentification);
    if (clash && clash.id !== parcel.id) {
      throw new CommandRefused(
        this.name,
        `${words.parcel} ID ${clash.parcelId} is already ${clash.removedAt ? `on record for a ${words.parcel} taken off the Roster` : "on the Roster"}.`,
      );
    }

    const changes: Record<string, Json> = {};
    if (next.parcelIdentification !== parcel.parcelId) {
      changes.parcelIdentification = { from: parcel.parcelId, to: next.parcelIdentification };
    }
    if (next.propertyAddress !== parcel.propertyAddress) {
      changes.propertyAddress = { from: parcel.propertyAddress, to: next.propertyAddress };
    }
    if (Object.keys(changes).length === 0) throw new CommandRefused(this.name, "Nothing would change.");

    await tx.updateTable("rosterParcel").set(next).where("id", "=", parcel.id).execute();
    return { output: undefined, audit: { parcel: parcel.parcelId, changes, reason: optionalText(input.reason) } };
  },
});

export const removeParcel = defineCommand<WithReason & WithConfirmation & { parcelId: string }, void>({
  name: "roster.remove_parcel",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, associationId } = context;
    const stored = await loadRoster(tx, associationId);
    const parcel = currentParcel(this.name, stored, input.parcelId, await associationWords(tx, associationId));
    const holdings = stored.holdings.filter((h) => h.parcelId === parcel.id);
    const losing = confirmLoss(this.name, stored, input, (next) => ({
      ...next,
      parcels: next.parcels.filter((p) => parcelKey(p.parcelId) !== parcelKey(parcel.parcelId)),
    }));

    await tx.updateTable("rosterParcel").set({ removedAt: now }).where("id", "=", parcel.id).execute();
    await endHoldings(context, holdings.map((h) => h.id));
    return {
      output: undefined,
      audit: {
        parcel: parcel.parcelId,
        owners: holdings.map((h) => ownerName(stored, h.ownerId)),
        losingAccess: losing,
        reason: optionalText(input.reason),
      },
    };
  },
});

export const addOwnerToParcel = defineCommand<
  WithReason & { parcelId: string; owner: OwnerChoice },
  { ownerId: string }
>({
  name: "roster.add_owner",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const stored = await loadRoster(context.tx, context.associationId);
    const words = await associationWords(context.tx, context.associationId);
    const parcel = currentParcel(this.name, stored, input.parcelId, words);
    const owner = await chooseOwner(context, this.name, stored, input.owner);
    if (stored.holdings.some((h) => h.parcelId === parcel.id && h.ownerId === owner.id)) {
      throw new CommandRefused(this.name, `${owner.name} already owns ${words.parcel} ${parcel.parcelId}.`);
    }
    await hold(context, parcel.id, owner.id);
    return {
      output: { ownerId: owner.id },
      audit: { parcel: parcel.parcelId, owner: owner.name, newOwner: owner.isNew, reason: optionalText(input.reason) },
    };
  },
});

export const removeOwnerFromParcel = defineCommand<
  WithReason & WithConfirmation & { parcelId: string; ownerId: string },
  void
>({
  name: "roster.remove_owner",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const stored = await loadRoster(context.tx, context.associationId);
    const words = await associationWords(context.tx, context.associationId);
    const parcel = currentParcel(this.name, stored, input.parcelId, words);
    const holding = stored.holdings.find((h) => h.parcelId === parcel.id && h.ownerId === input.ownerId);
    if (!holding) throw new CommandRefused(this.name, `That owner doesn't own this ${words.parcel}.`);
    const name = ownerName(stored, holding.ownerId);
    const losing = confirmLoss(this.name, stored, input, (next) => ({
      ...next,
      parcels: next.parcels.map((p) =>
        parcelKey(p.parcelId) === parcelKey(parcel.parcelId)
          ? { ...p, owners: p.owners.filter((o) => nameKey(o) !== nameKey(name)) }
          : p,
      ),
    }));

    await endHoldings(context, [holding.id]);
    return {
      output: undefined,
      audit: { parcel: parcel.parcelId, owner: name, losingAccess: losing, reason: optionalText(input.reason) },
    };
  },
});

/** An owner's details. The notice e-mail goes with its consent: see recordEmailConsent (D-061). */
export interface OwnerChanges {
  name?: string;
  mailingAddress?: string;
  telephone?: string | null;
}

export const editOwner = defineCommand<WithReason & { ownerId: string; changes: OwnerChanges }, void>({
  name: "roster.edit_owner",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, associationId } = context;
    const stored = await loadRoster(tx, associationId);
    const owner = stored.owners.find((o) => o.id === input.ownerId);
    if (!owner) throw new CommandRefused(this.name, "There is no such owner on the Roster.");
    const { changes } = input;

    const next: Partial<Omit<StoredOwner, "id" | "representatives">> = {};
    const audit: Record<string, Json> = {};
    if (changes.name !== undefined) {
      const name = requiredText(this.name, "The owner's name", changes.name).replace(/\s+/g, " ");
      const clash = ownerByName(stored, name);
      if (clash && clash.id !== owner.id) throw new CommandRefused(this.name, `${clash.name} is already on the Roster.`);
      if (name !== owner.name) {
        next.name = name;
        audit.name = { from: owner.name, to: name };
      }
    }
    if (changes.mailingAddress !== undefined) {
      const address = requiredText(this.name, "The mailing address", changes.mailingAddress);
      if (address !== owner.mailingAddress) {
        next.mailingAddress = address;
        audit.mailingAddress = { from: owner.mailingAddress, to: address };
      }
    }
    if (changes.telephone !== undefined) {
      const telephone = optionalText(changes.telephone);
      if (telephone !== null && !isTelephone(telephone)) {
        throw new CommandRefused(this.name, `"${telephone}" isn't a telephone number.`);
      }
      if (telephone !== owner.telephone) {
        next.telephone = telephone;
        // That it changed, never the number (D-061).
        audit.telephone = telephone === null ? "removed" : owner.telephone === null ? "added" : "changed";
      }
    }
    if (Object.keys(next).length === 0) throw new CommandRefused(this.name, "Nothing would change.");

    await tx.updateTable("rosterOwner").set(next).where("id", "=", owner.id).execute();
    return { output: undefined, audit: { owner: owner.name, changes: audit, reason: optionalText(input.reason) } };
  },
});

// ---------------------------------------------------------------------------
// Notice e-mail consent (D-061)
// ---------------------------------------------------------------------------

/**
 * Records an owner's consent to notice by e-mail, from their signed form: the
 * address, the form's date and its source. Only the Manager records consent; a
 * login e-mail never counts (D-059). It also corrects the address or form on a
 * consent already on file, and records a new consent after a revocation.
 */
export const recordEmailConsent = defineCommand<
  WithReason & { ownerId: string; address: string; consentedOn: string; consentSource: string },
  void
>({
  name: "roster.record_email_consent",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const stored = await loadRoster(context.tx, context.associationId);
    const owner = rosterOwner(this.name, stored, input.ownerId);
    const email = {
      address: input.address.trim(),
      consentedOn: input.consentedOn.trim(),
      consentSource: input.consentSource.trim().replace(/\s+/g, " "),
    };
    if (!email.address) throw new CommandRefused(this.name, "Give the notice e-mail from the signed consent form.");
    const problem = noticeEmailProblem(email, await today(context));
    if (problem) throw new CommandRefused(this.name, problem);
    const revoked = revokedConsent(owner);
    const afterRevocation = revoked && consentAfterRevocationProblem(email, revoked);
    if (afterRevocation) throw new CommandRefused(this.name, afterRevocation);
    if (
      email.address === owner.noticeEmail &&
      email.consentedOn === owner.emailConsentedOn &&
      email.consentSource === owner.emailConsentSource
    ) {
      throw new CommandRefused(this.name, "Nothing would change.");
    }

    await context.tx
      .updateTable("rosterOwner")
      .set({
        noticeEmail: email.address,
        emailConsentedOn: email.consentedOn,
        emailConsentSource: email.consentSource,
        emailConsentRevokedOn: null,
        emailRevocationSource: null,
      })
      .where("id", "=", owner.id)
      .execute();
    return {
      output: undefined,
      audit: {
        owner: owner.name,
        // That the address was added or changed, never the address (D-061).
        noticeEmail: owner.noticeEmail === null ? "added" : email.address === owner.noticeEmail ? "unchanged" : "changed",
        consentedOn: email.consentedOn,
        consentSource: email.consentSource,
        // The consent this one replaces, if any: given and revoked dates only.
        replaces:
          owner.emailConsentedOn === null
            ? null
            : { consentedOn: owner.emailConsentedOn, revokedOn: owner.emailConsentRevokedOn },
        reason: optionalText(input.reason),
      },
    };
  },
});

export interface Revocation {
  /** When the owner revoked consent, on the Association's calendar (YYYY-MM-DD). */
  revokedOn: string;
  /** How the revocation was received, such as "Letter to the Manager". */
  source: string;
}

/**
 * Records that an owner revoked consent to e-mail notice: the address is
 * deleted, and the consent's dates are kept with the revocation's (§ 720.303(4)(a)7,
 * statutory requirement; D-061). The one value the Roster clears rather than
 * keeps. The Manager records revocations that arrive elsewhere; the Owner Area's
 * Revoke (ticket 13) records the owner's own through revokeConsent.
 */
export const revokeEmailConsent = defineCommand<WithReason & { ownerId: string } & Revocation, void>({
  name: "roster.revoke_email_consent",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const stored = await loadRoster(context.tx, context.associationId);
    const owner = rosterOwner(this.name, stored, input.ownerId);
    const audit = await revokeConsent(context, this.name, owner, input);
    return { output: undefined, audit: { ...audit, reason: optionalText(input.reason) } };
  },
});

/**
 * Deletes an owner's notice e-mail on a revocation, keeping the dates. Returns
 * the audit entry's detail: "consent given <date>, revoked <date>", never the
 * address. Shared by every way a revocation arrives.
 */
export async function revokeConsent(
  context: CommandContext,
  command: string,
  owner: StoredOwner,
  revocation: Revocation,
): Promise<{ [key: string]: Json }> {
  if (!owner.noticeEmail || !owner.emailConsentedOn) {
    throw new CommandRefused(command, `${owner.name} has no e-mail consent on file to revoke.`);
  }
  const revokedOn = revocation.revokedOn.trim();
  const source = requiredText(command, "How the revocation was received", revocation.source).replace(/\s+/g, " ");
  if (!isCalendarDate(revokedOn)) {
    throw new CommandRefused(command, `The revocation date "${revokedOn}" must be a date such as 2026-11-02.`);
  }
  if (revokedOn > (await today(context))) throw new CommandRefused(command, "The revocation date can't be in the future.");
  if (revokedOn < owner.emailConsentedOn) {
    throw new CommandRefused(
      command,
      `The revocation date can't be before the consent it revokes, given on ${owner.emailConsentedOn}.`,
    );
  }

  await context.tx
    .updateTable("rosterOwner")
    .set({ noticeEmail: null, emailConsentRevokedOn: revokedOn, emailRevocationSource: source })
    .where("id", "=", owner.id)
    .execute();
  return {
    owner: owner.name,
    consentedOn: owner.emailConsentedOn,
    consentSource: owner.emailConsentSource,
    revokedOn,
    revocationSource: source,
  };
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/**
 * The Roster as a CSV for the Manager to download, in the template's columns.
 * E-mail and telephone are left out unless the Manager includes them, and every
 * export is logged, saying which (D-061). Writes nothing but its audit entry.
 */
export const exportRoster = defineCommand<
  { associationId: string; includeContacts: boolean },
  { csv: string; fileName: string }
>({
  name: "roster.export",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  readsOnly: true,
  async execute(context, input) {
    const stored = await loadRoster(context.tx, context.associationId);
    const contents = rosterContents(stored);
    const day = await today(context);
    return {
      output: {
        csv: rosterCsv(contents, {
          includeContacts: input.includeContacts,
          words: await associationWords(context.tx, context.associationId),
        }),
        fileName: `roster-${day}${input.includeContacts ? "-with-contacts" : ""}.csv`,
      },
      audit: {
        includeContacts: input.includeContacts,
        parcels: contents.parcels.length,
        owners: contents.owners.length,
      },
    };
  },
});

export const addRepresentative = defineCommand<
  WithReason & { ownerId: string; name: string; basis: string },
  { representativeId: string }
>({
  name: "roster.add_representative",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, associationId }, input) {
    const name = requiredText(this.name, "The representative's name", input.name).replace(/\s+/g, " ");
    const basis = requiredText(this.name, "The basis", input.basis);
    const stored = await loadRoster(tx, associationId);
    const owner = stored.owners.find((o) => o.id === input.ownerId);
    if (!owner) throw new CommandRefused(this.name, "There is no such owner on the Roster.");
    if (owner.representatives.some((r) => nameKey(r.name) === nameKey(name))) {
      throw new CommandRefused(this.name, `${name} already represents ${owner.name}.`);
    }
    const representativeId = randomUUID();
    await tx
      .insertInto("rosterRepresentative")
      .values({ id: representativeId, associationId, ownerId: owner.id, addedAt: now, name, basis })
      .execute();
    return {
      output: { representativeId },
      audit: { owner: owner.name, representative: name, basis, reason: optionalText(input.reason) },
    };
  },
});

export const removeRepresentative = defineCommand<
  WithReason & WithConfirmation & { ownerId: string; representativeId: string },
  void
>({
  name: "roster.remove_representative",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const stored = await loadRoster(context.tx, context.associationId);
    const owner = stored.owners.find((o) => o.id === input.ownerId);
    const representative = owner?.representatives.find((r) => r.id === input.representativeId);
    if (!owner || !representative) throw new CommandRefused(this.name, "There is no such representative.");
    const losing = confirmLoss(this.name, stored, input, (next) => ({
      ...next,
      owners: next.owners.map((o) =>
        nameKey(o.name) === nameKey(owner.name)
          ? { ...o, representatives: o.representatives.filter((r) => nameKey(r.name) !== nameKey(representative.name)) }
          : o,
      ),
    }));

    await context.tx
      .updateTable("rosterRepresentative")
      .set({ endedAt: context.now })
      .where("id", "=", representative.id)
      .execute();
    return {
      output: undefined,
      audit: {
        owner: owner.name,
        representative: representative.name,
        losingAccess: losing,
        reason: optionalText(input.reason),
      },
    };
  },
});

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

/** Today on the Association's calendar. */
async function today({ tx, now, associationId }: CommandContext): Promise<string> {
  const { timeZone } = await tx
    .selectFrom("association")
    .select("timeZone")
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  return localDate(now, timeZone);
}

function currentParcel(command: string, stored: StoredRoster, id: string, words: Words) {
  const parcel = stored.parcels.find((p) => p.id === id);
  if (!parcel || parcel.removedAt !== null) throw new CommandRefused(command, `That ${words.parcel} isn't on the Roster.`);
  return parcel;
}

function rosterOwner(command: string, stored: StoredRoster, id: string): StoredOwner {
  const owner = stored.owners.find((o) => o.id === id);
  if (!owner) throw new CommandRefused(command, "There is no such owner on the Roster.");
  return owner;
}

function ownerName(stored: StoredRoster, ownerId: string): string {
  return stored.owners.find((o) => o.id === ownerId)!.name;
}

/**
 * Who a change would leave with no access, refused unless the Manager confirmed
 * it. Returns their names for the audit entry.
 */
function confirmLoss(
  command: string,
  stored: StoredRoster,
  input: WithConfirmation,
  change: (roster: RosterContents) => RosterContents,
): string[] {
  const before = rosterContents(stored);
  const losing: AccessHolder[] = losingAccess(before, change(before));
  const names = losing.map(describeHolder);
  if (names.length > 0 && !input.confirmLossOfAccess) {
    throw new CommandRefused(
      command,
      `This ends Owner Area access for ${listOf(names)}. Confirm it to go ahead.`,
    );
  }
  return names;
}

async function chooseOwner(
  context: CommandContext,
  command: string,
  stored: StoredRoster,
  choice: OwnerChoice,
): Promise<{ id: string; name: string; isNew: boolean }> {
  if ("ownerId" in choice) {
    const owner = stored.owners.find((o) => o.id === choice.ownerId);
    if (!owner) throw new CommandRefused(command, "Choose an owner on the Roster, or add a new one.");
    return { id: owner.id, name: owner.name, isNew: false };
  }
  const name = requiredText(command, "The owner's name", choice.name).replace(/\s+/g, " ");
  const mailingAddress = requiredText(command, "The mailing address", choice.mailingAddress);
  const existing = ownerByName(stored, name);
  if (existing) {
    throw new CommandRefused(command, `${existing.name} is already on the Roster. Choose them from the list of owners.`);
  }
  const id = randomUUID();
  await context.tx
    .insertInto("rosterOwner")
    .values({ id, associationId: context.associationId, createdAt: context.now, name, mailingAddress })
    .execute();
  return { id, name, isNew: true };
}

async function hold({ tx, now, associationId }: CommandContext, parcelId: string, ownerId: string): Promise<void> {
  await tx.insertInto("rosterHolding").values({ id: randomUUID(), associationId, parcelId, ownerId, startedAt: now }).execute();
}

function sameNames(a: string[], b: string[]): boolean {
  const sorted = (names: string[]) => [...names].sort().join("\u0000");
  return sorted(a) === sorted(b);
}

function listOf(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
