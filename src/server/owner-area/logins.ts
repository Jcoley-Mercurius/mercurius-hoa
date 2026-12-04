import { sql } from "kysely";

import { CommandRefused, defineCommand } from "@/server/commands/command";
import { requiredText } from "@/server/commands/fields";
import type { Tx } from "@/server/db/database";
import { suspensionInForce } from "./access";

/**
 * What a Manager does to an owner's login (D-060, D-126): suspend it with a
 * reason, lift the suspension, and reset its second factor with a logged reason.
 * Each acts on a login that has an Owner Area grant in this Association.
 *
 * A suspension stops the login for every person on the Roster it acts as here,
 * from its next request. It is a recorded state: lifting it keeps the record.
 */

/** A login with an Owner Area grant here: its name and address. */
export async function ownerLogin(tx: Tx, associationId: string, personId: string) {
  const grant = await tx
    .selectFrom("ownerAccess")
    .select("id")
    .where("associationId", "=", associationId)
    .where("personId", "=", personId)
    .executeTakeFirst();
  if (!grant) return null;
  const { rows } = await sql<{ id: string; name: string; email: string }>`
    select id, name, email from people.person(${personId}::uuid)
  `.execute(tx);
  return rows[0] ?? null;
}

async function requireOwnerLogin(tx: Tx, command: string, associationId: string, personId: string) {
  const login = await ownerLogin(tx, associationId, personId);
  if (!login) throw new CommandRefused(command, "There is no such Owner Area login here.");
  return login;
}

// ---------------------------------------------------------------------------
// Suspend and lift (D-060)
// ---------------------------------------------------------------------------

export interface LoginWithReason {
  associationId: string;
  personId: string;
  reason: string;
}

export const suspendOwnerLogin = defineCommand<LoginWithReason, void>({
  name: "owner_area.suspend_login",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, associationId }, input) {
    const reason = requiredText(this.name, "A reason for the suspension", input.reason);
    const login = await requireOwnerLogin(tx, this.name, associationId, input.personId);
    if (await suspensionInForce(tx, associationId, login.id)) {
      throw new CommandRefused(this.name, `${login.name}'s login is already suspended.`);
    }
    const { id } = await tx
      .insertInto("ownerLoginSuspension")
      .values({ associationId, personId: login.id, suspendedAt: now, reason })
      .returning("id")
      .executeTakeFirstOrThrow();
    return { output: undefined, audit: { suspensionId: id, person: login.name, reason } };
  },
});

export const liftOwnerLoginSuspension = defineCommand<LoginWithReason, void>({
  name: "owner_area.lift_suspension",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, associationId }, input) {
    const reason = requiredText(this.name, "A reason for lifting the suspension", input.reason);
    const login = await requireOwnerLogin(tx, this.name, associationId, input.personId);
    const suspension = await suspensionInForce(tx, associationId, login.id);
    if (!suspension) throw new CommandRefused(this.name, `${login.name}'s login isn't suspended.`);
    await tx
      .updateTable("ownerLoginSuspension")
      .set({ liftedAt: now, liftReason: reason })
      .where("id", "=", suspension.id)
      .execute();
    return { output: undefined, audit: { suspensionId: suspension.id, person: login.name, reason } };
  },
});

// ---------------------------------------------------------------------------
// Reset a second factor (D-126)
// ---------------------------------------------------------------------------

/**
 * Turns off a Parcel Owner's two-factor sign-in, for one who has lost their
 * authenticator. They sign in with their password and may set it up again.
 * Nobody resets their own, and a Manager's login is reset only by Mercurius
 * Staff. The owner is e-mailed that it happened.
 */
export const resetOwnerSecondFactor = defineCommand<LoginWithReason, void>({
  name: "owner_area.reset_second_factor",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, associationId, actor, sendEmail }, input) {
    const reason = requiredText(this.name, "A reason for the reset", input.reason);
    const login = await requireOwnerLogin(tx, this.name, associationId, input.personId);
    if (login.id === actor.id) {
      throw new CommandRefused(this.name, "Nobody resets their own second factor. Ask Mercurius Staff.");
    }
    const { rows: role } = await sql<{ holds: boolean }>`
      select public.holds_any_manager_role(${login.id}::uuid) as holds
    `.execute(tx);
    if (role[0]?.holds) {
      throw new CommandRefused(
        this.name,
        `${login.name} is also a Manager, so only Mercurius Staff can reset their second factor.`,
      );
    }
    const { rows: enabled } = await sql<{ enabled: boolean }>`
      select people.second_factor_enabled(${login.id}::uuid) as enabled
    `.execute(tx);
    if (!enabled[0]?.enabled) {
      throw new CommandRefused(this.name, `${login.name} has no authenticator app set up, so there is nothing to reset.`);
    }
    await sql`select people.reset_owner_second_factor(${login.id}::uuid, ${now})`.execute(tx);

    const association = await tx
      .selectFrom("association")
      .select(["legalName", "displayName", "firmName"])
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();
    const name = association.displayName ?? association.legalName;
    await sendEmail({
      kind: "owner_second_factor_reset",
      to: login.email,
      audience: "other",
      subject: `Your ${name} Owner Area sign-in was reset`,
      text: [
        `${login.name},`,
        "",
        `${association.firmName ?? "The management office"} has turned off two-step sign-in for your Owner Area login. You now sign in with your e-mail address and password only.`,
        "",
        "If you didn't ask for this, contact the management office straight away.",
      ].join("\n"),
    });

    return { output: undefined, audit: { person: login.name, reason } };
  },
});
