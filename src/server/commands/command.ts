import type { Clock } from "@/server/clock/clock";
import type { Database, Tx } from "@/server/db/database";
import type { Json } from "@/server/db/schema.generated";
import type { FileStore, KeepRequest, MadeFile, StoredFile } from "@/server/files/file-store";
import { deliverEmails, recordEmail, type EmailToSend, type PendingEmail } from "@/server/mail/outbox";
import type { MailTransport } from "@/server/mail/transport";

/**
 * The command seam. Every state change is a named command that runs in one
 * transaction through the data module. It checks who is acting, writes its
 * records, and writes its audit entry in the same transaction (D-122). E-mail it
 * sends is recorded in that transaction and handed over only after it commits.
 */

/**
 * Who can act: Mercurius Staff; a Manager, acting for an Association they hold the
 * role on; or a person acting for themselves, such as when accepting an invitation.
 */
export type ActorKind = "staff" | "manager" | "person";

/** Who is acting, named as they appear in the audit log. */
export interface Actor {
  kind: ActorKind;
  id: string;
  name: string;
}

export interface CommandContext {
  tx: Tx;
  actor: Actor;
  /** The clock's "now" when the command started; every time it records is this one. */
  now: Date;
  associationId: string;
  /** Records an e-mail from this Association; it is sent once the command commits. */
  sendEmail(email: EmailToSend): Promise<void>;
  /**
   * Keeps an upload for this Association: checks it, moves it into records and
   * records it in this transaction. Throws FileRefused if it can't be kept.
   */
  keepUpload(request: Omit<KeepRequest, "associationId" | "now">): Promise<StoredFile>;
  /** Keeps a file the app made for this Association, recorded in this transaction. */
  keepMade(file: Omit<MadeFile, "associationId" | "now">): Promise<StoredFile>;
  /** A file kept for this Association, with its bytes, or null. */
  readFile(fileId: string): Promise<{ file: StoredFile; bytes: Uint8Array } | null>;
}

/** What one audit entry records about a change. */
export type AuditDetail = { [key: string]: Json | undefined };

export interface CommandResult<Output> {
  output: Output;
  /**
   * What the audit entry records about this change. A change to several records
   * that must each be audited on their own, such as a batch Publish (D-142),
   * gives one entry per record.
   */
  audit: AuditDetail | readonly AuditDetail[];
}

export interface Command<Input, Output> {
  name: string;
  /** Who may run it. Anyone else is refused before anything is read or written. */
  actors: readonly ActorKind[];
  /** The Association the command acts on. */
  associationId(input: Input): string;
  /**
   * It writes nothing but its audit entry, such as an export, so it still runs
   * once the Association's records are read-only (D-073).
   */
  readsOnly?: boolean;
  execute(context: CommandContext, input: Input): Promise<CommandResult<Output>>;
}

export function defineCommand<Input, Output>(command: Command<Input, Output>): Command<Input, Output> {
  return command;
}

/** A command that will not run as asked. Nothing it would have written is kept. */
export class CommandRefused extends Error {
  constructor(
    readonly command: string,
    message: string,
  ) {
    super(message);
    this.name = "CommandRefused";
  }
}

export type RunCommand = <Input, Output>(
  command: Command<Input, Output>,
  actor: Actor,
  input: Input,
) => Promise<Output>;

export function createCommandRunner({
  database,
  clock,
  mailer,
  files,
}: {
  database: Database;
  clock: Clock;
  /** Where e-mail goes. A runner without one refuses any command that sends e-mail. */
  mailer?: MailTransport;
  /** Where uploads are kept. A runner without one refuses any command that keeps a file. */
  files?: FileStore;
}): RunCommand {
  return async (command, actor, input) => {
    if (!command.actors.includes(actor.kind)) {
      throw new CommandRefused(command.name, `${describeKind(actor.kind)} may not run ${command.name}.`);
    }
    const associationId = command.associationId(input);
    const now = clock.now();
    const pending: PendingEmail[] = [];

    const output = await database.inAssociation(associationId, async (tx) => {
      if (actor.kind === "manager" && !(await holdsManagerRole(tx, associationId, actor.id))) {
        throw new CommandRefused(command.name, `${actor.name} is not a Manager of this Association.`);
      }
      if (!command.readsOnly) {
        const reason = await readOnlyReason(tx, associationId);
        if (reason) throw new CommandRefused(command.name, reason);
      }

      const sendEmail = async (email: EmailToSend) => {
        if (!mailer) throw new Error(`${command.name} sends e-mail, but this command runner has no mailer.`);
        const association = await tx
          .selectFrom("association")
          .select("demo")
          .where("id", "=", associationId)
          .executeTakeFirstOrThrow();
        const message = await recordEmail(tx, { associationId, demo: association.demo, now, email });
        if (message) pending.push(message);
      };

      const keepUpload = async (request: Omit<KeepRequest, "associationId" | "now">) => {
        if (!files) throw new Error(`${command.name} keeps a file, but this command runner has no file store.`);
        return files.keep(tx, { ...request, associationId, now });
      };
      const keepMade = async (file: Omit<MadeFile, "associationId" | "now">) => {
        if (!files) throw new Error(`${command.name} keeps a file, but this command runner has no file store.`);
        return files.keepMade(tx, { ...file, associationId, now });
      };
      const readFile = async (fileId: string) => {
        if (!files) throw new Error(`${command.name} reads a file, but this command runner has no file store.`);
        return files.read(tx, fileId);
      };

      const { output, audit } = await command.execute(
        { tx, actor, now, associationId, sendEmail, keepUpload, keepMade, readFile },
        input,
      );
      const entries: readonly AuditDetail[] = Array.isArray(audit) ? audit : [audit];
      if (entries.length === 0) throw new Error(`${command.name} changed something without an audit entry.`);
      await tx
        .insertInto("auditLog")
        .values(
          entries.map((detail) => ({
            associationId,
            occurredAt: now,
            actorKind: actor.kind,
            actorId: actor.id,
            actorName: actor.name,
            command: command.name,
            detail: JSON.stringify(detail),
          })),
        )
        .execute();
      return output;
    });

    if (mailer && pending.length > 0) await deliverEmails({ database, transport: mailer, clock }, pending);
    return output;
  };
}

/** Why nothing changes for an Association that has left (D-073). Row-level security refuses it too. */
export const READ_ONLY = "This Association has left Mercurius HOA, so its records are read-only.";

/** Why nothing changes for a demo archived by a reset (D-157). */
export const ARCHIVED_DEMO = "This demo was reset, so this copy is archived and its records are read-only.";

/** Why the Association's records are read-only, or null while they aren't. */
async function readOnlyReason(tx: Tx, associationId: string): Promise<string | null> {
  const departure = await tx
    .selectFrom("associationDeparture")
    .select("associationId")
    .where("associationId", "=", associationId)
    .executeTakeFirst();
  if (departure) return READ_ONLY;
  const archived = await tx
    .selectFrom("demoArchive")
    .select("associationId")
    .where("associationId", "=", associationId)
    .executeTakeFirst();
  return archived ? ARCHIVED_DEMO : null;
}

async function holdsManagerRole(tx: Tx, associationId: string, personId: string): Promise<boolean> {
  // A removed Manager has no role now (D-067).
  const role = await tx
    .selectFrom("currentManagerRole")
    .select("id")
    .where("associationId", "=", associationId)
    .where("personId", "=", personId)
    .executeTakeFirst();
  return role !== undefined;
}

function describeKind(kind: ActorKind): string {
  switch (kind) {
    case "staff":
      return "Mercurius Staff";
    case "manager":
      return "A Manager";
    case "person":
      return "A person acting for themselves";
  }
}
