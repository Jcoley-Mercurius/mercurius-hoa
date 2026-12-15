import { afterEach, describe, expect, it, vi } from "vitest";

import {
  defaultDomainHosting,
  type DomainHosting,
  FakeDomainHosting,
  fakeApex,
  HostingFailed,
  HostingUnavailable,
  otherFormOf,
  UnavailableDomainHosting,
  vercelHosting,
} from "@/server/domains/hosting";

/**
 * Ticket 113: an own domain's other form, and how the Vercel adapter adds it as
 * a permanent redirect, safe to repeat (D-240).
 */

describe("an own domain's other form", () => {
  it("is the www. form of a bare domain, the bare domain of a www. name, and otherwise none", () => {
    expect(otherFormOf("heronreach.org", "heronreach.org")).toBe("www.heronreach.org");
    expect(otherFormOf("www.heronreach.org", "heronreach.org")).toBe("heronreach.org");
    expect(otherFormOf("hoa.example.com", "example.com")).toBeNull();
    expect(otherFormOf("www.hoa.example.com", "example.com")).toBeNull();
    // Hosting says which names are bare, not a count of dots.
    expect(otherFormOf("example.co.uk", "example.co.uk")).toBe("www.example.co.uk");
    expect(otherFormOf("www.example.co.uk", "example.co.uk")).toBe("example.co.uk");
  });

  it("is worked out by the fake from the same bare domains Vercel gives for the names the tests use", () => {
    expect(fakeApex("heronreach.org")).toBe("heronreach.org");
    expect(fakeApex("www.heronreach.org")).toBe("heronreach.org");
    expect(fakeApex("hoa.example.com")).toBe("example.com");
    expect(fakeApex("example.co.uk")).toBe("example.co.uk");
    expect(fakeApex("www.example.co.uk")).toBe("example.co.uk");
  });
});

interface Call {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

/** Vercel's API, answering from a table of method-and-path to status and payload. */
function fakeVercel(answers: Record<string, [number, object]>) {
  const calls: Call[] = [];
  const fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input));
    const call = {
      method: init?.method ?? "GET",
      path: url.pathname,
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
    };
    calls.push(call);
    const [status, payload] = answers[`${call.method} ${call.path}`] ?? [404, { error: { message: "Not found" } }];
    return new Response(JSON.stringify(payload), { status });
  }) as typeof globalThis.fetch;
  return { calls, hosting: vercelHosting({ token: "t", projectId: "p", teamId: null, fetch }) };
}

const CONFIG = { misconfigured: false, recommendedIPv4: [{ rank: 1, value: ["76.76.21.21"] }], recommendedCNAME: [{ rank: 1, value: "cname.vercel-dns.com." }] };

describe("the Vercel adapter", () => {
  it("adds the other form as a permanent redirect, with its own DNS record", async () => {
    const www = { name: "www.heronreach.org", apexName: "heronreach.org", redirect: "heronreach.org", verified: true };
    const { calls, hosting } = fakeVercel({
      "POST /v10/projects/p/domains": [200, www],
      "GET /v6/domains/www.heronreach.org/config": [200, CONFIG],
    });

    const setup = await hosting.connect("www.heronreach.org", { redirectTo: "heronreach.org" });
    expect(calls[0]).toEqual({
      method: "POST",
      path: "/v10/projects/p/domains",
      body: { name: "www.heronreach.org", redirect: "heronreach.org", redirectStatusCode: 308 },
    });
    expect(setup).toEqual({
      records: [{ type: "CNAME", name: "www.heronreach.org", value: "cname.vercel-dns.com" }],
      configured: true,
      apex: "heronreach.org",
    });
  });

  it("adds an own domain with no redirect, and gives hosting's bare domain", async () => {
    const { calls, hosting } = fakeVercel({
      "POST /v10/projects/p/domains": [200, { name: "example.co.uk", apexName: "example.co.uk", verified: true }],
      "GET /v6/domains/example.co.uk/config": [200, CONFIG],
    });
    expect(await hosting.connect("example.co.uk")).toMatchObject({
      records: [{ type: "A", name: "example.co.uk", value: "76.76.21.21" }],
      apex: "example.co.uk",
    });
    expect(calls[0]!.body).toEqual({ name: "example.co.uk" });
  });

  it("is safe to repeat: a name the project already has is left redirecting where the call asks", async () => {
    // Left over as the other form of an earlier connection, then connected as an own domain.
    const held = { name: "www.heronreach.org", apexName: "heronreach.org", redirect: "heronreach.org", verified: true };
    const { calls, hosting } = fakeVercel({
      "POST /v10/projects/p/domains": [400, { error: { code: "domain_already_in_use" } }],
      "GET /v9/projects/p/domains/www.heronreach.org": [200, held],
      "PATCH /v9/projects/p/domains/www.heronreach.org": [200, { ...held, redirect: null }],
      "GET /v6/domains/www.heronreach.org/config": [200, CONFIG],
    });
    expect(await hosting.connect("www.heronreach.org")).toMatchObject({ configured: true, apex: "heronreach.org" });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toContain("PATCH /v9/projects/p/domains/www.heronreach.org");
    expect(calls.find((call) => call.method === "PATCH")!.body).toEqual({ redirect: null, redirectStatusCode: null });
  });

  it("changes nothing when a name the project already has already redirects where asked", async () => {
    const held = { name: "www.heronreach.org", apexName: "heronreach.org", redirect: "heronreach.org", verified: true };
    const { calls, hosting } = fakeVercel({
      "POST /v10/projects/p/domains": [400, { error: { code: "domain_already_in_use" } }],
      "GET /v9/projects/p/domains/www.heronreach.org": [200, held],
      "GET /v6/domains/www.heronreach.org/config": [200, CONFIG],
    });
    await hosting.connect("www.heronreach.org", { redirectTo: "heronreach.org" });
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
  });

  it("fails when another project holds the name", async () => {
    const { hosting } = fakeVercel({
      "POST /v10/projects/p/domains": [409, { error: { message: "Another project holds it" } }],
    });
    await expect(hosting.connect("www.heronreach.org", { redirectTo: "heronreach.org" })).rejects.toThrow(
      "Vercel couldn't add www.heronreach.org (409: Another project holds it).",
    );
  });
});

describe("choosing hosting (D-290)", () => {
  afterEach(() => vi.unstubAllEnvs());

  function deployment(env: Record<string, string>) {
    for (const name of ["VERCEL_API_TOKEN", "VERCEL_PROJECT_ID", "HOA_FAKE_DOMAIN_HOSTING"]) vi.stubEnv(name, "");
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    return defaultDomainHosting();
  }

  it("starts in production without a Vercel token, with own domains unavailable", () => {
    expect(deployment({ NODE_ENV: "production", VERCEL_PROJECT_ID: "p" })).toBeInstanceOf(UnavailableDomainHosting);
  });

  it("uses the fake outside production and on the end-to-end server", () => {
    expect(deployment({ NODE_ENV: "development" })).toBeInstanceOf(FakeDomainHosting);
    expect(deployment({ NODE_ENV: "production", HOA_FAKE_DOMAIN_HOSTING: "1" })).toBeInstanceOf(FakeDomainHosting);
  });

  it("refuses every own-domain call, as a hosting failure that trying again won't fix", async () => {
    const hosting: DomainHosting = new UnavailableDomainHosting();
    for (const call of [hosting.connect("heronreach.org"), hosting.check("heronreach.org"), hosting.release("heronreach.org")]) {
      const error = await call.catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(HostingUnavailable);
      expect(error).toBeInstanceOf(HostingFailed);
      expect((error as Error).message).toBe(
        "Connecting an Association's own domain isn't available yet. Its Mercurius subdomain keeps working.",
      );
    }
  });
});
