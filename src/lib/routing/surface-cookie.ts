import type { Surface } from "./address";

/**
 * Each address has its own session cookie (D-119). The cookie is host-only: it
 * never carries a Domain attribute, so the browser sends it back only to the
 * exact address that set it, and never to a sibling subdomain. Over HTTPS the
 * `__Host-` prefix makes the browser enforce that too.
 *
 * Sign-in (tickets 02 and 03) keeps its sessions in these cookies; until then they
 * hold an anonymous id.
 */
export function surfaceCookie(surface: Exclude<Surface["kind"], "none">, secure: boolean) {
  return {
    name: `${secure ? "__Host-" : ""}hoa-${surface}-session`,
    options: { httpOnly: true, sameSite: "lax" as const, secure, path: "/" },
  };
}
