import type { Clock } from "@/server/clock/clock";
import type { Database, Tx } from "@/server/db/database";
import type { Json } from "@/server/db/schema.generated";

/**
 * The command seam. Every state change is a named command that runs in one
 * transaction through the data module. It checks who is acting, writes its
 * records, and writes its audit entry in the same transaction (D-122).
 */

export type ActorKind = "staff" | "manager";

/** Who is acting: a Mercurius Staff member or a Manager, named as they appear in the audit log. */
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
}

export interface CommandResult<Output> {
  output: Output;
  /** What the audit entry records about this change. */
  audit: { [key: string]: Json | undefined };
}

export interface Command<Input, Output> {
  name: string;
  /** Who may run it. Anyone else is refused before anything is read or written. */
  actors: readonly ActorKind[];
  /** The Association the command acts on. */
  associationId(input: Input): string;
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

export function createCommandRunner({ database, clock }: { database: Database; clock: Clock }): RunCommand {
  return async (command, actor, input) => {
    if (!command.actors.includes(actor.kind)) {
      throw new CommandRefused(command.name, `${describeKind(actor.kind)} may not run ${command.name}.`);
    }
    const associationId = command.associationId(input);
    const now = clock.now();
    return database.inAssociation(associationId, async (tx) => {
      const { output, audit } = await command.execute({ tx, actor, now, associationId }, input);
      await tx
        .insertInto("auditLog")
        .values({
          associationId,
          occurredAt: now,
          actorKind: actor.kind,
          actorId: actor.id,
          actorName: actor.name,
          command: command.name,
          detail: JSON.stringify(audit),
        })
        .execute();
      return output;
    });
  };
}

function describeKind(kind: ActorKind): string {
  return kind === "staff" ? "Mercurius Staff" : "A Manager";
}
