import { wordsFor, type Words } from "@/lib/words";
import { readCsvTable, type CsvColumn, type CsvProblem } from "@/server/roster/csv";
import { isEmailAddress, nameKey, parcelKey } from "@/server/roster/roster-csv";
import type { StoredRoster } from "@/server/roster/store";
import type { RosterPerson } from "./access";

/**
 * The bulk-invite CSV (D-146): its own file of parcel identification, owner name
 * and e-mail, read with the Roster's parser and matched to the Roster with an
 * error preview. Pure; the command loads the Roster and sends what this decides.
 *
 * Each row names a person on the Roster through a Parcel they hold: an owner who
 * is a person, or a current representative of an entity owner (D-059). With no
 * e-mail, the invitation goes to the owner's notice e-mail. Either way the
 * address is kept only on the invitation, as access history: the Roster never
 * changes. A person on several rows (an owner of two Parcels) is invited once.
 */

export const BULK_INVITE_COLUMNS = [
  // Either chapter's header is read (D-257).
  { key: "parcelId", header: "Parcel ID", aliases: ["Unit ID"], required: true },
  { key: "ownerName", header: "Owner name", required: true },
  { key: "email", header: "E-mail", required: false },
] as const satisfies readonly CsvColumn<string>[];

export type BulkInviteColumnKey = (typeof BULK_INVITE_COLUMNS)[number]["key"];

/** The columns as an Association's template names them: "Unit ID" in a condominium (D-257). */
export function bulkInviteColumns(words: Words): readonly CsvColumn<BulkInviteColumnKey>[] {
  return BULK_INVITE_COLUMNS.map((column) =>
    column.key === "parcelId" ? { ...column, header: `${words.parcel} ID`, aliases: ["Parcel ID", "Unit ID"] } : column,
  );
}

/** The template's header row, in the chapter's words. */
export function bulkInviteTemplate(words: Words): string {
  return `${bulkInviteColumns(words).map((column) => column.header).join(",")}\r\n`;
}

/** Chapter 720's template header row. Either chapter reads it. */
export const BULK_INVITE_TEMPLATE = bulkInviteTemplate(wordsFor("720"));

export interface BulkInvitation {
  person: RosterPerson;
  name: string;
  /** The entity, for a representative. */
  onBehalfOf: string | null;
  email: string;
  /** Where the address came from: the file, or the Roster's notice e-mail. */
  emailFrom: "file" | "notice_email";
  /** Whether an earlier invitation is still open: this one replaces it. */
  replacesOpenInvitation: boolean;
  /** The spreadsheet rows naming them. */
  rows: number[];
}

export interface BulkInvitePlan {
  rowCount: number;
  /** Every problem in the file; nothing is sent while there are any. */
  problems: CsvProblem[];
  /** Who would be invited, in file order. */
  invitations: BulkInvitation[];
  /** People the file names who already have a login: left out, not a problem. */
  alreadyHaveLogin: { name: string; onBehalfOf: string | null; rows: number[] }[];
}

/** A person on the Roster as a key: one login per person (D-059). */
export function personKey(person: RosterPerson): string {
  return "ownerId" in person ? `owner:${person.ownerId}` : `representative:${person.representativeId}`;
}

export interface BulkInviteContext {
  roster: StoredRoster;
  /** Keys (personKey) of the people who already have a login here. */
  withLogin: ReadonlySet<string>;
  /** Keys of the people with an open invitation. */
  invitedOpen: ReadonlySet<string>;
  /** The Association's word for a Parcel (D-257). */
  words: Words;
}

interface Matched {
  person: RosterPerson;
  name: string;
  onBehalfOf: string | null;
  /** The notice e-mail to fall back to: an owner's own, never an entity's for its representative. */
  noticeEmail: string | null;
  rows: number[];
  email: string | null;
}

export function readBulkInvite(csv: string, { roster, withLogin, invitedOpen, words }: BulkInviteContext): BulkInvitePlan {
  const table = readCsvTable(csv, bulkInviteColumns(words));
  const problems: CsvProblem[] = [...table.problems];

  const parcels = new Map(
    roster.parcels.filter((parcel) => parcel.removedAt === null).map((parcel) => [parcelKey(parcel.parcelId), parcel]),
  );
  const owners = new Map(roster.owners.map((owner) => [owner.id, owner]));
  const matched = new Map<string, Matched>();

  for (const { row, cells } of table.rows) {
    if (!cells.parcelId) {
      problems.push({ row, message: `The ${words.parcel.toLowerCase()} ID is missing.` });
      continue;
    }
    if (!cells.ownerName) {
      problems.push({ row, message: "The owner name is missing." });
      continue;
    }
    const email = cells.email ? cells.email.toLowerCase() : null;
    if (email && !isEmailAddress(email)) {
      problems.push({ row, message: `"${cells.email}" isn't an e-mail address.` });
      continue;
    }
    const parcel = parcels.get(parcelKey(cells.parcelId));
    if (!parcel) {
      problems.push({ row, message: `${words.parcel} ${cells.parcelId} isn't on the Roster.` });
      continue;
    }

    const holders = roster.holdings.filter((h) => h.parcelId === parcel.id).map((h) => owners.get(h.ownerId)!);
    const wanted = nameKey(cells.ownerName);
    const owner = holders.find((o) => nameKey(o.name) === wanted);
    const representative = holders
      .flatMap((o) => o.representatives.map((r) => ({ owner: o, representative: r })))
      .find(({ representative: r }) => nameKey(r.name) === wanted);

    let found: Omit<Matched, "rows" | "email">;
    if (owner && owner.representatives.length > 0) {
      problems.push({
        row,
        message: `${owner.name} is an entity. Name one of its representatives instead (${owner.representatives.map((r) => r.name).join(", ")}); each has their own login.`,
      });
      continue;
    } else if (owner) {
      found = { person: { ownerId: owner.id }, name: owner.name, onBehalfOf: null, noticeEmail: owner.noticeEmail };
    } else if (representative) {
      found = {
        person: { representativeId: representative.representative.id },
        name: representative.representative.name,
        onBehalfOf: representative.owner.name,
        noticeEmail: null,
      };
    } else {
      const names = holders.flatMap((o) => (o.representatives.length > 0 ? o.representatives.map((r) => r.name) : [o.name]));
      problems.push({
        row,
        message: `${cells.ownerName} isn't an owner of ${words.parcel} ${parcel.parcelId} on the Roster${names.length > 0 ? ` (${names.join(", ")})` : ""}.`,
      });
      continue;
    }

    const key = personKey(found.person);
    const earlier = matched.get(key);
    if (earlier) {
      if (email && earlier.email && email !== earlier.email) {
        problems.push({
          row,
          message: `${found.name} is on row ${earlier.rows[0]} with a different e-mail. Give them one address.`,
        });
        continue;
      }
      earlier.rows.push(row);
      earlier.email ??= email;
    } else {
      matched.set(key, { ...found, rows: [row], email });
    }
  }

  const invitations: BulkInvitation[] = [];
  const alreadyHaveLogin: BulkInvitePlan["alreadyHaveLogin"] = [];
  const byAddress = new Map<string, BulkInvitation>();
  for (const [key, person] of matched) {
    if (withLogin.has(key)) {
      alreadyHaveLogin.push({ name: person.name, onBehalfOf: person.onBehalfOf, rows: person.rows });
      continue;
    }
    const email = person.email ?? person.noticeEmail;
    if (!email) {
      problems.push({
        row: person.rows[0]!,
        message: person.onBehalfOf
          ? `${person.name} needs an e-mail: a representative is never invited at the entity's notice e-mail.`
          : `${person.name} has no notice e-mail on the Roster, so this row needs an e-mail.`,
      });
      continue;
    }
    const invitation: BulkInvitation = {
      person: person.person,
      name: person.name,
      onBehalfOf: person.onBehalfOf,
      email,
      emailFrom: person.email ? "file" : "notice_email",
      replacesOpenInvitation: invitedOpen.has(key),
      rows: person.rows,
    };
    // One login per person (D-059): joint owners sharing an address would share one.
    const sharing = byAddress.get(email);
    if (sharing) {
      problems.push({
        row: person.rows[0]!,
        message: `${email} is also ${sharing.name}'s, on row ${sharing.rows[0]}. Each person needs their own login e-mail.`,
      });
      continue;
    }
    byAddress.set(email, invitation);
    invitations.push(invitation);
  }

  if (table.rows.length === 0 && problems.length === 0) {
    problems.push({ row: null, message: "The file has no rows below its header." });
  }
  problems.sort((a, b) => (a.row ?? 0) - (b.row ?? 0));
  return { rowCount: table.rows.length, problems, invitations, alreadyHaveLogin };
}
