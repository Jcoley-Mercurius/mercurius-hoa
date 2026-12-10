import { createHmac } from "node:crypto";

/** The local Supabase database started by `npm run db:start`. */
export const LOCAL_DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:54422/postgres";

/** Signs Better Auth's cookies locally and in tests. Never used in production. */
const LOCAL_AUTH_SECRET = "local-development-secret-not-for-production-0000";
/** The same for staff logins: a different secret, so neither instance can read the other's cookies. */
const LOCAL_STAFF_AUTH_SECRET = "local-development-staff-secret-not-for-production-0000";

function required(name: string, localDefault: string): string {
  const value = process.env[name];
  if (value) return value;
  if (process.env.NODE_ENV === "production") {
    throw new Error(`${name} must be set in production.`);
  }
  return localDefault;
}

export function databaseUrl(): string {
  return required("DATABASE_URL", LOCAL_DATABASE_URL);
}

/** The domain Association subdomains, app. and staff. hang off (D-119). */
export function hoaDomain(): string {
  return required("HOA_DOMAIN", "localhost").trim().toLowerCase().replace(/\.$/, "");
}

/** Whether addresses are served over HTTPS: everywhere but a local domain. */
export function servedSecurely(domain = hoaDomain()): boolean {
  return !(domain === "localhost" || domain.endsWith(".localhost"));
}

/**
 * The Workspace's own origin, for links in e-mail. Locally the port comes from
 * HOA_PORT (3000 by default); deployed addresses use the scheme's default port.
 */
export function workspaceOrigin(): string {
  const domain = hoaDomain();
  if (servedSecurely(domain)) return `https://app.${domain}`;
  return `http://app.${domain}:${process.env.HOA_PORT || "3000"}`;
}

/** The Staff Console's own origin (D-119). */
export function staffOrigin(): string {
  const domain = hoaDomain();
  if (servedSecurely(domain)) return `https://staff.${domain}`;
  return `http://staff.${domain}:${process.env.HOA_PORT || "3000"}`;
}

/** An Association's Public Site origin at its Mercurius subdomain, for links from the Workspace. */
export function siteOrigin(subdomain: string): string {
  const domain = hoaDomain();
  if (servedSecurely(domain)) return `https://${subdomain}.${domain}`;
  return `http://${subdomain}.${domain}:${process.env.HOA_PORT || "3000"}`;
}

/** Signs and encrypts the People logins' cookies and second factors. */
export function peopleAuthSecret(): string {
  return required("PEOPLE_AUTH_SECRET", LOCAL_AUTH_SECRET);
}

/** Signs and encrypts staff logins' cookies and second factors; never the People secret. */
export function staffAuthSecret(): string {
  const secret = required("STAFF_AUTH_SECRET", LOCAL_STAFF_AUTH_SECRET);
  if (process.env.PEOPLE_AUTH_SECRET && secret === process.env.PEOPLE_AUTH_SECRET) {
    throw new Error("STAFF_AUTH_SECRET must differ from PEOPLE_AUTH_SECRET.");
  }
  return secret;
}

/**
 * Resend's API key. Without one, e-mail is written to the server log instead of
 * sent, which is only allowed outside production.
 */
export function resendApiKey(): string | null {
  const key = process.env.RESEND_API_KEY;
  if (key) return key;
  if (process.env.NODE_ENV === "production" && process.env.HOA_ALLOW_UNSENT_EMAIL !== "1") {
    throw new Error("RESEND_API_KEY must be set in production.");
  }
  return null;
}

/** The From address of every e-mail the app sends. */
export function emailFrom(): string {
  return required("EMAIL_FROM", "Mercurius HOA <no-reply@mercurius-hoa.localhost>");
}

/**
 * The Mercurius e-mail domains (D-126, D-150). A login at one of these, or at a
 * subdomain of one, can never be a Manager of a non-demo Association.
 */
export function mercuriusEmailDomains(): string[] {
  return (process.env.MERCURIUS_EMAIL_DOMAINS || "mercuriusmarketplace.com")
    .split(",")
    .map((domain) => domain.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * The shared Mercurius Staff address that each Referral Request, and each
 * withdrawal, is e-mailed to (D-109).
 */
export function mercuriusStaffEmail(): string {
  return required("MERCURIUS_STAFF_EMAIL", "referrals@mercurius-hoa.localhost").trim().toLowerCase();
}

/**
 * The Mercurius address for problems with the app itself, given on the
 * Mercurius-wide Accessibility page (D-162).
 */
export function mercuriusHelpEmail(): string {
  return required("MERCURIUS_HELP_EMAIL", "help@mercurius-hoa.localhost").trim();
}

/** The local Supabase stack's default JWT secret, which signs its Storage keys. */
const LOCAL_SUPABASE_JWT_SECRET = "super-secret-jwt-token-with-at-least-32-characters-long";

/**
 * The Supabase project whose Storage holds the files (D-123). Server code calls it
 * with the service key, and the browser uploads to it through one-time signed
 * addresses, so it must be reachable from both.
 */
export function supabaseUrl(): string {
  return required("SUPABASE_URL", "http://127.0.0.1:54421").replace(/\/+$/, "");
}

/** Storage's service key. Locally it is signed with the local stack's default secret. */
export function supabaseServiceRoleKey(): string {
  return required("SUPABASE_SERVICE_ROLE_KEY", localSupabaseServiceRoleKey());
}

/** A service-role key for the local Supabase stack, which accepts any key its default secret signs. */
export function localSupabaseServiceRoleKey(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ iss: "supabase-demo", role: "service_role", exp: 4102444800 })}`;
  const signature = createHmac("sha256", LOCAL_SUPABASE_JWT_SECRET).update(unsigned).digest("base64url");
  return `${unsigned}.${signature}`;
}

/**
 * The Turnstile keys for the Access Request form's human check (D-165). Without
 * them, the check is a fake that any page of this app passes, which is only
 * allowed outside production, or on the end-to-end test server, which says so.
 */
export function turnstileKeys(): { siteKey: string; secretKey: string } | null {
  const siteKey = process.env.TURNSTILE_SITE_KEY;
  const secretKey = process.env.TURNSTILE_SECRET_KEY;
  if (siteKey && secretKey) return { siteKey, secretKey };
  if (process.env.NODE_ENV === "production" && process.env.HOA_FAKE_HUMAN_CHECK !== "1") {
    throw new Error("TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY must be set in production.");
  }
  return null;
}

/**
 * The secret Vercel sends as a bearer token on each scheduled call (the weekday
 * digest, D-137), so nobody else can set the job off.
 */
export function cronSecret(): string {
  return required("CRON_SECRET", "local-cron-secret-not-for-production");
}
