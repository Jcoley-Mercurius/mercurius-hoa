/**
 * Where an Association's own domain is served from (D-065, D-119). Vercel serves
 * every address and issues its certificates, so connecting an own domain adds
 * it to the project, and hosting says which DNS records the Association must
 * set. This is the adapter; tests and the end-to-end server use the fake.
 *
 * A bare domain's `www.` form, or a `www.` name's bare domain, is its other
 * form (D-240). Connecting an own domain adds its other form too, as a
 * permanent redirect to it; any other name has no other form.
 *
 * Every call is safe to repeat: connecting a domain the project already has, or
 * releasing one it doesn't, succeeds, and leaves the domain redirecting where
 * the call asked. So a command calls hosting first and records the result
 * after, and a retry after a failure in between does no harm.
 */

/** A DNS record an Association's DNS provider must hold. Names are in full. */
export interface DnsRecord {
  type: "A" | "CNAME" | "TXT";
  name: string;
  value: string;
}

/** What hosting says about an own domain: the records to set, and whether it works yet. */
export interface DomainSetup {
  records: DnsRecord[];
  /** The domain points at hosting and its ownership is verified, so it can serve the site. */
  configured: boolean;
  /**
   * The bare domain hosting takes the name to be under: heronreach.org for
   * www.heronreach.org, and example.co.uk for www.example.co.uk.
   */
  apex: string;
}

/**
 * The other form of a domain (D-240): `www.` and the domain when it is the bare
 * domain, the bare domain when it is `www.` and the bare domain, otherwise none.
 * The bare domain is hosting's, not a count of dots.
 */
export function otherFormOf(domain: string, apex: string): string | null {
  if (domain === apex) return `www.${domain}`;
  if (domain === `www.${apex}`) return apex;
  return null;
}

export interface DomainHosting {
  /**
   * Adds the domain to hosting. With redirectTo, the domain redirects there
   * permanently instead of serving the site; without it, it serves the site.
   */
  connect(domain: string, options?: { redirectTo?: string }): Promise<DomainSetup>;
  /** Asks hosting again whether the domain is configured, verifying it if it can. */
  check(domain: string): Promise<DomainSetup>;
  /** Removes the domain from hosting. */
  release(domain: string): Promise<void>;
}

/** Hosting failed or refused. Nothing has been recorded. */
export class HostingFailed extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HostingFailed";
  }
}

/** Hosting isn't set up in this deployment, so trying again won't help (D-290). */
export class HostingUnavailable extends HostingFailed {
  constructor() {
    super("Connecting an Association's own domain isn't available yet. Its Mercurius subdomain keeps working.");
    this.name = "HostingUnavailable";
  }
}

// ---------------------------------------------------------------------------
// Vercel
// ---------------------------------------------------------------------------

/** A permanent redirect that keeps the method, as Vercel recommends. */
const PERMANENT_REDIRECT = 308;

export interface VercelSettings {
  token: string;
  projectId: string;
  teamId: string | null;
  fetch?: typeof fetch;
}

interface ProjectDomain {
  name: string;
  apexName: string;
  redirect?: string | null;
  verified: boolean;
  verification?: { type: string; domain: string; value: string }[];
}

interface DomainConfig {
  misconfigured: boolean;
  recommendedIPv4?: { rank: number; value: string[] }[];
  recommendedCNAME?: { rank: number; value: string }[];
}

/** Vercel's REST API: the project's domains and each domain's configuration. */
export function vercelHosting(settings: VercelSettings): DomainHosting {
  const call = settings.fetch ?? fetch;

  async function request(method: string, path: string, query: Record<string, string> = {}, body?: object) {
    const url = new URL(`https://api.vercel.com${path}`);
    if (settings.teamId) url.searchParams.set("teamId", settings.teamId);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    const response = await call(url, {
      method,
      headers: { Authorization: `Bearer ${settings.token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    const payload = (await response.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
    return { status: response.status, payload };
  }

  function failed(what: string, status: number, payload: { error?: { message?: string } }): HostingFailed {
    return new HostingFailed(`Vercel couldn't ${what} (${status}${payload.error?.message ? `: ${payload.error.message}` : ""}).`);
  }

  const project = (domain: string) =>
    `/v9/projects/${encodeURIComponent(settings.projectId)}/domains/${encodeURIComponent(domain)}`;

  async function projectDomain(domain: string): Promise<ProjectDomain> {
    const { status, payload } = await request("GET", project(domain));
    if (status !== 200) throw failed(`read ${domain}`, status, payload);
    return payload as unknown as ProjectDomain;
  }

  async function setup(found: ProjectDomain): Promise<DomainSetup> {
    const { status, payload } = await request("GET", `/v6/domains/${encodeURIComponent(found.name)}/config`, {
      projectIdOrName: settings.projectId,
    });
    if (status !== 200) throw failed(`read the configuration of ${found.name}`, status, payload);
    const config = payload as unknown as DomainConfig;
    const preferred = <T extends { rank: number }>(options: T[] | undefined) =>
      [...(options ?? [])].sort((a, b) => a.rank - b.rank)[0];

    const records: DnsRecord[] = [];
    if (found.name === found.apexName) {
      const ip = preferred(config.recommendedIPv4)?.value[0];
      if (ip) records.push({ type: "A", name: found.name, value: ip });
    } else {
      const cname = preferred(config.recommendedCNAME)?.value;
      if (cname) records.push({ type: "CNAME", name: found.name, value: cname.replace(/\.$/, "") });
    }
    for (const challenge of found.verified ? [] : (found.verification ?? [])) {
      if (challenge.type === "TXT") records.push({ type: "TXT", name: challenge.domain, value: challenge.value });
    }
    return { records, configured: found.verified && !config.misconfigured, apex: found.apexName };
  }

  return {
    async connect(domain, options = {}) {
      const redirect = options.redirectTo ?? null;
      const redirection = { redirect, redirectStatusCode: redirect ? PERMANENT_REDIRECT : null };
      const { status, payload } = await request(
        "POST",
        `/v10/projects/${encodeURIComponent(settings.projectId)}/domains`,
        {},
        redirect ? { name: domain, ...redirection } : { name: domain },
      );
      if (status === 200) return setup(payload as unknown as ProjectDomain);
      // Vercel refuses a domain the project already has with a 400: carry on as
      // if just added, redirecting where asked. Anything else, such as another
      // project holding it, fails.
      if (status === 400) {
        const existing = await request("GET", project(domain));
        if (existing.status === 200) {
          const found = existing.payload as unknown as ProjectDomain;
          if ((found.redirect ?? null) === redirect) return setup(found);
          const changed = await request("PATCH", project(domain), {}, redirection);
          if (changed.status === 200) return setup(changed.payload as unknown as ProjectDomain);
          throw failed(`change where ${domain} redirects`, changed.status, changed.payload);
        }
      }
      throw failed(`add ${domain}`, status, payload);
    },

    async check(domain) {
      let found = await projectDomain(domain);
      if (!found.verified) {
        // Not verified yet is an answer, not a failure.
        const { status, payload } = await request("POST", `${project(domain)}/verify`);
        if (status === 200) found = payload as unknown as ProjectDomain;
      }
      return setup(found);
    },

    async release(domain) {
      const { status, payload } = await request("DELETE", project(domain));
      if (status !== 200 && status !== 404) throw failed(`remove ${domain}`, status, payload);
    },
  };
}

// ---------------------------------------------------------------------------
// The fake
// ---------------------------------------------------------------------------

/** Vercel's documented default records, which the fake asks for. */
export const FAKE_APEX_IP = "76.76.21.21";
export const FAKE_CNAME = "cname.vercel-dns.com";

/**
 * Suffixes under which a bare domain has three labels, as the public suffix
 * list Vercel uses has them. Enough for the fake to agree with Vercel on the
 * names the tests use; every other name's bare domain is its last two labels.
 */
const FAKE_TWO_LABEL_SUFFIXES = new Set(["co.uk", "org.uk", "com.au", "org.au"]);

/** The bare domain the fake takes a name to be under. */
export function fakeApex(domain: string): string {
  const labels = domain.split(".");
  const size = FAKE_TWO_LABEL_SUFFIXES.has(labels.slice(-2).join(".")) ? 3 : 2;
  return labels.slice(-size).join(".");
}

/**
 * Hosting in memory. A connected domain is not configured until `configure` is
 * called, or, with `configuredOnCheck`, until the first check: the end-to-end
 * server can't be reached from the tests, so its checks always succeed.
 * `unconfigure` breaks a configured domain again, as a DNS change would.
 * `refuse` makes connecting a domain fail, as another Vercel project holding it
 * would.
 */
export class FakeDomainHosting implements DomainHosting {
  readonly connected = new Set<string>();
  /** Where each connected domain that redirects goes. */
  readonly redirects = new Map<string, string>();
  readonly released: string[] = [];
  private readonly configured = new Set<string>();
  private readonly refused = new Map<string, string>();
  /** Set to make the next call fail, as Vercel being down would. */
  failNext: string | null = null;

  constructor(private readonly options: { configuredOnCheck?: boolean } = {}) {}

  configure(domain: string) {
    this.configured.add(domain);
  }

  unconfigure(domain: string) {
    this.configured.delete(domain);
  }

  refuse(domain: string, message: string) {
    this.refused.set(domain, message);
  }

  async connect(domain: string, options: { redirectTo?: string } = {}): Promise<DomainSetup> {
    this.maybeFail();
    const refusal = this.refused.get(domain);
    if (refusal) throw new HostingFailed(refusal);
    this.connected.add(domain);
    if (options.redirectTo) this.redirects.set(domain, options.redirectTo);
    else this.redirects.delete(domain);
    return this.setup(domain);
  }

  async check(domain: string): Promise<DomainSetup> {
    this.maybeFail();
    if (!this.connected.has(domain)) throw new HostingFailed(`${domain} is not on hosting.`);
    if (this.options.configuredOnCheck) this.configured.add(domain);
    return this.setup(domain);
  }

  async release(domain: string): Promise<void> {
    this.maybeFail();
    this.connected.delete(domain);
    this.redirects.delete(domain);
    this.configured.delete(domain);
    this.released.push(domain);
  }

  private setup(domain: string): DomainSetup {
    const apex = fakeApex(domain);
    const configured = this.configured.has(domain);
    const records: DnsRecord[] = [
      domain === apex
        ? { type: "A", name: domain, value: FAKE_APEX_IP }
        : { type: "CNAME", name: domain, value: FAKE_CNAME },
    ];
    if (!configured) records.push({ type: "TXT", name: `_vercel.${domain}`, value: `vc-domain-verify=${domain},fake` });
    return { records, configured, apex };
  }

  private maybeFail() {
    if (this.failNext === null) return;
    const message = this.failNext;
    this.failNext = null;
    throw new HostingFailed(message);
  }
}

// ---------------------------------------------------------------------------
// Choosing one
// ---------------------------------------------------------------------------

/**
 * Hosting for a deployment with no Vercel token (D-290). Association subdomains
 * need no hosting call: the wildcard domain serves them (D-119). Only an own
 * domain does, and every such call is refused, so nothing is recorded.
 */
export class UnavailableDomainHosting implements DomainHosting {
  async connect(): Promise<DomainSetup> {
    throw new HostingUnavailable();
  }

  async check(): Promise<DomainSetup> {
    throw new HostingUnavailable();
  }

  async release(): Promise<void> {
    throw new HostingUnavailable();
  }
}

/**
 * Vercel when its settings are present. Without them, outside production (or on
 * the end-to-end test server, which says so with HOA_FAKE_DOMAIN_HOSTING) the
 * fake stands in; in production own domains are unavailable (D-290).
 */
export function defaultDomainHosting(): DomainHosting {
  const token = process.env.VERCEL_API_TOKEN;
  const projectId = process.env.VERCEL_PROJECT_ID;
  if (token && projectId) return vercelHosting({ token, projectId, teamId: process.env.VERCEL_TEAM_ID || null });
  if (process.env.NODE_ENV !== "production" || process.env.HOA_FAKE_DOMAIN_HOSTING === "1") {
    return new FakeDomainHosting({ configuredOnCheck: true });
  }
  return new UnavailableDomainHosting();
}