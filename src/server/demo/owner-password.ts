import { hashPassword } from "better-auth/crypto";
import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from "kysely";
import pg from "pg";

import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/server/logins/passwords";
import { GIVES_ACCESS } from "@/server/owner-area/access";
import { isFictionalAddress, normaliseEmail } from "@/server/people/addresses";

/**
 * Setting the password of the demo's shared Owner Area login (D-150), Pat
 * Alvarez's, from the operator's machine. The seed gives Pat a password nobody
 * knows unless SEED_PAT_ALVAREZ_PASSWORD is set, the Owner Area refuses to change
 * a demo login's password, and a further demo reuses the login as it is. This is
 * the one way to set it afterwards (#75).
 *
 * It changes that login's password, and ends its sessions, only when the checks
 * below all pass inside the same transaction. Otherwise it refuses and writes
 * nothing. The read-only preflight runs the same checks without writing.
 */

/** The login to change: its address and the name it must carry. */
export interface DemoOwnerLogin {
  email: string;
  name: string;
}

/** What the checks found about a login they accept. */
export interface DemoOwnerFacts {
  personId: string;
  /** The demo Associations whose Owner Area it opens now. */
  demoAssociations: number;
  sessions: number;
}

export type DemoOwnerCheck = { kind: "ready"; facts: DemoOwnerFacts } | { kind: "refused"; reasons: string[] };

/** Thrown when a write is refused; nothing was written. */
export class DemoOwnerRefused extends Error {
  constructor(readonly reasons: string[]) {
    super(`Refused, and nothing was written: ${reasons.join(" ")}`);
    this.name = "DemoOwnerRefused";
  }
}

/**
 * Thrown when the connection failed, or the script was stopped, while the change was being saved. The server
 * may have saved it before the answer was lost, so nobody can say from here, and
 * it isn't tried again.
 */
export class DemoOwnerOutcomeUnknown extends Error {
  constructor() {
    super("This was cut short while the change was being saved, so it may or may not have been saved.");
    this.name = "DemoOwnerOutcomeUnknown";
  }
}

/** Why this password can't be set, or null when it can. Checked before connecting. */
export function demoOwnerPasswordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Choose a password of at most ${MAX_PASSWORD_LENGTH} characters.`;
  return null;
}

type Queryable = Pick<pg.ClientBase, "query">;

interface PersonReference {
  schema: string;
  table: string;
  column: string;
  /** Whether each row names the Association it belongs to. */
  hasAssociation: boolean;
}

/**
 * Every column that points at a People login, found from the database itself, so
 * a table added later is checked too. The login's own records (its password,
 * sessions and second factor, in the people schema) give no Association access.
 */
async function referencesToLogins(client: Queryable): Promise<PersonReference[]> {
  const { rows } = await client.query<PersonReference & { columns: number }>(`
    select n.nspname as schema, c.relname as table, a.attname as column,
      array_length(k.conkey, 1) as columns,
      exists (
        select 1 from pg_attribute x
        where x.attrelid = c.oid and x.attname = 'association_id' and not x.attisdropped
      ) as "hasAssociation"
    from pg_constraint k
    join pg_class c on c.oid = k.conrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
    where k.contype = 'f' and k.confrelid = 'people."user"'::regclass and n.nspname <> 'people'
    order by 1, 2, 3
  `);
  // A reference over several columns can't be read as one login's rows.
  return rows.map((r) => ({ ...r, hasAssociation: r.hasAssociation && r.columns === 1 }));
}

/** Every column holding an invitation's address, in a table whose rows name their Association. */
async function invitationAddressColumns(client: Queryable): Promise<{ schema: string; table: string }[]> {
  const { rows } = await client.query<{ schema: string; table: string }>(`
    select e.table_schema as schema, e.table_name as table
    from information_schema.columns e
    join information_schema.columns a
      on a.table_schema = e.table_schema and a.table_name = e.table_name and a.column_name = 'association_id'
    join information_schema.tables t
      on t.table_schema = e.table_schema and t.table_name = e.table_name and t.table_type = 'BASE TABLE'
    where e.column_name = 'email' and e.table_schema <> 'people'
    order by 1, 2
  `);
  return rows;
}

/** Writes the app's own access rule as SQL. It connects to nothing. */
const sqlWriter = new Kysely<unknown>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (db) => new PostgresIntrospector(db),
    createQueryCompiler: () => new PostgresQueryCompiler(),
  },
});

/**
 * How many demos' Owner Area the login opens now: a grant that gives access today,
 * by the app's own rule, in a demo whose site is live and which no reset archived.
 */
async function demosOpenTo(client: Queryable, personId: string): Promise<number> {
  const givesAccess = GIVES_ACCESS.compile(sqlWriter);
  // Its values would clash with $1 below.
  if (givesAccess.parameters.length > 0) throw new Error("The app's access rule now takes values; this check must pass them on.");
  const { rows } = await client.query<{ n: number }>(
    `select count(distinct a.association_id)::int as n
     from public.owner_access a
     join public.association demo on demo.id = a.association_id and demo.demo
     left join public.roster_representative r on r.id = a.roster_representative_id
     join public.roster_owner o on o.id = coalesce(a.roster_owner_id, r.owner_id)
     where a.person_id = $1
       and not exists (select 1 from public.demo_archive x where x.association_id = a.association_id)
       and (
         select e.change from public.site_status_event e
         where e.association_id = a.association_id order by e.occurred_at desc, e.sequence desc limit 1
       ) = 'launched'
       and ${givesAccess.sql}`,
    [personId],
  );
  return rows[0]!.n;
}

const ident = (name: string) => pg.escapeIdentifier(name);

/**
 * The checks, run on `client` inside the caller's transaction. Refuses unless:
 * the address is fictional (example.com); exactly one login has it, with the
 * expected name, exactly one password and two-factor sign-in off, so that the
 * password alone signs in; every row anywhere that points at that login, or
 * invites its address, belongs to a demo Association; and it opens at least one demo's Owner Area now.
 */
export async function checkDemoOwner(client: Queryable, login: DemoOwnerLogin): Promise<DemoOwnerCheck> {
  const email = normaliseEmail(login.email);
  if (!email || !isFictionalAddress(email)) {
    return { kind: "refused", reasons: ["Only a fictional demo login, at example.com, can be changed here (D-150)."] };
  }

  const { rows: users } = await client.query<{ id: string; name: string; signInDisabled: boolean; twoFactor: boolean }>(
    `select id, name, sign_in_disabled as "signInDisabled", two_factor_enabled as "twoFactor"
     from people."user" where lower(email) = $1`,
    [email],
  );
  if (users.length === 0) return { kind: "refused", reasons: [`There is no login for ${email}.`] };
  if (users.length > 1) return { kind: "refused", reasons: [`${users.length} logins have the address ${email}.`] };
  const user = users[0]!;

  const reasons: string[] = [];
  if (user.name !== login.name) reasons.push(`The login for ${email} is named "${user.name}", not "${login.name}".`);
  if (user.signInDisabled) reasons.push(`${email} is a fictional person's login, which never signs in (D-150).`);
  if (user.twoFactor) reasons.push(`${email} has two-factor sign-in on, so a password alone wouldn't sign in. A demo Owner's is off (D-150).`);

  const { rows: accounts } = await client.query<{ provider: string; hasPassword: boolean }>(
    `select provider_id as provider, password is not null as "hasPassword" from people.account where user_id = $1`,
    [user.id],
  );
  const passwords = accounts.filter((a) => a.provider === "credential" && a.hasPassword);
  if (accounts.length !== 1 || passwords.length !== 1) {
    reasons.push(`${email} doesn't have exactly one password and nothing else (${accounts.length} account record(s), ${passwords.length} with a password).`);
  }

  const references = await referencesToLogins(client);
  if (!references.some((r) => r.schema === "public" && r.table === "owner_access" && r.hasAssociation)) {
    reasons.push("Can't find public.owner_access, so Owner Area access can't be checked.");
  }
  for (const r of references) {
    const table = `${ident(r.schema)}.${ident(r.table)}`;
    if (!r.hasAssociation) {
      const { rows } = await client.query<{ n: number }>(`select count(*)::int as n from ${table} where ${ident(r.column)} = $1`, [user.id]);
      if (rows[0]!.n > 0) reasons.push(`Can't tell whether ${email}'s ${rows[0]!.n} row(s) in ${r.schema}.${r.table} are only in demos.`);
      continue;
    }
    const { rows } = await client.query<{ real: number }>(
      `select count(*) filter (where a.demo is not true)::int as real
       from ${table} t left join public.association a on a.id = t.association_id
       where t.${ident(r.column)} = $1`,
      [user.id],
    );
    if (rows[0]!.real > 0) {
      reasons.push(`${email} has ${rows[0]!.real} row(s) in ${r.schema}.${r.table} outside a demo: it reaches a real Association.`);
    }
  }

  for (const t of await invitationAddressColumns(client)) {
    const { rows } = await client.query<{ n: number }>(
      `select count(*)::int as n from ${ident(t.schema)}.${ident(t.table)} t
       left join public.association a on a.id = t.association_id
       where lower(t.email) = $1 and a.demo is not true`,
      [email],
    );
    if (rows[0]!.n > 0) reasons.push(`${email} is invited to a real Association (${t.schema}.${t.table}).`);
  }

  const demoAssociations = await demosOpenTo(client, user.id);
  if (demoAssociations === 0) reasons.push(`${email} opens no demo's Owner Area, so there's nothing to set a password for.`);
  if (reasons.length > 0) return { kind: "refused", reasons };

  const { rows: sessions } = await client.query<{ n: number }>(
    `select count(*)::int as n from people.session where user_id = $1`,
    [user.id],
  );
  return {
    kind: "ready",
    facts: { personId: user.id, demoAssociations, sessions: sessions[0]!.n },
  };
}

/**
 * Commits, and tells a change that wasn't saved from one that may have been. Only
 * the server's own refusal says it wasn't; any other failure leaves it unknown.
 */
async function commit(client: pg.Client): Promise<void> {
  let command: string;
  try {
    ({ command } = await client.query("commit"));
  } catch (error) {
    // 40003 is the server's own "completion unknown"; class 08 is a lost connection.
    if (error instanceof pg.DatabaseError && error.severity === "ERROR" && !/^(40003|08)/.test(error.code ?? "08")) throw error;
    throw new DemoOwnerOutcomeUnknown();
  }
  // PostgreSQL answers ROLLBACK, without an error, when the transaction had already failed.
  if (command !== "COMMIT") throw new Error("The database rolled the change back.");
}

async function withClient<T>(connection: pg.ClientConfig, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client(connection);
  // A lost connection also fails the query in hand, or the next one, which says
  // what happened. Unheard, this event would end the process before that.
  client.on("error", () => undefined);
  await client.connect();
  try {
    return await work(client);
  } finally {
    // After a commit, failing to hang up, or a server that never does, mustn't
    // read as a failed change or keep the operator waiting for the answer.
    let timer: NodeJS.Timeout | undefined;
    const enough = new Promise<void>((resolve) => (timer = setTimeout(resolve, 5_000)));
    await Promise.race([client.end().catch(() => undefined), enough]);
    clearTimeout(timer);
  }
}

/** The checks alone, in a read-only transaction: never writes. */
export async function preflightDemoOwner(
  login: DemoOwnerLogin,
  { connection }: { connection: pg.ClientConfig },
): Promise<DemoOwnerCheck> {
  return withClient(connection, async (client) => {
    await client.query("begin transaction read only");
    try {
      return await checkDemoOwner(client, login);
    } finally {
      await client.query("rollback");
    }
  });
}

/**
 * Sets the login's password and ends its sessions, in one serializable
 * transaction that holds the login's rows while the checks run again. Refuses
 * with DemoOwnerRefused, writing nothing, if any check fails. Throws
 * DemoOwnerOutcomeUnknown if the connection fails during the commit. After any
 * other error, nothing was written. It never tries again by itself.
 */
export async function setDemoOwnerPassword(
  login: DemoOwnerLogin,
  password: string,
  { connection, now = new Date() }: { connection: pg.ClientConfig; now?: Date },
): Promise<{ sessionsEnded: number }> {
  const problem = demoOwnerPasswordProblem(password);
  if (problem) throw new DemoOwnerRefused([problem]);
  const passwordHash = await hashPassword(password);

  return withClient(connection, async (client) => {
    await client.query("begin isolation level serializable");
    try {
      await client.query(`select 1 from people."user" where lower(email) = lower($1) for update`, [login.email.trim()]);
      const check = await checkDemoOwner(client, login);
      if (check.kind === "refused") throw new DemoOwnerRefused(check.reasons);
      const { personId } = check.facts;
      await client.query(`select 1 from people.account where user_id = $1 for update`, [personId]);

      const updated = await client.query(
        `update people.account set password = $2, updated_at = $3
         where user_id = $1 and provider_id = 'credential' and password is not null`,
        [personId, passwordHash, now],
      );
      if (updated.rowCount !== 1) throw new DemoOwnerRefused([`Expected to change one password, not ${updated.rowCount}.`]);
      const ended = await client.query(`delete from people.session where user_id = $1`, [personId]);
      await commit(client);
      return { sessionsEnded: ended.rowCount ?? 0 };
    } catch (error) {
      // Once a commit is sent, there's nothing left to roll back.
      if (!(error instanceof DemoOwnerOutcomeUnknown)) await client.query("rollback").catch(() => undefined);
      throw error;
    }
  });
}

/** What to tell the operator when a run fails; `writing` once the change itself had started. */
export function failureReport(error: unknown, writing: boolean): string[] {
  if (error instanceof DemoOwnerRefused) return ["✗ Refused, and nothing was written:", ...error.reasons.map((reason) => `  - ${reason}`)];
  if (error instanceof DemoOwnerOutcomeUnknown) {
    return [
      `? UNKNOWN: ${error.message}`,
      "  Don't run this again yet. First try the new password at a demo's Owner Area: if it signs in, the change was saved.",
    ];
  }
  const message = (error instanceof Error ? error.message : String(error)).replace(/postgres(ql)?:\/\/\S+/gi, "[connection string]");
  return [
    `✗ ${message}`,
    writing ? "  The change is one transaction, so it rolled back: nothing was written. Run --preflight to see the login as it is." : "  Nothing was written.",
  ];
}
