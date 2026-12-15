/**
 * The address router's rules (D-065, D-119). One deployment serves every
 * surface; the request's host decides which one:
 *
 *   <subdomain>.<HOA domain>  an Association's Public Site, or a redirect from a
 *                             former subdomain
 *   app.<HOA domain>          the Workspace
 *   staff.<HOA domain>        the Staff Console
 *   any other host name       an Association's own domain, if one holds it
 *
 * Anything else serves nothing. Pure, so the proxy and the tests share it; the
 * proxy looks up which Association a subdomain or own domain names.
 */

export type Surface =
  | { kind: "site"; subdomain: string }
  | { kind: "own-domain"; domain: string }
  | { kind: "workspace" }
  | { kind: "staff" }
  | { kind: "none" };

/**
 * Labels that name a surface or are kept back, so no Association can take them.
 * "staging" names the protected staging addresses (app.staging. and so on, #75).
 */
const RESERVED_SUBDOMAINS = new Set(["app", "staff", "www", "api", "admin", "mail", "static", "assets", "staging"]);

const SUBDOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export type SubdomainProblem = "malformed" | "reserved";

/** Why a label can't be an Association's subdomain, or null when it can. */
export function subdomainProblem(label: string): SubdomainProblem | null {
  if (!SUBDOMAIN_PATTERN.test(label)) return "malformed";
  if (RESERVED_SUBDOMAINS.has(label)) return "reserved";
  return null;
}

/** A host name as addresses compare it: lower case, with no final dot. */
function normaliseHost(name: string): string {
  return name.trim().toLowerCase().replace(/\.$/, "");
}

export function surfaceForHost(host: string | null | undefined, hoaDomain: string): Surface {
  if (!host) return { kind: "none" };
  const hostname = normaliseHost(host.trim().replace(/:\d+$/, ""));
  const domain = normaliseHost(hoaDomain);
  const suffix = `.${domain}`;
  if (!hostname.endsWith(suffix)) {
    return hostname !== domain && isHostName(hostname) ? { kind: "own-domain", domain: hostname } : { kind: "none" };
  }

  const label = hostname.slice(0, -suffix.length);
  if (label === "app") return { kind: "workspace" };
  if (label === "staff") return { kind: "staff" };
  if (subdomainProblem(label) === null) return { kind: "site", subdomain: label };
  return { kind: "none" };
}

// ---------------------------------------------------------------------------
// Own domains (D-065)
// ---------------------------------------------------------------------------

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
/** Two or more labels, the last starting with a letter, so never an IP address. */
const HOST_NAME_PATTERN = new RegExp(`^(?:${LABEL}\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$`);

function isHostName(name: string): boolean {
  return name.length <= 253 && HOST_NAME_PATTERN.test(name);
}

/** An own domain as staff typed it, in the form it is kept: lower case, no final dot. */
export function normaliseOwnDomain(input: string): string {
  return normaliseHost(input);
}

export type OwnDomainProblem = "malformed" | "mercurius";

/**
 * Why a host name can't be an Association's own domain, or null when it can. A
 * name under the HOA domain is Mercurius's, never an own domain.
 */
export function ownDomainProblem(domain: string, hoaDomain: string): OwnDomainProblem | null {
  if (!isHostName(domain)) return "malformed";
  const mercurius = normaliseHost(hoaDomain);
  if (domain === mercurius || domain.endsWith(`.${mercurius}`)) return "mercurius";
  return null;
}

// ---------------------------------------------------------------------------
// Serving or redirecting an Association's address (D-065, D-073)
// ---------------------------------------------------------------------------

/** What the database says about the Association an address names. */
export interface SiteAddress {
  /** How the address named it. */
  matched: "subdomain" | "former_subdomain" | "own_domain";
  /** Its current subdomain. */
  subdomain: string;
  /** Its own domain, if one is connected, and whether hosting has found it configured. */
  ownDomain: string | null;
  ownDomainConfigured: boolean;
  /** It has left Mercurius HOA. */
  readOnly: boolean;
}

export type SiteRoute = { kind: "serve"; subdomain: string } | { kind: "redirect"; host: string } | { kind: "none" };

/**
 * What an Association's address does. Its current subdomain and its own domain
 * serve the site; a former subdomain redirects to its current address, and the
 * subdomain to the own domain once hosting has found that configured. An
 * Association that has left serves nothing at any of its addresses.
 */
export function siteRoute(address: SiteAddress | null, hoaDomain: string): SiteRoute {
  if (!address || address.readOnly) return { kind: "none" };
  if (address.matched === "own_domain") return { kind: "serve", subdomain: address.subdomain };
  if (address.ownDomain && address.ownDomainConfigured) return { kind: "redirect", host: address.ownDomain };
  if (address.matched === "former_subdomain") return { kind: "redirect", host: `${address.subdomain}.${hoaDomain}` };
  return { kind: "serve", subdomain: address.subdomain };
}

/** The same request at another host: scheme, port, path and query kept. */
export function addressRedirect(url: URL, host: string): URL {
  const target = new URL(url.href);
  target.hostname = host;
  return target;
}

/**
 * The internal route that serves `pathname` on a surface. Every external path is
 * prefixed, so no address can reach another surface's routes.
 */
export function internalPath(surface: Surface, pathname: string): string {
  const path = pathname === "/" ? "" : pathname;
  switch (surface.kind) {
    case "site":
      return `/site/${surface.subdomain}${path}`;
    case "workspace":
      return `/workspace${path}`;
    case "staff":
      return `/staff-console${path}`;
    // The proxy resolves an own domain to its Association's site first.
    case "own-domain":
    case "none":
      return `/no-site${path}`;
  }
}

/**
 * Whether a path on the Workspace's address is a Board Packet share link or its
 * PDF (D-127), opened with no login. Like the rest of the Workspace it is never
 * cached or indexed, and it never sends its token on as a referrer.
 */
export function isShareLinkPath(pathname: string): boolean {
  return pathname.startsWith("/p/");
}

/** The paths on an Association's address that sign in to, ask for, or are, its Owner Area. */
const OWNER_AREA_PATHS = ["/owner-area", "/sign-in", "/invitation", "/confirm-email", "/access-request"];

/**
 * Whether a path on an Association's address is private: the Owner Area, its
 * sign-in, the Access Request form, an invitation link or a link confirming a new
 * login e-mail. Such responses are never cached or indexed
 * (D-119); the rest of the Public Site may be.
 */
export function isOwnerAreaPath(pathname: string): boolean {
  return OWNER_AREA_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}
