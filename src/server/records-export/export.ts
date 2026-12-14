import { sql } from "kysely";

import { ownerContactsLaw } from "@/lib/association-documents";
import { formatInstant } from "@/lib/format";
import { wordsFor, type Words } from "@/lib/words";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { localDate } from "@/server/clock/calendar";
import { defineCommand } from "@/server/commands/command";
import type { Tx } from "@/server/db/database";
import { csvCell } from "@/server/roster/csv";
import { rosterCsv } from "@/server/roster/roster-csv";
import { loadRoster, rosterContents } from "@/server/roster/store";
import {
  aboutTable,
  associationColumn,
  EXPORTED_TABLES,
  FILES_TABLE,
  NEVER_EXPORTED_COLUMNS,
  type ExportedTable,
} from "./tables";

/**
 * The full records export (D-073): everything the Association keeps here, so
 * it never loses its Official Records. Any Manager may run it at any time, and
 * it still runs once the Association has left. It writes nothing but its audit
 * entry. Owners' e-mail addresses and telephone numbers are left out unless the
 * Manager includes them, and the audit entry says which (D-061).
 *
 * The command reads every record in one transaction and hands back the
 * export's text documents and the list of its files. The files' bytes are read
 * afterwards, one at a time, as the archive is streamed to the Manager.
 */

export interface RecordsExport {
  /** The archive's name. */
  fileName: string;
  /** README, CSVs: the export's text, by path. */
  documents: { path: string; text: string }[];
  /** Every kept file, by its path in the export and where it is in storage. */
  files: { path: string; storageKey: string; sizeBytes: number }[];
}

export const exportRecords = defineCommand<{ associationId: string; includeContacts: boolean }, RecordsExport>({
  name: "records.export",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  readsOnly: true,
  async execute({ tx, actor, now, associationId }, { includeContacts }) {
    const association = await tx
      .selectFrom("association")
      .select(["legalName", "subdomain", "timeZone", "governingChapter"])
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();
    const words = wordsFor(association.governingChapter as GoverningChapter);

    const tables: { spec: ExportedTable; rows: number; text: string }[] = [];
    for (const spec of EXPORTED_TABLES) {
      const { columns, rows } = await readTable(tx, associationId, spec, includeContacts);
      if (spec.condominiumOnly && association.governingChapter !== "718" && rows.length === 0) continue;
      tables.push({ spec, rows: rows.length, text: toCsv(columns, rows) });
    }

    const kept = await readTable(tx, associationId, FILES_TABLE, includeContacts);
    const files = (
      await tx
        .selectFrom("storedFile")
        .select(["id", "storageKey", "contentType", "fileName", "sizeBytes"])
        .where("associationId", "=", associationId)
        .orderBy("storedAt")
        .orderBy("id")
        .execute()
    ).map((file) => ({
      id: file.id,
      path: filePath(file),
      storageKey: file.storageKey,
      sizeBytes: Number(file.sizeBytes),
    }));
    const paths = new Map(files.map((file) => [file.id, file.path]));
    const fileIndex = toCsv(
      [...kept.columns, "path"],
      kept.rows.map((row) => ({ ...row, path: paths.get(row.id as string) ?? "" })),
    );

    const roster = rosterCsv(rosterContents(await loadRoster(tx, associationId)), { includeContacts, words });
    const day = localDate(now, association.timeZone);
    const readme = readmeText({
      legalName: association.legalName,
      preparedAt: formatInstant(now, association.timeZone),
      preparedBy: actor.name,
      includeContacts,
      tables: tables.map(({ spec, rows }) => ({
        path: spec.path,
        about: aboutTable(spec, words),
        rows,
      })),
      files: files.length,
      words,
    });

    return {
      output: {
        fileName: `${association.subdomain}-records-${day}${includeContacts ? "-with-contacts" : ""}.zip`,
        documents: [
          { path: "README.txt", text: readme },
          { path: "roster/roster.csv", text: roster },
          ...tables.map(({ spec, text }) => ({ path: spec.path, text })),
          { path: FILES_TABLE.path, text: fileIndex },
        ],
        files: files.map(({ path, storageKey, sizeBytes }) => ({ path, storageKey, sizeBytes })),
      },
      audit: {
        includeContacts,
        records: tables.reduce((sum, { rows }) => sum + rows, 0),
        files: files.length,
        fileBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
      },
    };
  },
});

type Row = Record<string, unknown>;

/**
 * Every row of one table for the Association, in its order, with the columns
 * it exports. The columns come from the database, so an empty table still has
 * its header and a new column is exported without a change here.
 */
async function readTable(
  tx: Tx,
  associationId: string,
  spec: ExportedTable,
  includeContacts: boolean,
): Promise<{ columns: string[]; rows: Row[] }> {
  const left = new Set([...NEVER_EXPORTED_COLUMNS, ...(includeContacts ? [] : (spec.contactColumns ?? []))]);
  const { rows: described } = await sql<{ column: string }>`
    select column_name as column from information_schema.columns
    where table_schema = 'public' and table_name = ${spec.table}
    order by ordinal_position
  `.execute(tx);
  if (described.length === 0) throw new Error(`The records export names ${spec.table}, which isn't a table.`);
  const columns = described.map((c) => c.column).filter((column) => !left.has(column));

  // As JSON text, so the column names stay as the database has them.
  const { rows } = await sql<{ row: string }>`
    select row_to_json(t)::text as row
    from ${sql.table(`public.${spec.table}`)} as t
    where ${sql.ref(`t.${associationColumn(spec.table)}`)} = ${associationId}
    order by ${sql.join(spec.orderBy.map((column) => sql.ref(`t.${column}`)))}
  `.execute(tx);
  return { columns, rows: rows.map(({ row }) => JSON.parse(row) as Row) };
}

/** A CSV with a header row; a column a row lacks is empty, so a left-out column never leaks. */
export function toCsv(columns: readonly string[], rows: readonly Row[]): string {
  const lines = [columns.map(csvCell), ...rows.map((row) => columns.map((column) => csvCell(cellText(row[column]))))];
  return `${lines.map((line) => line.join(",")).join("\r\n")}\r\n`;
}

/** A value as a CSV cell's text: empty for null, JSON for a list or an object. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

const EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/**
 * Where a kept file sits in the export: in a folder named by its id, which the
 * CSVs refer to it by, under its own name or one made from its type.
 */
export function filePath(file: { id: string; contentType: string; fileName: string | null }): string {
  const own = (file.fileName ?? "")
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, "_")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 150);
  return `files/${file.id}/${own || `file.${EXTENSIONS[file.contentType] ?? "bin"}`}`;
}

function readmeText({
  legalName,
  preparedAt,
  preparedBy,
  includeContacts,
  tables,
  files,
  words,
}: {
  legalName: string;
  preparedAt: string;
  preparedBy: string;
  includeContacts: boolean;
  tables: { path: string; about: string; rows: number }[];
  files: number;
  words: Words;
}): string {
  const width = Math.max(...tables.map((t) => t.path.length), FILES_TABLE.path.length);
  const line = (path: string, about: string) => `  ${path.padEnd(width)}  ${about}`;
  return [
    `Records export: ${legalName}`,
    "",
    `Prepared ${preparedAt} by ${preparedBy}, from Mercurius HOA.`,
    includeContacts
      ? `Owners' e-mail addresses and telephone numbers are INCLUDED. Keep this export private: they are not accessible to other owners (${ownerContactsLaw(words.chapter)}).`
      : "Owners' e-mail addresses and telephone numbers are left out (D-061).",
    "",
    "Every record the Association keeps in Mercurius HOA, with every version, and every file kept for it.",
    "Each CSV is one kind of record, oldest first. Times are in UTC; amounts ending _cents are in cents.",
    "A column ending _file_id names a file: files/index.csv gives where it sits in files/.",
    "A cell that would start a spreadsheet formula (=, +, -, @, a tab or a carriage return) has a ' in front of it in these CSVs,",
    "so a spreadsheet shows it as text; the records themselves are unchanged. Uploading roster/roster.csv again takes the ' off.",
    "",
    line("roster/roster.csv", "The Roster as it stands, in the columns its upload takes"),
    ...tables.map((t) => line(t.path, `${t.about} (${t.rows} ${t.rows === 1 ? "row" : "rows"})`)),
    line(FILES_TABLE.path, `${aboutTable(FILES_TABLE, words)} (${files} ${files === 1 ? "file" : "files"})`),
    "",
  ].join("\r\n");
}
