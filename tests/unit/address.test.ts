import { describe, expect, it } from "vitest";

import {
  addressRedirect,
  internalPath,
  isOwnerAreaPath,
  isShareLinkPath,
  normaliseOwnDomain,
  ownDomainProblem,
  siteRoute,
  subdomainProblem,
  surfaceForHost,
  type SiteAddress,
} from "@/lib/routing/address";
import { surfaceCookie } from "@/lib/routing/surface-cookie";

describe("surfaceForHost", () => {
  it.each([
    ["heronreach-demo.mercuriushoa.com", { kind: "site", subdomain: "heronreach-demo" }],
    ["HeronReach-Demo.MercuriusHOA.com.", { kind: "site", subdomain: "heronreach-demo" }],
    ["app.mercuriushoa.com", { kind: "workspace" }],
    ["staff.mercuriushoa.com", { kind: "staff" }],
    ["mercuriushoa.com", { kind: "none" }],
    ["www.mercuriushoa.com", { kind: "none" }],
    ["a.b.mercuriushoa.com", { kind: "none" }],
    // Any other host name may be an Association's own domain (D-065).
    ["heronreach.org", { kind: "own-domain", domain: "heronreach.org" }],
    ["WWW.HeronReach.org.", { kind: "own-domain", domain: "www.heronreach.org" }],
    ["evil-mercuriushoa.com", { kind: "own-domain", domain: "evil-mercuriushoa.com" }],
    ["127.0.0.1", { kind: "none" }],
    ["intranet", { kind: "none" }],
    ["bad_host.org", { kind: "none" }],
    ["", { kind: "none" }],
  ])("%s", (host, expected) => {
    expect(surfaceForHost(host, "mercuriushoa.com")).toEqual(expected);
  });

  it("serves the protected staging addresses only where HOA_DOMAIN is the staging domain (#75)", () => {
    const staging = "staging.mercuriuscommunities.com";
    expect(surfaceForHost(`app.${staging}`, staging)).toEqual({ kind: "workspace" });
    expect(surfaceForHost(`heronreach-demo.${staging}`, staging)).toEqual({ kind: "site", subdomain: "heronreach-demo" });
    expect(surfaceForHost(`app.${staging}`, "mercuriuscommunities.com")).toEqual({ kind: "none" });
    expect(surfaceForHost(staging, "mercuriuscommunities.com")).toEqual({ kind: "none" });
  });

  it("ignores the port, as on localhost", () => {
    expect(surfaceForHost("heronreach-demo.localhost:3000", "localhost")).toEqual({
      kind: "site",
      subdomain: "heronreach-demo",
    });
    expect(surfaceForHost("app.localhost:3000", "localhost")).toEqual({ kind: "workspace" });
    expect(surfaceForHost("localhost:3000", "localhost")).toEqual({ kind: "none" });
    expect(surfaceForHost("heronreach.example:3000", "localhost")).toEqual({
      kind: "own-domain",
      domain: "heronreach.example",
    });
  });
});

describe("ownDomainProblem", () => {
  it.each([
    ["heronreach.org", null],
    ["www.heronreach.org", null],
    ["heron-reach.co.uk", null],
    ["heronreach", "malformed"],
    ["https://heronreach.org", "malformed"],
    ["heronreach.org/notices", "malformed"],
    ["-heronreach.org", "malformed"],
    ["192.168.1.10", "malformed"],
    ["heron reach.org", "malformed"],
    ["mercuriushoa.com", "mercurius"],
    ["heronreach.mercuriushoa.com", "mercurius"],
  ])("%s", (domain, expected) => {
    expect(ownDomainProblem(domain, "mercuriushoa.com")).toBe(expected);
  });

  it("is checked after normalising what staff typed", () => {
    expect(normaliseOwnDomain("  WWW.HeronReach.ORG. ")).toBe("www.heronreach.org");
  });
});

describe("siteRoute", () => {
  const site = (overrides: Partial<SiteAddress> = {}): SiteAddress => ({
    matched: "subdomain",
    subdomain: "heronreach",
    ownDomain: null,
    ownDomainConfigured: false,
    readOnly: false,
    ...overrides,
  });

  it("serves nothing for an address no Association holds", () => {
    expect(siteRoute(null, "mercuriushoa.com")).toEqual({ kind: "none" });
  });

  it("serves an Association at its current subdomain", () => {
    expect(siteRoute(site(), "mercuriushoa.com")).toEqual({ kind: "serve", subdomain: "heronreach" });
  });

  it("redirects a former subdomain to the current one (D-065)", () => {
    expect(siteRoute(site({ matched: "former_subdomain" }), "mercuriushoa.com")).toEqual({
      kind: "redirect",
      host: "heronreach.mercuriushoa.com",
    });
  });

  it("serves an own domain as soon as it is connected, but redirects to it only once configured", () => {
    const pending = site({ ownDomain: "heronreach.org" });
    expect(siteRoute(pending, "mercuriushoa.com")).toEqual({ kind: "serve", subdomain: "heronreach" });
    expect(siteRoute({ ...pending, matched: "own_domain" }, "mercuriushoa.com")).toEqual({
      kind: "serve",
      subdomain: "heronreach",
    });

    const configured = site({ ownDomain: "heronreach.org", ownDomainConfigured: true });
    expect(siteRoute(configured, "mercuriushoa.com")).toEqual({ kind: "redirect", host: "heronreach.org" });
    expect(siteRoute({ ...configured, matched: "former_subdomain" }, "mercuriushoa.com")).toEqual({
      kind: "redirect",
      host: "heronreach.org",
    });
    expect(siteRoute({ ...configured, matched: "own_domain" }, "mercuriushoa.com")).toEqual({
      kind: "serve",
      subdomain: "heronreach",
    });
  });

  it("serves nothing, not even a redirect, for an Association that has left (D-073)", () => {
    for (const matched of ["subdomain", "former_subdomain", "own_domain"] as const) {
      expect(siteRoute(site({ matched, readOnly: true }), "mercuriushoa.com")).toEqual({ kind: "none" });
    }
  });
});

describe("addressRedirect", () => {
  it("keeps the scheme, port, path and query, and changes only the host", () => {
    expect(addressRedirect(new URL("http://old.localhost:3290/notices?x=1"), "heronreach.example").href).toBe(
      "http://heronreach.example:3290/notices?x=1",
    );
    expect(addressRedirect(new URL("https://old.mercuriushoa.com/"), "heronreach.org").href).toBe(
      "https://heronreach.org/",
    );
  });
});

describe("internalPath", () => {
  it("prefixes every path with its surface, so no address reaches another's routes", () => {
    expect(internalPath({ kind: "site", subdomain: "heronreach-demo" }, "/")).toBe("/site/heronreach-demo");
    expect(internalPath({ kind: "site", subdomain: "heronreach-demo" }, "/notices")).toBe(
      "/site/heronreach-demo/notices",
    );
    expect(internalPath({ kind: "workspace" }, "/site/heronreach-demo")).toBe("/workspace/site/heronreach-demo");
    expect(internalPath({ kind: "staff" }, "/")).toBe("/staff-console");
    expect(internalPath({ kind: "none" }, "/notices")).toBe("/no-site/notices");
  });
});

describe("subdomainProblem", () => {
  it.each([
    ["heronreach-demo", null],
    ["a", null],
    ["app", "reserved"],
    ["staff", "reserved"],
    ["www", "reserved"],
    ["staging", "reserved"],
    ["-leading", "malformed"],
    ["trailing-", "malformed"],
    ["Upper", "malformed"],
    ["has.dot", "malformed"],
    ["a".repeat(64), "malformed"],
  ])("%s", (label, expected) => {
    expect(subdomainProblem(label)).toBe(expected);
  });
});

describe("surfaceCookie", () => {
  it("is host-only and named per surface", () => {
    const cookies = (["site", "workspace", "staff"] as const).map((surface) => surfaceCookie(surface, true));
    expect(new Set(cookies.map((c) => c.name)).size).toBe(3);
    for (const cookie of cookies) {
      expect(cookie.name.startsWith("__Host-")).toBe(true);
      expect(cookie.options).not.toHaveProperty("domain");
      expect(cookie.options).toMatchObject({ httpOnly: true, secure: true, path: "/" });
    }
    expect(surfaceCookie("workspace", false).name).toBe("hoa-workspace-session");
  });
});

describe("isOwnerAreaPath", () => {
  it.each([
    ["/owner-area", true],
    ["/owner-area/your-details", true],
    ["/sign-in", true],
    ["/sign-in/code", true],
    ["/access-request", true],
    ["/confirm-email/abc123", true],
    ["/invitation/abc123", true],
    ["/", false],
    ["/notices", false],
    ["/photo/123", false],
    ["/owner-areas", false],
    ["/sign-into", false],
  ])("%s", (path, expected) => {
    expect(isOwnerAreaPath(path)).toBe(expected);
  });
});

describe("isShareLinkPath", () => {
  it.each([
    ["/p/AAAAAAAAAAAAAAAAAAAAAA", true],
    ["/p/AAAAAAAAAAAAAAAAAAAAAA/pdf", true],
    ["/p", false],
    ["/people", false],
    ["/associations", false],
  ])("%s", (path, expected) => {
    expect(isShareLinkPath(path)).toBe(expected);
  });
});
