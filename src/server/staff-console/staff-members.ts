import { sql } from "kysely";

import { CommandRefused } from "@/server/commands/command";
import { isPostgresError } from "./database";
import type { SignedInStaff, StaffServices } from "./services";

/**
 * Mercurius Staff as the Staff Console lists them, and resetting a lost second
 * factor (D-126): only another staff member may, never the person themselves.
 */

export interface StaffMember {
  id: string;
  name: string;
  email: string;
  twoFactorEnabled: boolean;
  /** A fictional staff actor such as Morgan Reyes, who can never sign in (D-152). */
  signInDisabled: boolean;
}

export async function listStaffMembers(services: Pick<StaffServices, "database">): Promise<StaffMember[]> {
  const rows = await services.database.transaction((tx) =>
    tx
      .selectFrom("staffConsole.staffMember")
      .select(["id", "name", "email", "twoFactorEnabled", "signInDisabled"])
      .orderBy("name")
      .orderBy("email")
      .execute(),
  );
  return rows.map((row) => ({
    id: row.id!,
    name: row.name!,
    email: row.email!,
    twoFactorEnabled: row.twoFactorEnabled!,
    signInDisabled: row.signInDisabled!,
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
      throw new CommandRefused(RESET, "That is a fictional staff actor, who can't sign in.");
    }
    throw error;
  }
}
