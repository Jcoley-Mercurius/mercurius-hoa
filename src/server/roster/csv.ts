/**
 * Reading a CSV a Manager made in a spreadsheet: the shared parser shape for the
 * Roster upload (D-056) and the bulk-invite CSV (D-146). Writing a cell of any
 * CSV the app hands out, guarded so a spreadsheet won't run it (D-237). Pure.
 *
 * Each caller names its columns. The reader matches headers loosely ("Parcel ID",
 * "parcel_id" and "PARCEL-ID" are the same column), refuses a header it doesn't
 * know rather than quietly dropping its values, and reports every problem with
 * the spreadsheet row it is on (the header is row 1), so the error preview can
 * list them all before anything is saved.
 */

export interface CsvColumn<Key extends string> {
  key: Key;
  /** The header as the template writes it. */
  header: string;
  /** Other headers read as this column, such as "Unit ID" for "Parcel ID" (D-257). */
  aliases?: readonly string[];
  required: boolean;
}

export interface CsvProblem {
  /** The spreadsheet row, counting the header as row 1; null for the file as a whole. */
  row: number | null;
  message: string;
}

export interface CsvRow<Key extends string> {
  row: number;
  /** Every column's cell, trimmed, without an export's formula guard (D-237); empty when the row leaves it blank. */
  cells: Record<Key, string>;
}

export interface CsvTable<Key extends string> {
  rows: CsvRow<Key>[];
  problems: CsvProblem[];
  /** The columns the header row has. */
  present: Set<Key>;
}

/**
 * The largest file either upload takes: several times any Association's Roster
 * (120 Parcels is about 15 KB), and under the 1 MB a Workspace form may send.
 */
export const MAX_CSV_BYTES = 900 * 1024;

/** A cell a spreadsheet would read as a formula, or as the start of one (D-237). */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * A cell of a CSV the app writes: a `'` before a cell a spreadsheet would read
 * as a formula (D-237), then quoted when it holds a comma, quote or line break.
 * Only the exported copy changes; the record as stored never does.
 */
export function csvCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * A cell as read back: the one `'` that `csvCell` put before a guarded cell is
 * taken off, so an exported file uploads again unchanged. A `'` before anything
 * else is the cell's own.
 */
export function unguardedCell(cell: string): string {
  return cell.startsWith("'") && FORMULA_START.test(cell.slice(1)) ? cell.slice(1) : cell;
}

/** Reads a CSV into rows of the named columns, with every problem found. */
export function readCsvTable<Key extends string>(text: string, columns: readonly CsvColumn<Key>[]): CsvTable<Key> {
  const { records, unterminated } = splitRecords(text);
  const problems: CsvProblem[] = [];
  if (unterminated !== null) {
    problems.push({
      row: unterminated,
      message: "A quoted cell starting on this row never closes its quotes, so the rest of the file can't be read.",
    });
  }

  const headerIndex = records.findIndex((record) => !isBlank(record.cells));
  if (headerIndex < 0) {
    problems.push({ row: null, message: "The file is empty. Use the template, with its header row." });
    return { rows: [], problems, present: new Set() };
  }
  const header = records[headerIndex]!;

  // Which column each position holds, or null for a blank header cell.
  const byHeader = new Map(
    columns.flatMap((column) => [column.header, ...(column.aliases ?? [])].map((name) => [headerKey(name), column] as const)),
  );
  const positions: (Key | null)[] = [];
  const seen = new Set<Key>();
  for (const cell of header.cells) {
    const name = cell.trim();
    if (name === "") {
      positions.push(null);
      continue;
    }
    const column = byHeader.get(headerKey(name));
    if (!column) {
      problems.push({ row: header.row, message: `"${name}" isn't a column in the template.` });
      positions.push(null);
    } else if (seen.has(column.key)) {
      problems.push({ row: header.row, message: `The "${column.header}" column appears twice.` });
      positions.push(null);
    } else {
      seen.add(column.key);
      positions.push(column.key);
    }
  }
  for (const column of columns) {
    if (column.required && !seen.has(column.key)) {
      problems.push({ row: header.row, message: `The "${column.header}" column is missing.` });
    }
  }

  const rows: CsvRow<Key>[] = [];
  for (const record of records.slice(headerIndex + 1)) {
    if (isBlank(record.cells)) continue;
    const cells = Object.fromEntries(columns.map((column) => [column.key, ""])) as Record<Key, string>;
    record.cells.forEach((cell, index) => {
      const key = positions[index];
      if (key) cells[key] = unguardedCell(cell.trim()).trim();
      else if (index >= header.cells.length && cell.trim() !== "") {
        problems.push({ row: record.row, message: "This row has more cells than the header has columns." });
      }
    });
    rows.push({ row: record.row, cells });
  }
  // One problem per row is enough for cells past the header.
  return { rows, problems: dedupe(problems), present: seen };
}

/** A header as matched: letters and digits only, lower-case. */
function headerKey(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isBlank(cells: string[]): boolean {
  return cells.every((cell) => cell.trim() === "");
}

function dedupe(problems: CsvProblem[]): CsvProblem[] {
  const seen = new Set<string>();
  return problems.filter((problem) => {
    const key = `${problem.row}\u0000${problem.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * RFC 4180 records: commas between cells, double quotes around a cell that holds
 * a comma, quote or line break, and "" for a quote inside one. Accepts CRLF, LF
 * or CR line ends and a leading byte-order mark, as spreadsheets write them.
 * Each record keeps the spreadsheet row it is (its first line, from 1).
 */
function splitRecords(text: string): { records: { row: number; cells: string[] }[]; unterminated: number | null } {
  const source = text.startsWith("﻿") ? text.slice(1) : text;
  const records: { row: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let quoteStartRow = 0;
  let row = 1;
  let recordRow = 1;
  let atRecordStart = true;

  const endCell = () => {
    cells.push(cell);
    cell = "";
  };
  const endRecord = () => {
    endCell();
    records.push({ row: recordRow, cells });
    cells = [];
    atRecordStart = true;
  };

  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (atRecordStart) {
      recordRow = row;
      atRecordStart = false;
    }
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        if (char === "\n" || (char === "\r" && source[i + 1] !== "\n")) row++;
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell.trim() === "") {
      // A quote opens a quoted cell only at its start (spaces before it are dropped).
      cell = "";
      quoted = true;
      quoteStartRow = row;
    } else if (char === ",") {
      endCell();
    } else if (char === "\r" || char === "\n") {
      if (char === "\r" && source[i + 1] === "\n") i++;
      endRecord();
      row++;
    } else {
      cell += char;
    }
  }
  if (quoted) return { records, unterminated: quoteStartRow };
  if (!atRecordStart) endRecord();
  return { records, unterminated: null };
}
