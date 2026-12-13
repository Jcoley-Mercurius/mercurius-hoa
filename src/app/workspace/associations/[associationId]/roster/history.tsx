import { formatInstant } from "@/lib/format";
import type { Words } from "@/lib/words";
import type { AuditEntry } from "@/server/associations/queries";

type Detail = Record<string, unknown>;

const list = (value: unknown) => (Array.isArray(value) ? (value as string[]) : []);

/** An owner edit's fields, as the change log names them. */
const OWNER_FIELDS: Record<string, string> = {
  name: "name",
  mailingAddress: "mailing address",
  // Entries from before consent had its own command (ticket 12) name these too.
  noticeEmail: "notice e-mail",
  emailConsentedOn: "consent date",
  emailConsentSource: "consent source",
  telephone: "telephone",
};

/** What a Roster change did, in a few words. E-mail and telephone are named, never shown (D-061). */
function describe(entry: AuditEntry, { parcel, parcels }: Words): string {
  const d = (entry.detail ?? {}) as Detail;
  switch (entry.command) {
    case "roster.apply_upload": {
      const parts = [
        `${list(d.parcelsAdded).length} ${parcels} added`,
        `${list(d.parcelsChanged).length} changed`,
        `${list(d.parcelsRemoved).length} removed`,
      ];
      return `Uploaded the Roster CSV: ${parts.join(", ")}`;
    }
    case "roster.add_parcel":
      return `Added ${parcel} ${d.parcel}, owned by ${d.owner}`;
    case "roster.edit_parcel":
      return `Changed ${parcel} ${d.parcel}`;
    case "roster.remove_parcel":
      return `Took ${parcel} ${d.parcel} off the Roster`;
    case "roster.add_owner":
      return `Added ${d.owner} as an owner of ${parcel} ${d.parcel}`;
    case "roster.remove_owner":
      return `Took ${d.owner} off ${parcel} ${d.parcel}`;
    case "roster.edit_owner": {
      // In the edit form's order: the stored detail (jsonb) sorts its keys by length.
      const changed = Object.keys((d.changes ?? {}) as Detail);
      const fields = Object.entries(OWNER_FIELDS)
        .filter(([field]) => changed.includes(field))
        .map(([, label]) => label);
      return `Changed ${d.owner}'s ${fields.join(", ")}`;
    }
    case "roster.record_email_consent":
      return d.replaces && (d.replaces as Detail).revokedOn
        ? `Recorded ${d.owner}'s new e-mail consent, signed ${d.consentedOn}, after the revocation of ${(d.replaces as Detail).revokedOn}`
        : d.noticeEmail === "added"
          ? `Recorded ${d.owner}'s e-mail consent, signed ${d.consentedOn}`
          : `Corrected ${d.owner}'s e-mail consent on file, signed ${d.consentedOn}`;
    case "roster.revoke_email_consent":
      return `Recorded ${d.owner}'s revocation of e-mail consent: consent given ${d.consentedOn}, revoked ${d.revokedOn} (${d.revocationSource}). The e-mail was deleted`;
    case "roster.export":
      return d.includeContacts
        ? "Exported the Roster, with notice e-mails and telephones"
        : "Exported the Roster, without notice e-mails or telephones";
    case "roster.add_representative":
      return `Added ${d.representative} as a representative of ${d.owner}`;
    case "roster.remove_representative":
      return `Removed ${d.representative} as a representative of ${d.owner}`;
    default:
      return entry.command;
  }
}

/** The latest Roster changes, newest first, with who made them, when, and why. */
export function RosterHistory({ entries, timeZone, words }: { entries: AuditEntry[]; timeZone: string; words: Words }) {
  if (entries.length === 0) return <p>No changes yet.</p>;
  return (
    <ol className="space-y-3">
      {entries.map((entry, i) => {
        const d = (entry.detail ?? {}) as Detail;
        const losing = list(d.losingAccess);
        return (
          <li key={i} className="border-l-4 border-border pl-4">
            <p className="font-semibold">{describe(entry, words)}</p>
            {losing.length > 0 && <p>Ended Owner Area access for {losing.join(", ")}, confirmed.</p>}
            {typeof d.reason === "string" && <p>Reason: {d.reason}</p>}
            <p className="text-muted-foreground">
              {entry.actor.name}, {formatInstant(entry.occurredAt, timeZone)}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
