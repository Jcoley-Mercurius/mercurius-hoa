import { NextResponse, type NextRequest } from "next/server";

import {
  addressRedirect,
  internalPath,
  isOwnerAreaPath,
  isShareLinkPath,
  siteRoute,
  surfaceForHost,
  type Surface,
} from "@/lib/routing/address";
import { getDatabase } from "@/server/db/database";

/**
 * The address router (D-065, D-119). Rewrites every request to the internal
 * route of the surface its host names; an unrecognised host serves nothing. An
 * Association's address is looked up: a former subdomain redirects to its
 * current address, a subdomain to a configured own domain, and an Association
 * that has left serves nothing.
 */
export async function proxy(request: NextRequest) {
  // X-Forwarded-Host first: Vercel's edge sets it to the address the browser
  // asked for, and Next sets it from Host before rendering a server action's
  // redirect target through an internal request whose own Host has no surface.
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const domain = hoaDomain();
  let surface: Surface = surfaceForHost(host, domain);
  if (surface.kind === "site" || surface.kind === "own-domain") {
    const address = await getDatabase().siteAddress(
      surface.kind === "site" ? { subdomain: surface.subdomain } : { domain: surface.domain },
    );
    const route = siteRoute(address, domain);
    if (route.kind === "redirect") {
      // Temporary, so a browser never keeps a redirect that a later change undoes.
      const response = NextResponse.redirect(addressRedirect(publicUrl(request, host), route.host), 307);
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }
    surface = route.kind === "serve" ? { kind: "site", subdomain: route.subdomain } : { kind: "none" };
  }
  const url = request.nextUrl.clone();
  url.pathname = internalPath(surface, request.nextUrl.pathname);
  const response = NextResponse.rewrite(url);

  const ownerArea = surface.kind === "site" && isOwnerAreaPath(request.nextUrl.pathname);
  if (surface.kind === "workspace" || surface.kind === "staff" || ownerArea) {
    // Private surfaces, and the Owner Area on an Association's address, are never cached or indexed.
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  if (surface.kind === "workspace" && isShareLinkPath(request.nextUrl.pathname)) {
    // A Board Packet share link's token is its only key: never pass it on (D-127).
    response.headers.set("Referrer-Policy", "no-referrer");
  }

  // Every surface's session cookie is set only at sign-in: People sessions for
  // the Workspace and the Owner Area, staff sessions for the Staff Console.
  return response;
}

/** The address the browser asked for, which a redirect keeps all but the host of. */
function publicUrl(request: NextRequest, host: string | null): URL {
  const url = new URL(request.nextUrl.href);
  if (host) url.host = host;
  const protocol = request.headers.get("x-forwarded-proto");
  if (protocol === "https" || protocol === "http") url.protocol = `${protocol}:`;
  return url;
}

function hoaDomain(): string {
  const domain = process.env.HOA_DOMAIN;
  if (domain) return domain;
  if (process.env.NODE_ENV === "production") throw new Error("HOA_DOMAIN must be set in production.");
  return "localhost";
}

// Scheduled jobs (/api/cron/) answer on any address, outside the router: Vercel
// calls them on the deployment's own address, and each checks the cron secret.
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/cron/).*)"],
};
