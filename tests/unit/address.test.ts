import { describe, expect, it } from "vitest";

import { internalPath, isOwnerAreaPath, isShareLinkPath, subdomainProblem, surfaceForHost } from "@/lib/routing/address";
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
    ["heronreach.org", { kind: "none" }],
    ["evil-mercuriushoa.com", { kind: "none" }],
    ["", { kind: "none" }],
  ])("%s", (host, expected) => {
    expect(surfaceForHost(host, "mercuriushoa.com")).toEqual(expected);
  });

  it("ignores the port, as on localhost", () => {
    expect(surfaceForHost("heronreach-demo.localhost:3000", "localhost")).toEqual({
      kind: "site",
      subdomain: "heronreach-demo",
    });
    expect(surfaceForHost("app.localhost:3000", "localhost")).toEqual({ kind: "workspace" });
    expect(surfaceForHost("localhost:3000", "localhost")).toEqual({ kind: "none" });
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
