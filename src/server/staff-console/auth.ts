import { databaseUrl, staffAuthSecret, staffOrigin } from "@/server/env";
import { createLoginAuth, type LoginAuth } from "@/server/logins/login-auth";
import { isMercuriusAddress } from "@/server/people/addresses";

/**
 * The Staff Better Auth instance (D-126): Mercurius Staff only. Its tables are in
 * the staff schema, its cookies belong to the Staff Console's address alone, and
 * it signs with its own secret. A staff login is not a People login, so it never
 * signs in to the Workspace or an Owner Area, and can never hold a Manager role.
 *
 * Only a Mercurius e-mail address may hold a session. There is no password reset
 * by e-mail; a lost second factor is reset by another staff member.
 */
export function createStaffAuth({ connectionString = databaseUrl() }: { connectionString?: string } = {}): LoginAuth {
  return createLoginAuth({
    schema: "staff",
    role: "hoa_staff_auth",
    surface: "staff",
    baseURL: staffOrigin(),
    secret: staffAuthSecret(),
    issuer: "Mercurius HOA Staff",
    connectionString,
    mayHoldSession: ({ email }) => isMercuriusAddress(email),
  });
}
