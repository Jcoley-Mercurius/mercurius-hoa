import { sql } from "kysely";

import { CommandRefused, defineCommand } from "@/server/commands/command";
import type { Database, Tx } from "@/server/db/database";

/**
 * An Association's Managers (D-067): several equal Managers, any of whom may
 * invite a colleague or remove one with a logged reason, but never the last.
 * A removal is an insert-only record beside the role, so the removed Manager's
 * name stays on their history while they lose access at once.
 */

export const REMOVE_MANAGER = "manager.remove";

/**
 * Removes another Manager of the Association. The last Manager who can sign in
 * is never removed, so the Association always has someone to run it; only a
 * change of Management Firm through Mercurius Staff removes every Manager.
 */
export const removeManager = defineCommand<{ associationId: string; personId: string; reason: string }, void>({
  name: REMOVE_MANAGER,
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, actor, now, associationId }, input) {
    const reason = input.reason.trim();
    if (!reason) throw new CommandRefused(this.name, "Say why they are being removed. The reason is logged.");
    if (input.personId === actor.id) {
      throw new CommandRefused(this.name, "You can't remove yourself. Ask another Manager of the Association.");
    }

    // One change to the team at a time, so two Managers can't remove each other at once.
    await sql`select public.lock_manager_team(${associationId}::uuid)`.execute(tx);
    const team = await currentTeam(tx, associationId);
    const leaving = team.find((manager) => manager.personId === input.personId);
    if (!leaving) throw new CommandRefused(this.name, "They aren't a Manager of this Association now.");
    if (!team.some((manager) => manager.personId !== leaving.personId && !manager.signInDisabled)) {
      throw new CommandRefused(
        this.name,
        `${leaving.name} is the last Manager of this Association, so they can't be removed. Invite their replacement first.`,
      );
    }

    await tx
      .insertInto("managerRemoval")
      .values({ managerRoleId: leaving.roleId, associationId, removedAt: now, reason })
      .execute();
    return {
      output: undefined,
      audit: { personId: leaving.personId, name: leaving.name, email: leaving.email, reason },
    };
  },
});

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export interface TeamManager {
  roleId: string;
  personId: string;
  name: string;
  email: string;
  grantedAt: Date;
  /** A fictional demo Manager such as Dana Whitfield, who can't sign in (D-150). */
  signInDisabled: boolean;
}

export interface RemovedManager {
  personId: string;
  name: string;
  email: string;
  grantedAt: Date;
  removedAt: Date;
  reason: string;
  /** Removed by a change of Management Firm through Mercurius Staff, not by a Manager. */
  byFirmChange: boolean;
}

export interface ManagerTeam {
  managers: TeamManager[];
  /** Newest first. */
  removed: RemovedManager[];
}

/** The Association's Managers now, by name. */
export async function currentTeam(tx: Tx, associationId: string): Promise<TeamManager[]> {
  const { rows } = await sql<TeamManager>`
    select r.id as "roleId", r.person_id as "personId", p.name, p.email, r.granted_at as "grantedAt",
      p.sign_in_disabled as "signInDisabled"
    from public.current_manager_role r
    cross join lateral people.person(r.person_id) p
    where r.association_id = ${associationId}::uuid
    order by p.name, p.email
  `.execute(tx);
  return rows.map((row) => ({ ...row, grantedAt: new Date(row.grantedAt) }));
}

/** The Association's Managers now, and the Managers removed, with their reasons. */
export async function getManagerTeam(database: Database, associationId: string): Promise<ManagerTeam> {
  return database.inAssociation(associationId, async (tx) => {
    const managers = await currentTeam(tx, associationId);
    const { rows } = await sql<Omit<RemovedManager, "byFirmChange"> & { firmChangeId: string | null }>`
      select r.person_id as "personId", p.name, p.email, r.granted_at as "grantedAt", m.removed_at as "removedAt",
        m.reason, m.firm_change_id as "firmChangeId"
      from public.manager_removal m
      join public.manager_role r on r.id = m.manager_role_id
      cross join lateral people.person(r.person_id) p
      where m.association_id = ${associationId}::uuid
      order by m.removed_at desc, p.name
    `.execute(tx);
    return {
      managers,
      removed: rows.map(({ firmChangeId, ...row }) => ({
        ...row,
        grantedAt: new Date(row.grantedAt),
        removedAt: new Date(row.removedAt),
        byFirmChange: firmChangeId !== null,
      })),
    };
  });
}
