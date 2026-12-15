import type { Clock } from "@/server/clock/clock";
import { databaseUrl, staffAuthSecret, staffOrigin } from "@/server/env";
import { createLoginAuth, type LoginAuth } from "@/server/logins/login-auth";
import type { MailTransport } from "@/server/mail/transport";
import { mayBeStaffLogin } from "@/server/people/addresses";
import type { StaffConsoleDatabase } from "./database";
import { staffPasswordResetSender } from "./password-reset";

/**
 * The Staff Better Auth instance (D-126): Mercurius Staff only. Its tables are in
 * the staff schema, its cookies belong to the Staff Console's address alone, and
 * it signs with its own secret. A staff login is not a People login, so it never
 * signs in to the Workspace or an Owner Area, and can never hold a Manager role.
 *
 * Only a Mercurius e-mail address that isn't a shared mailbox (D-292) may hold a session. A forgotten password is
 * reset by a one-time link e-mailed to that address, opening on the Staff
 * Console's own address (D-246); its reset tokens are in the staff schema, so a
 * People link opens nothing here. A lost second factor is reset by another staff
 * member, never by e-mail.
 */
export function createStaffAuth({
  database,
  clock,
  mailer,
  connectionString = databaseUrl(),
}: {
  /** The Staff Console's role, for the copy of each password-reset e-mail. */
  database: StaffConsoleDatabase;
  clock: Clock;
  mailer: MailTransport;
  connectionString?: string;
}): LoginAuth {
  return createLoginAuth({
    schema: "staff",
    role: "hoa_staff_auth",
    surface: "staff",
    baseURL: staffOrigin(),
    secret: staffAuthSecret(),
    issuer: "Mercurius HOA Staff",
    connectionString,
    sendResetPassword: staffPasswordResetSender({ database, clock, mailer }),
    mayHoldSession: ({ email }) => mayBeStaffLogin(email),
  });
}
