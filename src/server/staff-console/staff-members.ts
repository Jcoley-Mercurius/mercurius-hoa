import { sql } from "kysely";

import { CommandRefused } from "@/server/commands/command";
import { isPostgresError } from "./database";
import type { SignedInStaff, StaffServices } from "./services";

/**
 * Mercurius Staff as the Staff Console lists them, resetting a lost second
 * factor (D-126), and removing a colleague (D-247). Only another staff member
 * may reset or remove, never the person themselves.
 */

export interface StaffMember {
  id: string;
  name: string;
  email: string;
  twoFactorEnabled: boolean;
  /** A fictional staff actor such as Morgan Reyes, who can never sign in (D-152). */
  fictional: boolean;
  /** When and by whom they were removed, if they are removed now (D-247). */
  removal: { removedAt: Date; byName: string } | null;
}

/** Whether a staff member can sign in: neither removed nor a fictional actor. */
export function canSignIn(member: Pick<StaffMember, "fictional" | "removal">): boolean {
  return !member.fictional && !member.removal;
}

export async function listStaffMembers(services: Pick<StaffServices, "database">): Promise<StaffMember[]> {
  const rows = await services.database.transaction((tx) =>
    tx
      .selectFrom("staffConsole.staffMember")
      .select(["id", "name", "email", "twoFactorEnabled", "fictional", "removedAt", "removedByName"])
      .orderBy("name")
      .orderBy("email")
      .execute(),
  );
  return rows.map((row) => ({
    id: row.id!,
    name: row.name!,
    email: row.email!,
    twoFactorEnabled: row.twoFactorEnabled!,
    fictional: row.fictional!,
    removal: row.removedAt ? { removedAt: new Date(row.removedAt), byName: row.removedByName! } : null,
  }));
}

const RESET = "staff.reset_second_factor";

/**
 * Removes another staff member's authenticator and backup codes and ends their
 * sessions, so they set up a new authenticator at their next sign-in. Logged.
 */
export async function resetStaffSecondFactor(
  services: Pick<StaffServices, "database" | "clock">,
  staff: SignedInStaff,
  memberId: string,
): Promise<void> {
  if (memberId === staff.id) {
    throw new CommandRefused(RESET, "You can't reset your own second factor. Ask another staff member.");
  }
  try {
    await services.database.transaction((tx) =>
      sql`select staff_console.reset_staff_second_factor(${staff.id}::uuid, ${services.clock.now()}, ${memberId}::uuid)`.execute(
        tx,
      ),
    );
  } catch (error) {
    if (isPostgresError(error, "P0002")) throw new CommandRefused(RESET, "There is no such staff member.");
    if (isPostgresError(error, "23514")) {
      throw new CommandRefused(RESET, "That staff member can't sign in, so has no second factor to reset.");
    }
    throw error;
  }
}

const REMOVE = "staff.remove";

/**
 * Why a staff member can't remove this colleague, or null when they can: nobody
 * removes themselves, a fictional actor, someone already removed, or the last
 * staff member who can sign in.
 */
export function removalRefusal(staff: SignedInStaff, member: StaffMember, members: StaffMember[]): string | null {
  if (member.id === staff.id) return "You can't remove yourself. Ask another staff member.";
  if (member.fictional) return `${member.name} is a fictional staff actor for demonstrations, who can't be removed.`;
  if (member.removal) return `${member.name} has already been removed.`;
  if (!members.some((other) => other.id !== member.id && canSignIn(other))) {
    return `${member.name} is the last staff member who can sign in, so can't be removed.`;
  }
  return null;
}

/**
 * Removes a colleague (D-247): their sign-in is disabled and their sessions end
 * at once, but the login is kept, so their name stays on everything they did
 * (D-111). Logged, never as Mercurius activity.
 */
export async function removeStaffMember(
  services: Pick<StaffServices, "database" | "clock">,
  staff: SignedInStaff,
  memberId: string,
): Promise<StaffMember> {
  const members = await listStaffMembers(services);
  const member = members.find((m) => m.id === memberId);
  if (!member) throw new CommandRefused(REMOVE, "There is no such staff member.");
  const refusal = removalRefusal(staff, member, members);
  if (refusal) throw new CommandRefused(REMOVE, refusal);
  try {
    await services.database.transaction((tx) =>
      sql`select staff_console.remove_staff_member(${staff.id}::uuid, ${services.clock.now()}, ${memberId}::uuid)`.execute(
        tx,
      ),
    );
  } catch (error) {
    if (isPostgresError(error, "23514") || isPostgresError(error, "P0002")) {
      throw new CommandRefused(REMOVE, "Someone has just changed who is on staff. Reload the page and try again.");
    }
    throw error;
  }
  return member;
}
