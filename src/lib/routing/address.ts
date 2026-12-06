/**
 * The address router's rules (D-065, D-119). One deployment serves every
 * surface; the request's host decides which one:
 *
 *   <subdomain>.<HOA domain>  an Association's Public Site
 *   app.<HOA domain>          the Workspace
 *   staff.<HOA domain>        the Staff Console
 *
 * Anything else serves nothing. Pure, so the proxy and the tests share it.
 */

export type Surface =
  | { kind: "site"; subdomain: string }
  | { kind: "workspace" }
  | { kind: "staff" }
  | { kind: "none" };

/** Labels that name a surface or are kept back, so no Association can take them. */
const RESERVED_SUBDOMAINS = new Set(["app", "staff", "www", "api", "admin", "mail", "static", "assets"]);

const SUBDOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export type SubdomainProblem = "malformed" | "reserved";

/** Why a label can't be an Association's subdomain, or null when it can. */
export function subdomainProblem(label: string): SubdomainProblem | null {
  if (!SUBDOMAIN_PATTERN.test(label)) return "malformed";
  if (RESERVED_SUBDOMAINS.has(label)) return "reserved";
  return null;
}

export function surfaceForHost(host: string | null | undefined, hoaDomain: string): Surface {
  if (!host) return { kind: "none" };
  const hostname = host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  const domain = hoaDomain.trim().toLowerCase().replace(/\.$/, "");
  const suffix = `.${domain}`;
  if (!hostname.endsWith(suffix)) return { kind: "none" };

  const label = hostname.slice(0, -suffix.length);
  if (label === "app") return { kind: "workspace" };
  if (label === "staff") return { kind: "staff" };
  if (subdomainProblem(label) === null) return { kind: "site", subdomain: label };
  return { kind: "none" };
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
