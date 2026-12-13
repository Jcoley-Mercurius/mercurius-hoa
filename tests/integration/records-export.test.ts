import { createHash } from "node:crypto";

import { strFromU8, strToU8, unzipSync } from "fflate";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { databaseUrl } from "@/server/env";
import { createFileStore } from "@/server/files/file-store";
import { exportRecords, type RecordsExport } from "@/server/records-export/export";
import { associationColumn, EXPORTED_TABLES, FILES_TABLE, NOT_EXPORTED } from "@/server/records-export/tables";
import { zipStream } from "@/server/records-export/zip";
import { DANA_WHITFIELD, seedHeronReach } from "@/seed/heron-reach";
import { createTestAssociation, invitedManager, testServices, uniqueSubdomain } from "./support";

/**
 * Ticket 44 (#71): a Manager downloads the Association's full records export
 * at any time (D-061, D-073). Run against the Heron Reach demo, which has a
 * record of every kind; files are on the local Storage.
 */

vi.setConfig({ testTimeout: 120_000 });

const database = createDatabase();
const files = createFileStore();
// As the database's owner, to see every table and count rows the way the export should.
const owner = new pg.Client({ connectionString: databaseUrl() });
afterAll(async () => {
  await database.close();
  await owner.end();
});

const R = new Date("2026-11-16T19:00:00Z");
let associationId: string;
let run: ReturnType<typeof createCommandRunner>;

beforeAll(async () => {
  await owner.connect();
  const clock = new FakeClock(R);
  ({ associationId } = await seedHeronReach({ database, clock, resetMoment: R, subdomain: uniqueSubdomain("heronreach") }));
  clock.set(R);
  run = createCommandRunner({ database, clock });
}, 120_000);

/** The export as the Manager downloads it, unpacked. */
async function download(includeContacts: boolean) {
  const exported = await run(exportRecords, DANA_WHITFIELD, { associationId, includeContacts });
  const archive = await new Response(
    zipStream(
      [
        ...exported.documents.map((d) => ({ path: d.path, content: strToU8(d.text), compress: true })),
        ...exported.files.map((f) => ({ path: f.path, content: () => files.readKept(f.storageKey) })),
      ],
      { modified: R },
    ),
  ).arrayBuffer();
  const entries = unzipSync(new Uint8Array(archive));
  const text = (path: string) => strFromU8(entries[path] ?? new Uint8Array());
  return { exported, entries, text };
}

/** A CSV's rows as objects, by its header. Good enough for the export's own output, whose lines end \r\n. */
function parseCsv(csv: string): Record<string, string>[] {
  const records: string[][] = [];
  let field = "";
  let record: string[] = [];
  let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i]!;
    if (quoted && c === '"' && csv[i + 1] === '"') {
      field += '"';
      i++;
    } else if (c === '"') {
      quoted = !quoted;
    } else if (!quoted && c === ",") {
      record.push(field);
      field = "";
    } else if (!quoted && c === "\r" && csv[i + 1] === "\n") {
      records.push([...record, field]);
      record = [];
      field = "";
      i++;
    } else {
      field += c;
    }
  }
  const [header, ...rows] = records;
  return rows.map((row) => Object.fromEntries(header!.map((column, i) => [column, row[i]!])));
}

describe("the full records export", () => {
  it("names every table in the database, exported or left out with a reason", async () => {
    const { rows } = await owner.query<{ table_name: string }>(
      "select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'",
    );
    const named = [...EXPORTED_TABLES.map((t) => t.table), FILES_TABLE.table, ...Object.keys(NOT_EXPORTED)];
    expect(new Set(named).size).toBe(named.length);
    expect([...named].sort()).toEqual(rows.map((r) => r.table_name).sort());
  });

  it("holds every record of every kind, every version included, and every file", async () => {
    // Counted before the export, which adds its own audit entry once it has read the log.
    const counts = new Map<string, number>();
    for (const { table, path } of EXPORTED_TABLES) {
      const { rows } = await owner.query<{ count: string }>(
        `select count(*) from public.${table} where ${associationColumn(table)} = $1`,
        [associationId],
      );
      counts.set(path, Number(rows[0]!.count));
    }

    const { exported, entries, text } = await download(false);
    for (const [path, count] of counts) expect(parseCsv(text(path)), path).toHaveLength(count);

    // The seed has a record of each kind the ticket names, with versions.
    const rowsOf = (path: string) => parseCsv(text(path));
    for (const path of [
      "notices/notice-versions.csv",
      "notices/affidavits.csv",
      "documents/document-versions.csv",
      "contracts/contract-versions.csv",
      "bid-requests/bids.csv",
      "roster/owners.csv",
      "access-history/access-requests.csv",
      "access-history/owner-invitations.csv",
      "audit-log.csv",
    ]) {
      expect(rowsOf(path).length, path).toBeGreaterThan(0);
    }
    expect(rowsOf("bid-requests/bids.csv").some((bid) => bid.version === "2")).toBe(true);
    // A condominium's launch lines aren't Heron Reach's: its export keeps the files it had (D-255, D-269).
    expect(entries["association/launch-condominium-lines-checked.csv"]).toBeUndefined();

    // Every file, byte for byte, where the index says.
    const index = rowsOf(FILES_TABLE.path);
    const { rows: stored } = await owner.query<{ id: string }>("select id from public.stored_file where association_id = $1", [
      associationId,
    ]);
    expect(index.map((f) => f.id).sort()).toEqual(stored.map((f) => f.id).sort());
    expect(exported.files).toHaveLength(stored.length);
    for (const file of index) {
      const bytes = entries[file.path!];
      expect(bytes, file.path).toBeDefined();
      expect(createHash("sha256").update(bytes!).digest("hex")).toBe(file.sha256);
      expect(file).not.toHaveProperty("storage_key");
    }

    // Each affidavit's signed file is there (D-092, L-15).
    for (const affidavit of rowsOf("notices/affidavits.csv")) {
      expect(index.find((f) => f.id === affidavit.file_id)?.path).toMatch(/^files\//);
    }

    // No token hash leaves the app.
    expect(text("access-history/owner-invitations.csv")).not.toContain("token_hash");
    expect(text("board-packets/share-links.csv")).not.toContain("token_hash");

    expect(text("README.txt")).toContain("Owners' e-mail addresses and telephone numbers are left out");
    expect(exported.fileName).toMatch(/^heronreach-[0-9a-f]{8}-records-2026-11-16\.zip$/);
  });

  it("leaves owners' e-mail addresses and telephone numbers out unless the Manager includes them", async () => {
    const contacts = await ownerContacts();
    expect(contacts.length).toBeGreaterThan(0);

    const without = await download(false);
    const everything = (d: { exported: RecordsExport }) => d.exported.documents.map((doc) => doc.text).join("\n");
    for (const value of contacts) expect(everything(without), value).not.toContain(value);
    expect(parseCsv(without.text("roster/owners.csv"))[0]).not.toHaveProperty("notice_email");
    expect(parseCsv(without.text("roster/owners.csv"))[0]).not.toHaveProperty("telephone");
    expect(parseCsv(without.text("roster/owners.csv"))[0]).toHaveProperty("email_consented_on");
    expect(parseCsv(without.text("access-history/access-requests.csv"))[0]).not.toHaveProperty("email");
    expect(parseCsv(without.text("access-history/owner-invitations.csv"))[0]).not.toHaveProperty("email");
    expect(without.text("roster/roster.csv").split("\r\n")[0]).not.toContain("Notice e-mail");

    const included = await download(true);
    for (const value of contacts) expect(everything(included), value).toContain(value);
    expect(included.text("roster/roster.csv").split("\r\n")[0]).toContain("Notice e-mail");
    expect(included.text("README.txt")).toContain("are INCLUDED");
    expect(included.exported.fileName).toMatch(/-with-contacts\.zip$/);
  });

  it("guards a cell a spreadsheet would read as a formula, and says so, leaving the record as it is", async () => {
    // As the public form would keep it, word for word; inserted directly, since the form shows its own statement.
    const statement = '=HYPERLINK("https://example.test","I own the Parcel")';
    const { rows } = await owner.query<{ id: string }>(
      `insert into public.access_request (association_id, channel, recorded_at, received_on, name, property_address, email, statement)
       values ($1, 'online', $2, '2026-11-16', '@Mallory', '-9 Egret Run', 'mallory@example.test', $3) returning id`,
      [associationId, R, statement],
    );

    const { text } = await download(false);
    const request = parseCsv(text("access-history/access-requests.csv")).find((r) => r.id === rows[0]!.id);
    expect(request).toMatchObject({ statement: `'${statement}`, name: "'@Mallory", property_address: "'-9 Egret Run" });
    expect(text("README.txt")).toContain("has a ' in front of it in these CSVs");
    expect(text("README.txt")).toContain("the records themselves are unchanged");

    const stored = await owner.query<{ statement: string }>("select statement from public.access_request where id = $1", [rows[0]!.id]);
    expect(stored.rows[0]!.statement).toBe(statement);
  });

  it("logs every export, saying whether it included contacts", async () => {
    const before = (await listAuditEntries(database, associationId)).filter((e) => e.command === "records.export").length;
    await run(exportRecords, DANA_WHITFIELD, { associationId, includeContacts: false });
    await run(exportRecords, DANA_WHITFIELD, { associationId, includeContacts: true });

    const exports = (await listAuditEntries(database, associationId)).filter((e) => e.command === "records.export");
    expect(exports).toHaveLength(before + 2);
    expect(exports.slice(-2).map((e) => [e.actor.name, (e.detail as { includeContacts: boolean }).includeContacts])).toEqual([
      [DANA_WHITFIELD.name, false],
      [DANA_WHITFIELD.name, true],
    ]);
    expect(exports.at(-1)!.detail).toMatchObject({ records: expect.any(Number), files: expect.any(Number) });

    // A later export holds the earlier ones' entries.
    const { text } = await download(false);
    const logged = parseCsv(text("audit-log.csv")).filter((e) => e.command === "records.export");
    expect(logged.length).toBeGreaterThanOrEqual(before + 2);
  });

  it("is only for a Manager of the Association", async () => {
    const other = testServices({ database, clock: new FakeClock(R) });
    const { associationId: elsewhere } = await createTestAssociation(other.run);
    const stranger = await invitedManager(other, elsewhere);
    await expect(run(exportRecords, stranger, { associationId, includeContacts: true })).rejects.toThrow(
      "is not a Manager of this Association",
    );
  });
});

/** Every owner e-mail address and telephone number the Association holds. */
async function ownerContacts(): Promise<string[]> {
  const { rows } = await owner.query<{ value: string }>(
    `select notice_email as value from public.roster_owner where association_id = $1 and notice_email is not null
     union select telephone from public.roster_owner where association_id = $1 and telephone is not null
     union select email from public.access_request where association_id = $1
     union select telephone from public.access_request where association_id = $1 and telephone is not null
     union select email from public.owner_invitation where association_id = $1`,
    [associationId],
  );
  return rows.map((r) => r.value);
}
