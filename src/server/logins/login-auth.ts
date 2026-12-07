import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins";
import { CamelCasePlugin, Kysely } from "kysely";
import pg from "pg";

import { surfaceCookie } from "@/lib/routing/surface-cookie";
import { roleScopedPostgresDialect } from "@/server/db/role-scoped-dialect";
import { servedSecurely } from "@/server/env";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./passwords";

/**
 * One Better Auth configuration for both login instances (D-126): People
 * (Managers and Parcel Owners) and Staff (Mercurius Staff). Each keeps its tables
 * in its own schema and runs as its own role, which can reach nothing else, so a
 * login of one is never a login of the other.
 *
 * Only server code calls it, through `auth.api`; no HTTP handler is mounted, so
 * Better Auth's own routes, sign-up among them, are not reachable from outside.
 * Password sign-in needs a second factor (D-164: no passkeys), and repeated
 * failures slow down through the app's throttle; nothing locks a login.
 */

export interface LoginAuthConfig {
  /** The schema holding the instance's tables, and the role it runs as there. */
  schema: "people" | "staff";
  role: "hoa_people_auth" | "hoa_staff_auth";
  /** The address its cookies belong to (D-119). */
  surface: "workspace" | "site" | "staff";
  baseURL: string;
  secret: string;
  /** The name authenticator apps show for it. */
  issuer: string;
  connectionString: string;
  /** Sends a password-reset link. Without it, the instance offers no reset. */
  sendResetPassword?: (data: { user: { email: string; signInDisabled?: boolean }; token: string }) => Promise<void>;
  /** A further check before any session starts, such as the Mercurius domain for staff. */
  mayHoldSession?: (login: { email: string }) => boolean;
}

export function createLoginAuth(config: LoginAuthConfig) {
  const db = new Kysely<unknown>({
    dialect: roleScopedPostgresDialect(new pg.Pool({ connectionString: config.connectionString, max: 5 }), config.role),
    plugins: [new CamelCasePlugin()],
  });

  // Each address has its own cookies (D-119): host-only, never with a Domain,
  // and over HTTPS with the __Host- prefix. They belong to this surface alone.
  const secure = servedSecurely();
  const cookie = (name: string) => ({ name: `${secure ? "__Host-" : ""}hoa-${config.surface}-${name}` });
  const { sendResetPassword, mayHoldSession } = config;

  return betterAuth({
    appName: "Mercurius HOA",
    baseURL: config.baseURL,
    secret: config.secret,
    database: { db, type: "postgres", schemaName: config.schema, transaction: true },

    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 60 * 60,
      sendResetPassword: sendResetPassword
        ? async ({ user, token }) => sendResetPassword({ user: user as { email: string; signInDisabled?: boolean }, token })
        : undefined,
    },

    user: {
      additionalFields: {
        signInDisabled: { type: "boolean", required: false, defaultValue: false, input: false },
      },
    },

    advanced: {
      database: { generateId: "uuid" },
      useSecureCookies: false,
      defaultCookieAttributes: { secure, sameSite: "lax", path: "/", httpOnly: true },
      cookies: {
        session_token: { name: surfaceCookie(config.surface, secure).name },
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
          // A fictional person or staff actor can never hold a session (D-150, D-152).
          async before(session) {
            const login = (await db
              .withSchema(config.schema)
              .selectFrom("user" as never)
              .select(["signInDisabled", "email"] as never[])
              .where("id" as never, "=", session.userId as never)
              .executeTakeFirst()) as { signInDisabled: boolean; email: string } | undefined;
            if (!login || login.signInDisabled) return false;
            if (mayHoldSession && !mayHoldSession(login)) return false;
          },
        },
      },
    },

    plugins: [
      twoFactor({
        issuer: config.issuer,
        // D-126: repeated failures slow down; nothing locks a login.
        accountLockout: { enabled: false },
      }),
      // Writes Better Auth's cookies from server actions. Must come last.
      nextCookies(),
    ],
  });
}

export type LoginAuth = ReturnType<typeof createLoginAuth>;
