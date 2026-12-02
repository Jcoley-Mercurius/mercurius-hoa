import {
  CompiledQuery,
  PostgresAdapter,
  PostgresDriver,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type DatabaseConnection,
  type Dialect,
  type Driver,
  type Kysely,
  type QueryCompiler,
  type QueryResult,
  type TransactionSettings,
} from "kysely";
import type pg from "pg";

/**
 * A Postgres dialect whose every statement runs as `role`.
 *
 * Code we don't write (Better Auth) runs its own queries, so it can't open each
 * transaction with SET LOCAL ROLE as the data module does. This driver does it
 * for it: an explicit transaction switches role right after BEGIN, and a lone
 * statement is wrapped in a transaction of its own that does the same. Because
 * the switch is transaction-local, it holds through a transaction-mode pooler.
 */
export function roleScopedPostgresDialect(pool: pg.Pool, role: string): Dialect {
  if (!/^[a-z_][a-z0-9_]*$/.test(role)) throw new Error(`"${role}" is not a plain role name.`);
  return {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new RoleScopedDriver(new PostgresDriver({ pool }), role),
    createQueryCompiler: () => new PostgresQueryCompiler(),
    createIntrospector: (db: Kysely<unknown>) => new PostgresIntrospector(db),
  };
}

class RoleScopedConnection implements DatabaseConnection {
  inTransaction = false;

  constructor(
    readonly inner: DatabaseConnection,
    private readonly setRole: CompiledQuery,
  ) {}

  async executeQuery<R>(query: CompiledQuery): Promise<QueryResult<R>> {
    if (this.inTransaction) return this.inner.executeQuery<R>(query);
    await this.inner.executeQuery(CompiledQuery.raw("begin"));
    try {
      await this.inner.executeQuery(this.setRole);
      const result = await this.inner.executeQuery<R>(query);
      await this.inner.executeQuery(CompiledQuery.raw("commit"));
      return result;
    } catch (error) {
      await this.inner.executeQuery(CompiledQuery.raw("rollback")).catch(() => undefined);
      throw error;
    }
  }

  async *streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {
    throw new Error("Streaming is not supported on a role-scoped connection.");
  }
}

class RoleScopedDriver implements Driver {
  readonly #setRole: CompiledQuery;

  constructor(
    private readonly inner: Driver,
    role: string,
  ) {
    this.#setRole = CompiledQuery.raw(`set local role ${role}`);
  }

  init() {
    return this.inner.init();
  }

  async acquireConnection(): Promise<DatabaseConnection> {
    return new RoleScopedConnection(await this.inner.acquireConnection(), this.#setRole);
  }

  async beginTransaction(connection: DatabaseConnection, settings: TransactionSettings) {
    const scoped = connection as RoleScopedConnection;
    await this.inner.beginTransaction(scoped.inner, settings);
    scoped.inTransaction = true;
    await scoped.inner.executeQuery(this.#setRole);
  }

  async commitTransaction(connection: DatabaseConnection) {
    const scoped = connection as RoleScopedConnection;
    try {
      await this.inner.commitTransaction(scoped.inner);
    } finally {
      scoped.inTransaction = false;
    }
  }

  async rollbackTransaction(connection: DatabaseConnection) {
    const scoped = connection as RoleScopedConnection;
    try {
      await this.inner.rollbackTransaction(scoped.inner);
    } finally {
      scoped.inTransaction = false;
    }
  }

  async savepoint(connection: DatabaseConnection, name: string, compile: QueryCompiler["compileQuery"]) {
    await this.inner.savepoint!((connection as RoleScopedConnection).inner, name, compile);
  }

  async rollbackToSavepoint(connection: DatabaseConnection, name: string, compile: QueryCompiler["compileQuery"]) {
    await this.inner.rollbackToSavepoint!((connection as RoleScopedConnection).inner, name, compile);
  }

  async releaseSavepoint(connection: DatabaseConnection, name: string, compile: QueryCompiler["compileQuery"]) {
    await this.inner.releaseSavepoint!((connection as RoleScopedConnection).inner, name, compile);
  }

  releaseConnection(connection: DatabaseConnection) {
    return this.inner.releaseConnection((connection as RoleScopedConnection).inner);
  }

  destroy() {
    return this.inner.destroy();
  }
}
