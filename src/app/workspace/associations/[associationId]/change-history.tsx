import { formatInstant } from "@/lib/format";
import { describeChapterChange } from "@/lib/mercurius-activity";
import { formatDollars } from "@/lib/money";
import type { AuditEntry } from "@/server/associations/queries";
import type { Words } from "@/lib/words";
import { recordFieldLabel } from "./record-fields";

type Detail = Record<string, unknown>;

/** What an audit entry did, in a few words. */
function describe(entry: AuditEntry, words: Words): string {
  const detail = (entry.detail ?? {}) as Detail;
  switch (entry.command) {
    case "association.create":
      return "Set up the Association";
    case "association.change_chapter":
      return describeChapterChange(detail);
    case "association.edit_record": {
      const fields = Object.keys((detail.changes ?? {}) as Detail).map((field) => recordFieldLabel(field, words));
      return `Changed: ${[...new Set(fields)].join("; ")}`;
    }
    case "association.record_budget":
      return `Recorded the fiscal year ${detail.fiscalYear} budget: ${formatDollars(Number(detail.amountCents))}`;
    case "association.set_homepage_photo":
      return detail.photo ? "Changed the homepage photo" : "Changed the homepage photo's description";
    case "association.remove_homepage_photo":
      return "Removed the homepage photo";
    case "association.launch": {
      const previous =
        detail.previousWebsite === "none"
          ? "; no previous website"
          : typeof detail.previousWebsite === "string"
            ? `; previous website ${detail.previousWebsite}`
            : "";
      return `Launched the Public Site and Owner Area, authorised by ${String(detail.authorisingDirector)}${previous}`;
    }
    case "association.take_offline":
      return `Took the Public Site and Owner Area offline, authorised by ${String(detail.authorisingDirector)}: ${String(detail.reason)}`;
    case "association.tick_launch_contracts":
      return "Ticked that the current contracts are entered, including the management agreement";
    case "association.reset_demo":
      return detail.replaces
        ? "Reset the demo: this fresh copy of the seed took over its address and its Managers"
        : "Reset the demo: a fresh copy of the seed took over its address and its Managers";
    case "records.export":
      return detail.includeContacts
        ? "Downloaded the records export, with owners' e-mail addresses and telephone numbers"
        : "Downloaded the records export, without owners' e-mail addresses and telephone numbers";
    default:
      return entry.command;
  }
}

/** The latest changes to the Association record, newest first (D-069: every change is logged). */
export function ChangeHistory({ entries, timeZone, words }: { entries: AuditEntry[]; timeZone: string; words: Words }) {
  if (entries.length === 0) return <p>No changes yet.</p>;
  return (
    <ol className="space-y-3">
      {entries.map((entry, i) => (
        <li key={i} className="border-l-4 border-border pl-4">
          <p className="font-semibold">{describe(entry, words)}</p>
          <p className="text-muted-foreground">
            {entry.actor.name}, {formatInstant(entry.occurredAt, timeZone)}
          </p>
        </li>
      ))}
    </ol>
  );
}
