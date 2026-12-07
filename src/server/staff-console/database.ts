import { CamelCasePlugin, Kysely, PostgresDialect, sql } from "kysely";
import pg from "pg";

import type { Tx } from "@/server/db/database";
import { databaseUrl } from "@/server/env";
import type { DB } from "@/server/db/schema.generated";

/**
 * The Staff Console's only path to the database (D-121). Every transaction runs
 * as hoa_staff, which holds no privilege on any Association table: it reads the
 * staff_console views of the setup facts and writes through the staff_console
 * functions, each of which writes its Mercurius activity entry (D-114).
 *
 * The types are the app's, so a query against a table compiles; the role is what
 * refuses it, and the database tests prove that.
 */
export interface StaffConsoleDatabase {
  /** Runs `work` in one transaction as the Staff Console's role. */
  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const STAFF_ROLE = "hoa_staff";

export function createStaffConsoleDatabase(connectionString: string = databaseUrl()): StaffConsoleDatabase {
  const kysely = new Kysely<DB>({
    dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString, max: 3 }) }),
    plugins: [new CamelCasePlugin()],
  });
  return {
    transaction: (work) =>
      kysely.transaction().execute(async (tx) => {
        await sql`set local role ${sql.id(STAFF_ROLE)}`.execute(tx);
        return work(tx);
      }),
    close: () => kysely.destroy(),
  };
}

const globalForStaff = globalThis as typeof globalThis & { __hoaStaffConsoleDatabase?: StaffConsoleDatabase };

/** The process-wide Staff Console database, created on first use. */
export function getStaffConsoleDatabase(): StaffConsoleDatabase {
  globalForStaff.__hoaStaffConsoleDatabase ??= createStaffConsoleDatabase();
  return globalForStaff.__hoaStaffConsoleDatabase;
}

/** Whether an error is Postgres's, with this SQLSTATE code. */
export function isPostgresError(error: unknown, code: string): error is Error & { code: string } {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === code;
}
