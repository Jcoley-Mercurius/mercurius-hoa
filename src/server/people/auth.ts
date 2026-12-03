import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins";
import { CamelCasePlugin, Kysely } from "kysely";
import pg from "pg";

import { surfaceCookie } from "@/lib/routing/surface-cookie";
import type { Clock } from "@/server/clock/clock";
import type { Database } from "@/server/db/database";
import { roleScopedPostgresDialect } from "@/server/db/role-scoped-dialect";
import { databaseUrl, peopleAuthSecret, servedSecurely, workspaceOrigin } from "@/server/env";
import { deliverEmails, recordEmail } from "@/server/mail/outbox";
import type { MailTransport } from "@/server/mail/transport";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./invitations";

/**
 * The People Better Auth instance (D-126): Managers and Parcel Owners, one login
 * per person. Its tables are in the people schema and it runs as
 * hoa_people_auth, which can reach nothing else.
 *
 * Only server code calls it, through `auth.api`; no HTTP handler is mounted, so
 * Better Auth's own routes, sign-up among them, are not reachable from outside.
 * Logins are created only by accepting an invitation.
 *
 * It is configured once per surface a person signs in on: the Workspace, and an
 * Association's own address for the Owner Area. The logins are the same; only
 * the cookies differ, so a session never crosses addresses (D-119).
 */

const PEOPLE_AUTH_ROLE = "hoa_people_auth";

export function createPeopleAuth({
  database,
  mailer,
  clock,
  connectionString = databaseUrl(),
  surface = "workspace",
}: {
  /** The app's data module, for the copy of each password-reset e-mail. */
  database: Database;
  mailer: MailTransport;
  clock: Clock;
  connectionString?: string;
  /** Where its sessions are used: the Workspace, or an Association's site and Owner Area. */
  surface?: "workspace" | "site";
}) {
  const db = new Kysely<unknown>({
    dialect: roleScopedPostgresDialect(new pg.Pool({ connectionString, max: 5 }), PEOPLE_AUTH_ROLE),
    plugins: [new CamelCasePlugin()],
  });

  // Each address has its own cookies (D-119): host-only, never with a Domain,
  // and over HTTPS with the __Host- prefix. They belong to this surface alone.
  const secure = servedSecurely();
  const cookie = (name: string) => ({ name: `${secure ? "__Host-" : ""}hoa-${surface}-${name}` });

  return betterAuth({
    appName: "Mercurius HOA",
    baseURL: workspaceOrigin(),
    secret: peopleAuthSecret(),
    database: { db, type: "postgres", schemaName: "people", transaction: true },

    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 60 * 60,
      async sendResetPassword({ user, token }) {
        if ((user as { signInDisabled?: boolean }).signInDisabled) return;
        const link = `${workspaceOrigin()}/reset-password/${token}`;
        const message = await database.outsideAssociation((tx) =>
          recordEmail(tx, {
            associationId: null,
            demo: false,
            now: clock.now(),
            email: {
              kind: "password_reset",
              to: user.email,
              audience: "other",
              subject: "Reset your Mercurius HOA password",
              text: [
                "Someone asked to reset the password of your Mercurius HOA login.",
                "",
                "Open this link within an hour to choose a new password:",
                link,
                "",
                "Your authenticator app stays as it is. If you didn't ask for this, you can ignore this e-mail.",
              ].join("\n"),
              oneTimeLinks: [link],
            },
          }),
        );
        if (message) await deliverEmails({ database, transport: mailer, clock }, [message]);
      },
    },

    user: {
      additionalFields: {
        camLicenceNumber: { type: "string", required: false, input: false },
        signInDisabled: { type: "boolean", required: false, defaultValue: false, input: false },
      },
    },

    advanced: {
      database: { generateId: "uuid" },
      useSecureCookies: false,
      defaultCookieAttributes: { secure, sameSite: "lax", path: "/", httpOnly: true },
      cookies: {
        session_token: { name: surfaceCookie(surface, secure).name },
        session_data: cookie("session-data"),
        account_data: cookie("account-data"),
        dont_remember: cookie("dont-remember"),
        two_factor: cookie("two-factor"),
        trust_device: cookie("trust-device"),
      },
    },

    // Slowing down is done by the app's own throttle, which also covers
    // invitation acceptance; Better Auth's limiter only guards its HTTP routes.
    rateLimit: { enabled: false },

    databaseHooks: {
      session: {
        create: {
          // A fictional demo person can never hold a session (D-150).
          async before(session) {
            const user = await db
              .withSchema("people")
              .selectFrom("user" as never)
              .select("signInDisabled" as never)
              .where("id" as never, "=", session.userId as never)
              .executeTakeFirst();
            if (!user || (user as { signInDisabled: boolean }).signInDisabled) return false;
          },
        },
      },
    },

    plugins: [
      twoFactor({
        issuer: "Mercurius HOA",
        // D-126: repeated failures slow down; nothing locks a login.
        accountLockout: { enabled: false },
      }),
      // Writes Better Auth's cookies from server actions. Must come last.
      nextCookies(),
    ],
  });
}

export type PeopleAuth = ReturnType<typeof createPeopleAuth>;
