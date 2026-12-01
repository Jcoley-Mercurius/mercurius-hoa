import { NextResponse, type NextRequest } from "next/server";

import { internalPath, surfaceForHost } from "@/lib/routing/address";
import { surfaceCookie } from "@/lib/routing/surface-cookie";

/**
 * The address router (D-119). Rewrites every request to the internal route of
 * the surface its host names; an unrecognised host serves nothing.
 */
export function proxy(request: NextRequest) {
  const surface = surfaceForHost(request.headers.get("host"), hoaDomain());
  const url = request.nextUrl.clone();
  url.pathname = internalPath(surface, request.nextUrl.pathname);
  const response = NextResponse.rewrite(url);

  if (surface.kind === "workspace" || surface.kind === "staff") {
    // Private surfaces are never cached or indexed.
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");

    const cookie = surfaceCookie(surface.kind, request.nextUrl.protocol === "https:");
    if (!request.cookies.has(cookie.name)) {
      response.cookies.set(cookie.name, crypto.randomUUID(), cookie.options);
    }
  }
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
