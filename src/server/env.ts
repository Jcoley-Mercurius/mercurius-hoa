/** The local Supabase database started by `npm run db:start`. */
export const LOCAL_DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:54422/postgres";

/** Signs Better Auth's cookies locally and in tests. Never used in production. */
const LOCAL_AUTH_SECRET = "local-development-secret-not-for-production-0000";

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

/** Signs and encrypts the People logins' cookies and second factors. */
export function peopleAuthSecret(): string {
  return required("PEOPLE_AUTH_SECRET", LOCAL_AUTH_SECRET);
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
