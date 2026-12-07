import { NextResponse, type NextRequest } from "next/server";

import { internalPath, isOwnerAreaPath, isShareLinkPath, surfaceForHost } from "@/lib/routing/address";

/**
 * The address router (D-119). Rewrites every request to the internal route of
 * the surface its host names; an unrecognised host serves nothing.
 */
export function proxy(request: NextRequest) {
  // X-Forwarded-Host first: Vercel's edge sets it to the address the browser
  // asked for, and Next sets it from Host before rendering a server action's
  // redirect target through an internal request whose own Host has no surface.
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const surface = surfaceForHost(host, hoaDomain());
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

function hoaDomain(): string {
  const domain = process.env.HOA_DOMAIN;
  if (domain) return domain;
  if (process.env.NODE_ENV === "production") throw new Error("HOA_DOMAIN must be set in production.");
  return "localhost";
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
