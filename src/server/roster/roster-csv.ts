import { wordsFor, type Words } from "@/lib/words";
import { isCalendarDate } from "@/server/commands/fields";
import { csvCell, readCsvTable, type CsvColumn, type CsvProblem } from "./csv";

/**
 * The Roster CSV diff (D-056): parse an upload with an error preview, match it
 * to the Roster on parcel identification and then owner name, classify what it
 * adds, changes and removes, and name everyone it would leave with no access at
 * all. Pure; the commands load the Roster and write what this decides.
 *
 * The file has one row per Parcel and owner. Joint owners take a row each; an
 * owner of several Parcels takes a row on each, as the same name; an entity
 * owner's row names a representative and their basis (D-059), one row per
 * representative.
 */

export const ROSTER_COLUMNS = [
  // Either chapter's header is read, so a file made for one uploads to the other (D-257).
  { key: "parcelId", header: "Parcel ID", aliases: ["Unit ID"], required: true },
  { key: "propertyAddress", header: "Property address", required: true },
  { key: "ownerName", header: "Owner name", required: true },
  { key: "mailingAddress", header: "Mailing address", required: true },
  { key: "representative", header: "Representative", required: false },
  { key: "representativeBasis", header: "Representative basis", required: false },
  { key: "noticeEmail", header: "Notice e-mail", required: false },
  { key: "emailConsentDate", header: "E-mail consent date", required: false },
  { key: "emailConsentSource", header: "E-mail consent source", required: false },
  { key: "telephone", header: "Telephone", required: false },
] as const satisfies readonly CsvColumn<string>[];

/**
 * The columns as an Association's template and export name them: "Unit ID" in
 * a condominium, "Parcel ID" otherwise (D-257).
 */
export function rosterColumns(words: Words): readonly CsvColumn<RosterColumnKey>[] {
  return ROSTER_COLUMNS.map((column) =>
    column.key === "parcelId" ? { ...column, header: `${words.parcel} ID`, aliases: ["Parcel ID", "Unit ID"] } : column,
  );
}

/** The template's header row, in the chapter's words. */
export function rosterTemplate(words: Words): string {
  return `${rosterColumns(words).map((column) => column.header).join(",")}\r\n`;
}

/** Chapter 720's template header row. Either chapter reads it. */
export const ROSTER_TEMPLATE = rosterTemplate(wordsFor("720"));

// ---------------------------------------------------------------------------
// The Roster's contents, as the diff sees them
// ---------------------------------------------------------------------------

/** A notice e-mail is held only with the written consent it came from (D-061). */
export interface NoticeEmail {
  address: string;
  /** YYYY-MM-DD. */
  consentedOn: string;
  consentSource: string;
}

export interface Representative {
  name: string;
  /** Why they act for the entity: managing member, trustee, personal representative. */
  basis: string;
}

export interface RosterOwner {
  name: string;
  mailingAddress: string;
  noticeEmail: NoticeEmail | null;
  telephone: string | null;
  /** An entity owner's named individuals; empty for a person. */
  representatives: Representative[];
}

export interface RosterParcel {
  parcelId: string;
  propertyAddress: string;
  /** Its owners' names, each matching one owner. */
  owners: string[];
}

export interface RosterContents {
  parcels: RosterParcel[];
  /** Every owner who holds at least one of the Parcels. */
  owners: RosterOwner[];
}

/** How a parcel identification is matched: case and spaces don't count. */
export function parcelKey(parcelId: string): string {
  return parcelId.replace(/\s+/g, "").toUpperCase();
}

/** How a name is matched: case and extra spaces don't count. */
export function nameKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

// ---------------------------------------------------------------------------
// Field rules, shared with the Workspace's edits
// ---------------------------------------------------------------------------

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isEmailAddress(value: string): boolean {
  return EMAIL.test(value);
}

/**
 * A telephone number: at least 7 digits, written however the Manager likes. The
 * floor also keeps the audit log's guard (no Roster contact values) from matching
 * a stray short number.
 */
export function isTelephone(value: string): boolean {
  return /^[0-9+().\-\s/x]+$/i.test(value) && (value.match(/\d/g)?.length ?? 0) >= 7;
}

/** What is wrong with a notice e-mail and its consent, or null. `today` is YYYY-MM-DD. */
export function noticeEmailProblem(
  email: { address: string; consentedOn: string; consentSource: string },
  today: string,
): string | null {
  if (!isEmailAddress(email.address)) return `"${email.address}" isn't an e-mail address.`;
  if (!email.consentedOn || !email.consentSource) {
    return "A notice e-mail needs the date and source of the owner's signed consent (D-061).";
  }
  if (!isCalendarDate(email.consentedOn)) {
    return `The e-mail consent date "${email.consentedOn}" must be a date such as 2026-03-14.`;
  }
  if (email.consentedOn > today) return "The e-mail consent date can't be in the future.";
  return null;
}

/** An owner whose consent to e-mail notice was revoked: the address is gone, the dates kept (D-061). */
export interface RevokedConsent {
  name: string;
  /** The revoked consent's signed form. */
  consentedOn: string;
  consentSource: string;
  revokedOn: string;
}

/**
 * Why a consent can't follow a revocation, or null. Only a new signed form
 * brings a notice e-mail back: one dated before the revocation, or the revoked
 * form itself, would restore an address the owner withdrew (§ 720.303(4)(a)7).
 */
export function consentAfterRevocationProblem(
  consent: { consentedOn: string; consentSource: string },
  revoked: RevokedConsent,
): string | null {
  const sameForm = consent.consentedOn === revoked.consentedOn && consent.consentSource.trim() === revoked.consentSource;
  if (consent.consentedOn >= revoked.revokedOn && !sameForm) return null;
  return (
    `${revoked.name} revoked e-mail consent on ${revoked.revokedOn}. ` +
    "A notice e-mail needs a new signed consent, dated on or after the revocation."
  );
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

export interface ParsedRoster {
  /** The file's contents; null while it has any problem. */
  roster: RosterContents | null;
  problems: CsvProblem[];
  /** Rows read, not counting the header or blank rows. */
  rowCount: number;
  /** The columns the file has. */
  columns: ReadonlySet<RosterColumnKey>;
}

export type RosterColumnKey = (typeof ROSTER_COLUMNS)[number]["key"];

/** Parses a Roster CSV. `today` (YYYY-MM-DD, the Association's calendar) bounds consent dates. */
export function parseRoster(text: string, { today, words }: { today: string; words: Words }): ParsedRoster {
  const columns = rosterColumns(words);
  const headerOf = (key: RosterColumnKey) => columns.find((column) => column.key === key)!.header;
  const table = readCsvTable(text, columns);
  const problems = [...table.problems];
  // Without a required column every row would be wrong the same way; say it once.
  if (columns.some((column) => column.required && !table.present.has(column.key))) {
    return { roster: null, problems, rowCount: table.rows.length, columns: table.present };
  }

  const parcels = new Map<string, { parcel: RosterParcel; row: number; owners: Set<string> }>();
  const owners = new Map<string, { owner: RosterOwner; row: number }>();
  // Each parcel, owner and representative once.
  const lines = new Map<string, number>();

  for (const { row, cells } of table.rows) {
    const problem = (message: string) => problems.push({ row, message });
    const missing = (["parcelId", "propertyAddress", "ownerName", "mailingAddress"] as const).filter(
      (key) => cells[key] === "",
    );
    if (missing.length > 0) {
      problem(`${listOf(missing.map((key) => headerOf(key)))} ${missing.length === 1 ? "is" : "are"} empty.`);
      continue;
    }

    const representative = cells.representative ? { name: cells.representative, basis: cells.representativeBasis } : null;
    if (cells.representative && !cells.representativeBasis) {
      problem(`Give ${cells.representative}'s basis for acting for ${cells.ownerName}, such as managing member.`);
      continue;
    }
    if (!cells.representative && cells.representativeBasis) {
      problem("A representative basis needs the representative's name.");
      continue;
    }

    let noticeEmail: NoticeEmail | null = null;
    if (cells.noticeEmail) {
      const email = {
        address: cells.noticeEmail,
        consentedOn: cells.emailConsentDate,
        consentSource: cells.emailConsentSource,
      };
      const emailProblem = noticeEmailProblem(email, today);
      if (emailProblem) {
        problem(emailProblem);
        continue;
      }
      noticeEmail = email;
    } else if (cells.emailConsentDate || cells.emailConsentSource) {
      problem("An e-mail consent date or source needs the notice e-mail it is for.");
      continue;
    }
    if (cells.telephone && !isTelephone(cells.telephone)) {
      problem(`"${cells.telephone}" isn't a telephone number.`);
      continue;
    }

    const lineKey = [parcelKey(cells.parcelId), nameKey(cells.ownerName), nameKey(cells.representative)].join("\u0000");
    const repeated = lines.get(lineKey);
    if (repeated !== undefined) {
      problem(`This row repeats row ${repeated}.`);
      continue;
    }
    lines.set(lineKey, row);

    // The Parcel: the same property address on every one of its rows.
    const pKey = parcelKey(cells.parcelId);
    let parcel = parcels.get(pKey);
    if (!parcel) {
      parcel = {
        parcel: { parcelId: cells.parcelId.trim(), propertyAddress: cells.propertyAddress, owners: [] },
        row,
        owners: new Set(),
      };
      parcels.set(pKey, parcel);
    } else if (sameText(parcel.parcel.propertyAddress, cells.propertyAddress) === false) {
      problem(`${words.parcel} ${cells.parcelId} has a different property address on row ${parcel.row}.`);
      continue;
    }

    // The owner: one person or entity, the same on every row that names them.
    const oKey = nameKey(cells.ownerName);
    const existing = owners.get(oKey);
    const details = {
      name: cells.ownerName.trim().replace(/\s+/g, " "),
      mailingAddress: cells.mailingAddress,
      noticeEmail,
      telephone: cells.telephone || null,
    };
    if (existing) {
      const conflict = ownerConflict(existing.owner, existing.row, details, representative);
      if (conflict) {
        problem(conflict);
        continue;
      }
      existing.owner.noticeEmail ??= noticeEmail;
      existing.owner.telephone ??= details.telephone;
      if (representative && !existing.owner.representatives.some((r) => nameKey(r.name) === nameKey(representative.name))) {
        existing.owner.representatives.push(representative);
      }
    } else {
      owners.set(oKey, { owner: { ...details, representatives: representative ? [representative] : [] }, row });
    }

    if (!parcel.owners.has(oKey)) {
      parcel.owners.add(oKey);
      parcel.parcel.owners.push(owners.get(oKey)!.owner.name);
    }
  }

  // Problems in row order, whichever check found them.
  const sorted = [...problems].sort((a, b) => (a.row ?? 0) - (b.row ?? 0));
  if (sorted.length > 0) return { roster: null, problems: sorted, rowCount: table.rows.length, columns: table.present };
  return {
    roster: {
      parcels: [...parcels.values()].map((p) => p.parcel),
      owners: [...owners.values()].map((o) => o.owner),
    },
    problems: [],
    rowCount: table.rows.length,
    columns: table.present,
  };
}

/** Why a later row's owner details disagree with the earlier row that named them, or null. */
function ownerConflict(
  owner: RosterOwner,
  earlier: number,
  details: { mailingAddress: string; noticeEmail: NoticeEmail | null; telephone: string | null },
  representative: Representative | null,
): string | null {
  const different = (what: string) =>
    `This row gives ${owner.name} a different ${what} from row ${earlier}. ` +
    "An owner is one person or entity, with the same details on every row.";
  if (!sameText(owner.mailingAddress, details.mailingAddress)) return different("mailing address");
  if (owner.noticeEmail && details.noticeEmail && !sameEmail(owner.noticeEmail, details.noticeEmail)) {
    return different("notice e-mail or consent");
  }
  if (owner.telephone && details.telephone && owner.telephone !== details.telephone) return different("telephone");
  const known = representative && owner.representatives.find((r) => nameKey(r.name) === nameKey(representative.name));
  if (known && !sameText(known.basis, representative.basis)) {
    return `This row gives ${representative.name} a different basis from row ${earlier}.`;
  }
  // An entity's rows each name a representative; a person's never do.
  if (owner.representatives.length > 0 && !representative) {
    return `Row ${earlier} names a representative for ${owner.name}, so every row for them needs one.`;
  }
  if (owner.representatives.length === 0 && representative) {
    return `Row ${earlier} names no representative for ${owner.name}, so this row can't either.`;
  }
  return null;
}

/** The same text, ignoring case and extra spaces (inside and around lines). */
function sameText(a: string, b: string): boolean {
  const norm = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
  return norm(a) === norm(b);
}

function sameEmail(a: NoticeEmail, b: NoticeEmail): boolean {
  return (
    a.address.toLowerCase() === b.address.toLowerCase() &&
    a.consentedOn === b.consentedOn &&
    a.consentSource === b.consentSource
  );
}

function listOf(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

// ---------------------------------------------------------------------------
// Who has access
// ---------------------------------------------------------------------------

/** A person whose Owner Area access rests on the Roster (D-059, D-060). */
export interface AccessHolder {
  name: string;
  /** The entity they represent, or null for an owner in their own right. */
  onBehalfOf: string | null;
}

/**
 * Everyone the Roster gives access to: each owner who is a person and holds a
 * Parcel, and each representative of an entity that does. One entry per person,
 * keyed by name; someone who is both keeps access while either holds.
 */
export function accessHolders(roster: RosterContents): Map<string, AccessHolder> {
  const owners = new Map(roster.owners.map((owner) => [nameKey(owner.name), owner]));
  const holders = new Map<string, AccessHolder>();
  for (const parcel of roster.parcels) {
    for (const ownerName of parcel.owners) {
      const owner = owners.get(nameKey(ownerName));
      if (!owner) continue;
      if (owner.representatives.length === 0) {
        holders.set(nameKey(owner.name), { name: owner.name, onBehalfOf: null });
      } else {
        for (const representative of owner.representatives) {
          if (!holders.has(nameKey(representative.name))) {
            holders.set(nameKey(representative.name), { name: representative.name, onBehalfOf: owner.name });
          }
        }
      }
    }
  }
  return holders;
}

/** Who holds access under `before` and would hold none under `after`, by name. */
export function losingAccess(before: RosterContents, after: RosterContents): AccessHolder[] {
  const kept = accessHolders(after);
  return [...accessHolders(before).entries()]
    .filter(([key]) => !kept.has(key))
    .map(([, holder]) => holder)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** How the confirmation names a person losing access. */
export function describeHolder(holder: AccessHolder): string {
  return holder.onBehalfOf ? `${holder.name} (for ${holder.onBehalfOf})` : holder.name;
}

// ---------------------------------------------------------------------------
// The diff
// ---------------------------------------------------------------------------

export interface ParcelChange {
  parcelId: string;
  propertyAddress: { from: string; to: string } | null;
  ownersAdded: string[];
  ownersRemoved: string[];
}

/** An owner detail an upload changes. E-mail and telephone are named, never shown (D-061). */
export type OwnerField =
  | "name"
  | "mailing address"
  | "notice e-mail"
  | "telephone"
  | "representatives";

export interface OwnerChange {
  name: string;
  fields: OwnerField[];
}

export interface RosterDiff {
  addedParcels: RosterParcel[];
  changedParcels: ParcelChange[];
  removedParcels: RosterParcel[];
  unchangedParcels: number;
  /** Owners the Roster doesn't hold yet, by name. */
  addedOwners: string[];
  /** Owners on both, whose details the file changes. */
  changedOwners: OwnerChange[];
  /**
   * Owners on both with a notice e-mail the file leaves blank. An upload never
   * removes a notice e-mail; only a revocation of consent does (D-061).
   */
  keptEmails: string[];
  /** Everyone the upload would leave with no access at all, for confirmation. */
  losingAccess: AccessHolder[];
}

/** What applying `incoming` to `current` would do, matched on parcel identification, then owner name. */
export function diffRoster(current: RosterContents, incoming: RosterContents): RosterDiff {
  const currentParcels = new Map(current.parcels.map((parcel) => [parcelKey(parcel.parcelId), parcel]));
  const incomingParcels = new Map(incoming.parcels.map((parcel) => [parcelKey(parcel.parcelId), parcel]));

  const addedParcels: RosterParcel[] = [];
  const changedParcels: ParcelChange[] = [];
  let unchangedParcels = 0;
  for (const [key, parcel] of incomingParcels) {
    const was = currentParcels.get(key);
    if (!was) {
      addedParcels.push(parcel);
      continue;
    }
    const before = new Set(was.owners.map(nameKey));
    const after = new Set(parcel.owners.map(nameKey));
    const change: ParcelChange = {
      parcelId: was.parcelId,
      propertyAddress: sameText(was.propertyAddress, parcel.propertyAddress)
        ? null
        : { from: was.propertyAddress, to: parcel.propertyAddress },
      ownersAdded: parcel.owners.filter((name) => !before.has(nameKey(name))),
      ownersRemoved: was.owners.filter((name) => !after.has(nameKey(name))),
    };
    if (change.propertyAddress || change.ownersAdded.length > 0 || change.ownersRemoved.length > 0) {
      changedParcels.push(change);
    } else {
      unchangedParcels++;
    }
  }
  const removedParcels = current.parcels.filter((parcel) => !incomingParcels.has(parcelKey(parcel.parcelId)));

  const currentOwners = new Map(current.owners.map((owner) => [nameKey(owner.name), owner]));
  const addedOwners: string[] = [];
  const changedOwners: OwnerChange[] = [];
  const keptEmails: string[] = [];
  for (const owner of incoming.owners) {
    const was = currentOwners.get(nameKey(owner.name));
    if (!was) {
      addedOwners.push(owner.name);
      continue;
    }
    const fields: OwnerField[] = [];
    if (was.name !== owner.name) fields.push("name");
    if (!sameText(was.mailingAddress, owner.mailingAddress)) fields.push("mailing address");
    if (owner.noticeEmail && (!was.noticeEmail || !sameEmail(was.noticeEmail, owner.noticeEmail))) {
      fields.push("notice e-mail");
    }
    if (!owner.noticeEmail && was.noticeEmail) keptEmails.push(was.name);
    if ((was.telephone ?? "") !== (owner.telephone ?? "")) fields.push("telephone");
    if (!sameRepresentatives(was.representatives, owner.representatives)) fields.push("representatives");
    if (fields.length > 0) changedOwners.push({ name: was.name, fields });
  }

  return {
    addedParcels,
    changedParcels,
    removedParcels,
    unchangedParcels,
    addedOwners,
    changedOwners,
    keptEmails,
    losingAccess: losingAccess(current, applyDiff(current, incoming)),
  };
}

/** The Roster after an upload: the file's contents, keeping notice e-mails it leaves blank. */
export function applyDiff(current: RosterContents, incoming: RosterContents): RosterContents {
  const currentOwners = new Map(current.owners.map((owner) => [nameKey(owner.name), owner]));
  return {
    parcels: incoming.parcels,
    owners: incoming.owners.map((owner) => ({
      ...owner,
      noticeEmail: owner.noticeEmail ?? currentOwners.get(nameKey(owner.name))?.noticeEmail ?? null,
    })),
  };
}

/** Whether a diff changes anything. */
export function diffChangesAnything(diff: RosterDiff): boolean {
  return (
    diff.addedParcels.length + diff.changedParcels.length + diff.removedParcels.length + diff.changedOwners.length > 0
  );
}

/** Whether a diff takes anything off: a Parcel, an owner from a Parcel, or a representative. */
export function diffRemovesAnything(diff: RosterDiff): boolean {
  return (
    diff.removedParcels.length > 0 ||
    diff.changedParcels.some((change) => change.ownersRemoved.length > 0) ||
    diff.losingAccess.length > 0
  );
}

function sameRepresentatives(a: Representative[], b: Representative[]): boolean {
  if (a.length !== b.length) return false;
  const byName = new Map(a.map((r) => [nameKey(r.name), r]));
  return b.every((r) => {
    const match = byName.get(nameKey(r.name));
    return match !== undefined && sameText(match.basis, r.basis) && match.name === r.name;
  });
}

// ---------------------------------------------------------------------------
// Reading an upload against the Roster
// ---------------------------------------------------------------------------

/**
 * An upload as the preview and the command both read it: parsed, checked
 * against revoked consents, and with the Roster's telephones kept when the file
 * has no Telephone column at all (an export made without contacts, D-061). A
 * Telephone column with a blank cell still clears that owner's number.
 */
export function readRosterUpload(
  text: string,
  { today, current, revoked, words }: { today: string; current: RosterContents; revoked: RevokedConsent[]; words: Words },
): ParsedRoster {
  const parsed = parseRoster(text, { today, words });
  if (!parsed.roster) return parsed;

  const revokedByName = new Map(revoked.map((r) => [nameKey(r.name), r]));
  const problems: CsvProblem[] = [];
  for (const owner of parsed.roster.owners) {
    const withdrawn = revokedByName.get(nameKey(owner.name));
    if (!owner.noticeEmail || !withdrawn) continue;
    const problem = consentAfterRevocationProblem(owner.noticeEmail, withdrawn);
    if (problem) problems.push({ row: null, message: `${problem} Leave ${owner.name}'s notice e-mail blank.` });
  }
  if (problems.length > 0) return { ...parsed, roster: null, problems };

  if (parsed.columns.has("telephone")) return parsed;
  const telephones = new Map(current.owners.map((owner) => [nameKey(owner.name), owner.telephone]));
  return {
    ...parsed,
    roster: {
      ...parsed.roster,
      owners: parsed.roster.owners.map((owner) => ({ ...owner, telephone: telephones.get(nameKey(owner.name)) ?? null })),
    },
  };
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/** The columns an export leaves out unless the Manager includes contacts (D-061). */
const CONTACT_COLUMNS: ReadonlySet<RosterColumnKey> = new Set([
  "noticeEmail",
  "emailConsentDate",
  "emailConsentSource",
  "telephone",
]);

/**
 * The Roster as a CSV in the template's columns, so it can be edited and
 * uploaded again: one row per Parcel and owner, and per representative of an
 * entity owner, in parcel-ID order. Without contacts, the e-mail and telephone
 * columns are left out altogether, with the consent date and source that go
 * with the e-mail (D-061); uploading it again keeps both on the Roster.
 */
export function rosterCsv(
  roster: RosterContents,
  { includeContacts, words }: { includeContacts: boolean; words: Words },
): string {
  const columns = rosterColumns(words).filter((column) => includeContacts || !CONTACT_COLUMNS.has(column.key));
  const owners = new Map(roster.owners.map((owner) => [nameKey(owner.name), owner]));
  const parcels = [...roster.parcels].sort((a, b) => a.parcelId.localeCompare(b.parcelId, "en", { numeric: true }));

  const lines: string[][] = [columns.map((column) => column.header)];
  for (const parcel of parcels) {
    for (const name of parcel.owners) {
      const owner = owners.get(nameKey(name))!;
      const representatives = owner.representatives.length > 0 ? owner.representatives : [null];
      for (const representative of representatives) {
        const cells: Record<RosterColumnKey, string> = {
          parcelId: parcel.parcelId,
          propertyAddress: parcel.propertyAddress,
          ownerName: owner.name,
          mailingAddress: owner.mailingAddress,
          representative: representative?.name ?? "",
          representativeBasis: representative?.basis ?? "",
          noticeEmail: owner.noticeEmail?.address ?? "",
          emailConsentDate: owner.noticeEmail?.consentedOn ?? "",
          emailConsentSource: owner.noticeEmail?.consentSource ?? "",
          telephone: owner.telephone ?? "",
        };
        lines.push(columns.map((column) => cells[column.key]));
      }
    }
  }
  return `${lines.map((line) => line.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
