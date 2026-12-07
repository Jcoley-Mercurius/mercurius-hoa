import type { Surface } from "./address";

/**
 * Each address has its own session cookie (D-119). The cookie is host-only: it
 * never carries a Domain attribute, so the browser sends it back only to the
 * exact address that set it, and never to a sibling subdomain. Over HTTPS the
 * `__Host-` prefix makes the browser enforce that too.
 *
 * The Workspace's, and each Association site's for its Owner Area, is the People
 * login's session cookie (Better Auth names its other cookies hoa-workspace-* and
 * hoa-site-* the same way). The cookie name is the same on every Association's
 * address, but being host-only each address holds its own. The Staff Console's is
 * the staff login's session cookie, from the separate Staff instance (D-126).
 */
export function surfaceCookie(surface: Exclude<Surface["kind"], "none">, secure: boolean) {
  return {
    name: `${secure ? "__Host-" : ""}hoa-${surface}-session`,
    options: { httpOnly: true, sameSite: "lax" as const, secure, path: "/" },
  };
}
