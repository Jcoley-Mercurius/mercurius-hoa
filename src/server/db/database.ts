import { CamelCasePlugin, Kysely, PostgresDialect, sql, type Transaction } from "kysely";
import pg from "pg";

import type { SiteAddress } from "@/lib/routing/address";
import { databaseUrl } from "@/server/env";
import type { DB } from "./schema.generated";

/**
 * The data module: the only path to the database (D-120).
 *
 * Every transaction runs as the hoa_app role with the Association it acts for
 * set as app.association_id, which row-level security keys on. So a query that
 * forgets to filter by Association still sees only that Association's rows.
 */

export type Tx = Transaction<DB>;

export interface Database {
  /** Runs `work` in one transaction scoped to one Association. */
  inAssociation<T>(associationId: string, work: (tx: Tx) => Promise<T>): Promise<T>;
  /**
   * Runs `work` in one transaction scoped to no Association: it sees no
   * Association's rows, only what the definer functions and unscoped tables
   * (logins, attempts, e-mail that belongs to no Association) let it.
   */
  outsideAssociation<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
  /** Which Association an address's subdomain names, if any. */
  associationIdForSubdomain(subdomain: string): Promise<string | null>;
  /**
   * What the address router needs to know about the Association a subdomain,
   * current or former, or an own domain names; null when none does (D-065).
   */
  siteAddress(address: { subdomain: string } | { domain: string }): Promise<SiteAddress | null>;
  close(): Promise<void>;
}

const APP_ROLE = "hoa_app";

// Postgres `date` values stay as "YYYY-MM-DD" strings rather than local-midnight Dates.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

export function createDatabase(connectionString: string = databaseUrl()): Database {
  const kysely = new Kysely<DB>({
    dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString, max: 5 }) }),
    plugins: [new CamelCasePlugin()],
  });

  async function asAppRole<T>(associationId: string | null, work: (tx: Tx) => Promise<T>) {
    return kysely.transaction().execute(async (tx) => {
      await sql`set local role ${sql.id(APP_ROLE)}`.execute(tx);
      await sql`select set_config('app.association_id', ${associationId ?? ""}, true)`.execute(tx);
      return work(tx);
    });
  }

  return {
    inAssociation: (associationId, work) => asAppRole(associationId, work),

    outsideAssociation: (work) => asAppRole(null, work),

    associationIdForSubdomain: (subdomain) =>
      asAppRole(null, async (tx) => {
        const { rows } = await sql<{ id: string | null }>`
          select public.association_id_for_subdomain(${subdomain}) as id
        `.execute(tx);
        return rows[0]?.id ?? null;
      }),

    siteAddress: (address) =>
      asAppRole(null, async (tx) => {
        const subdomain = "subdomain" in address ? address.subdomain : null;
        const domain = "domain" in address ? address.domain : null;
        const { rows } = await sql<{
          matched: SiteAddress["matched"];
          subdomain: string;
          ownDomain: string | null;
          ownDomainConfigured: boolean;
          readOnly: boolean;
        }>`
          select matched, subdomain, own_domain as "ownDomain",
            own_domain_configured as "ownDomainConfigured", read_only as "readOnly"
          from public.site_address(${subdomain}, ${domain})
        `.execute(tx);
        return rows[0] ?? null;
      }),

    close: () => kysely.destroy(),
  };
}

const globalForDatabase = globalThis as typeof globalThis & { __hoaDatabase?: Database };

/** The process-wide database, created on first use. */
export function getDatabase(): Database {
  globalForDatabase.__hoaDatabase ??= createDatabase();
  return globalForDatabase.__hoaDatabase;
}
