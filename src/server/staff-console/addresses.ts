import { sql } from "kysely";

import { normaliseOwnDomain, ownDomainProblem, subdomainProblem } from "@/lib/routing/address";
import { CommandRefused, READ_ONLY } from "@/server/commands/command";
import type { Tx } from "@/server/db/database";
import { HostingFailed, HostingUnavailable, otherFormOf, type DnsRecord } from "@/server/domains/hosting";
import { hoaDomain } from "@/server/env";
import { subdomainHeld } from "./associations";
import { isPostgresError } from "./database";
import type { SignedInStaff, StaffServices } from "./services";

/**
 * An Association's addresses, and its leaving (D-065, D-071, D-073, D-119).
 * Mercurius Staff change its subdomain, connect, check and release its own
 * domain, and record that it has left. Each writes its Mercurius activity entry
 * through a staff_console function (D-114, D-121).
 *
 * Hosting is called before anything is recorded. Its calls are safe to repeat,
 * so if recording then fails, doing the same again puts both right.
 *
 * An own domain that is a bare domain or its www. form has the other form too,
 * which hosting redirects to it (D-240). It goes wherever the own domain goes,
 * but never decides whether the own domain is configured.
 */

export const CHANGE_SUBDOMAIN = "association.change_subdomain";
export const CONNECT_DOMAIN = "domain.connect";
export const CHECK_DOMAIN = "domain.check";
export const RELEASE_DOMAIN = "domain.release";
export const LEAVE = "association.leave";

/** What is wrong with a new subdomain, or null when nothing is. */
export function newSubdomainProblem(input: string): string | null {
  const subdomain = input.trim().toLowerCase();
  if (!subdomain) return "Enter the new subdomain.";
  const problem = subdomainProblem(subdomain);
  if (problem === "malformed") return "Use only lower-case letters, digits and inner hyphens, up to 63 characters.";
  if (problem === "reserved") return `"${subdomain}" is reserved.`;
  return null;
}

/** What is wrong with an own domain as staff typed it, or null when nothing is. */
export function newOwnDomainProblem(input: string): string | null {
  const domain = normaliseOwnDomain(input);
  if (!domain) return "Enter the domain, such as heronreach.org or www.heronreach.org.";
  switch (ownDomainProblem(domain, hoaDomain())) {
    case "malformed":
      return "Enter a domain name only, such as heronreach.org: no https:// and no path.";
    case "mercurius":
      return "That is a Mercurius HOA address. Change the subdomain instead.";
    case null:
      return null;
  }
}

/** The facts the checks below need, read through the Staff Console's view. */
async function addressFacts(tx: Tx, command: string, associationId: string) {
  const row = await tx
    .selectFrom("staffConsole.associationSetup")
    .select(["subdomain", "ownDomain", "ownDomainConfigured", "ownDomainOtherForm", "ownDomainOtherFormRefusal", "leftAt"])
    .where("id", "=", associationId)
    .executeTakeFirst();
  if (!row) throw new CommandRefused(command, "There is no such Association.");
  if (row.leftAt) throw new CommandRefused(command, READ_ONLY);
  return {
    subdomain: row.subdomain!,
    ownDomain: row.ownDomain,
    configured: row.ownDomainConfigured === true,
    // The other form hosting holds for the own domain, if it added one.
    otherForm: row.ownDomainOtherFormRefusal ? null : row.ownDomainOtherForm,
  };
}

/**
 * Why a name can't be this Association's, or null when it can: it is another
 * Association's own domain, or the other form hosting added for one (D-240).
 * Hosting treats a name the project already holds as already ours, so this is
 * asked before hosting is.
 */
async function heldElsewhere(tx: Tx, associationId: string, name: string): Promise<string | null> {
  const held = await tx
    .selectFrom("staffConsole.associationSetup")
    .select("ownDomain")
    .where("id", "<>", associationId)
    .where((eb) =>
      eb.or([
        eb("ownDomain", "=", name),
        eb.and([eb("ownDomainOtherForm", "=", name), eb("ownDomainOtherFormRefusal", "is", null)]),
      ]),
    )
    .executeTakeFirst();
  if (!held) return null;
  return held.ownDomain === name
    ? `${name} is another Association's own domain.`
    : `${name} redirects to another Association's own domain, ${held.ownDomain}.`;
}

/**
 * Runs a staff_console function. The checks above refuse every ordinary case
 * with their own message; the function refuses again only when someone else
 * changed the same Association or address in between.
 */
async function recordWithStaffFunction(services: StaffServices, command: string, work: (tx: Tx) => Promise<unknown>) {
  try {
    await services.database.transaction(work);
  } catch (error) {
    if (isPostgresError(error, "23505")) {
      throw new CommandRefused(command, "Another Association has just taken that address. Reload the page and try again.");
    }
    if (isPostgresError(error, "23514") || isPostgresError(error, "P0002")) {
      throw new CommandRefused(command, "Someone else has just changed this Association. Reload the page and try again.");
    }
    throw error;
  }
}

/** Calls hosting, turning its failure into the command's refusal: nothing is recorded. */
async function callHosting<T>(command: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof HostingUnavailable) throw new CommandRefused(command, error.message);
    if (error instanceof HostingFailed) {
      throw new CommandRefused(command, `${error.message} Nothing has changed; try again in a few minutes.`);
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Subdomain
// ---------------------------------------------------------------------------

/**
 * Changes an Association's Mercurius subdomain (D-065). The old one redirects to
 * the new one from then on, and no other Association can take it.
 */
export async function changeSubdomain(
  services: StaffServices,
  staff: SignedInStaff,
  associationId: string,
  input: string,
): Promise<{ from: string; to: string }> {
  const problem = newSubdomainProblem(input);
  if (problem) throw new CommandRefused(CHANGE_SUBDOMAIN, problem);
  const subdomain = input.trim().toLowerCase();

  let from = "";
  await recordWithStaffFunction(services, CHANGE_SUBDOMAIN, async (tx) => {
    const facts = await addressFacts(tx, CHANGE_SUBDOMAIN, associationId);
    from = facts.subdomain;
    if (subdomain === from) throw new CommandRefused(CHANGE_SUBDOMAIN, `The subdomain is already "${subdomain}".`);
    const ownFormer = await tx
      .selectFrom("staffConsole.formerSubdomain")
      .select("associationId")
      .where("subdomain", "=", subdomain)
      .where("associationId", "=", associationId)
      .executeTakeFirst();
    if (!ownFormer && (await subdomainHeld(tx, subdomain))) {
      throw new CommandRefused(CHANGE_SUBDOMAIN, `The subdomain "${subdomain}" is already in use.`);
    }
    await sql`
      select staff_console.change_subdomain(${staff.id}::uuid, ${services.clock.now()}, ${associationId}::uuid, ${subdomain})
    `.execute(tx);
  });
  return { from, to: subdomain };
}

// ---------------------------------------------------------------------------
// Own domain
// ---------------------------------------------------------------------------

/**
 * An own domain's other form (D-240): the www. form of a bare domain, or the
 * bare domain of a www. name.
 */
export interface OtherForm {
  domain: string;
  /** Why it wasn't added to hosting, or null when it was and redirects to the own domain. */
  refusal: string | null;
}

/**
 * Connects an Association's own domain (D-065, D-119): hosting adds it and says
 * which DNS records to set, which are kept to show. The domain serves the site
 * as soon as its DNS points at hosting; the subdomain redirects to it once a
 * check finds it configured. Its other form, if it has one, is added as a
 * permanent redirect to it (D-240); if that can't be done, the domain is still
 * connected, and the reason is kept.
 */
export async function connectOwnDomain(
  services: StaffServices,
  staff: SignedInStaff,
  associationId: string,
  input: string,
): Promise<{ domain: string; configured: boolean; otherForm: OtherForm | null }> {
  const problem = newOwnDomainProblem(input);
  if (problem) throw new CommandRefused(CONNECT_DOMAIN, problem);
  const domain = normaliseOwnDomain(input);

  // Refuse first what recording would refuse, so hosting isn't asked for nothing.
  await services.database.transaction(async (tx) => {
    const facts = await addressFacts(tx, CONNECT_DOMAIN, associationId);
    if (facts.ownDomain) {
      throw new CommandRefused(
        CONNECT_DOMAIN,
        `This Association already has its own domain, ${facts.ownDomain}. Release it first.`,
      );
    }
    const held = await heldElsewhere(tx, associationId, domain);
    if (held) throw new CommandRefused(CONNECT_DOMAIN, held);
  });

  const setup = await callHosting(CONNECT_DOMAIN, () => services.hosting.connect(domain));

  // Only hosting knows which names are bare, so the other form is known now.
  const otherDomain = otherFormOf(domain, setup.apex);
  let otherForm: OtherForm | null = null;
  let otherRecords: DnsRecord[] | null = null;
  if (otherDomain) {
    const held = await services.database.transaction((tx) => heldElsewhere(tx, associationId, otherDomain));
    if (held) {
      otherForm = { domain: otherDomain, refusal: held };
    } else {
      try {
        otherRecords = (await services.hosting.connect(otherDomain, { redirectTo: domain })).records;
        otherForm = { domain: otherDomain, refusal: null };
      } catch (error) {
        if (!(error instanceof HostingFailed)) throw error;
        otherForm = { domain: otherDomain, refusal: error.message };
      }
    }
  }

  await recordWithStaffFunction(services, CONNECT_DOMAIN, (tx) =>
    sql`
      select staff_console.connect_own_domain(
        ${staff.id}::uuid, ${services.clock.now()}, ${associationId}::uuid, ${domain},
        ${JSON.stringify(setup.records)}::jsonb, ${setup.configured},
        ${otherForm?.domain ?? null}, ${otherRecords ? JSON.stringify(otherRecords) : null}::jsonb,
        ${otherForm?.refusal ?? null}
      )
    `.execute(tx),
  );
  return { domain, configured: setup.configured, otherForm };
}

/**
 * What a check changed: the domain became configured, so the subdomain now
 * redirects to it; it stopped working, so the subdomain serves the site again
 * (D-239); or null, nothing.
 */
export type OwnDomainCheckChange = "configured" | "unconfigured" | null;

/**
 * Asks hosting whether the own domain is configured, at any time while one is
 * connected. Found configured, the subdomain redirects to it; found broken
 * after it was configured, the subdomain serves the site again (D-239). Each
 * check is logged.
 */
export async function checkOwnDomain(
  services: StaffServices,
  staff: SignedInStaff,
  associationId: string,
): Promise<{
  domain: string;
  configured: boolean;
  change: OwnDomainCheckChange;
  /** What the check found of the other form, which changes nothing else (D-240). */
  otherForm: { domain: string; configured: boolean } | null;
}> {
  const { domain, otherDomain } = await services.database.transaction(async (tx) => {
    const facts = await addressFacts(tx, CHECK_DOMAIN, associationId);
    if (!facts.ownDomain) throw new CommandRefused(CHECK_DOMAIN, "This Association has no own domain to check.");
    return { domain: facts.ownDomain, otherDomain: facts.otherForm };
  });

  const setup = await callHosting(CHECK_DOMAIN, () => services.hosting.check(domain));
  let otherForm: { domain: string; configured: boolean } | null = null;
  if (otherDomain) {
    // A broken other form is an answer, not a reason to refuse the check.
    try {
      otherForm = { domain: otherDomain, configured: (await services.hosting.check(otherDomain)).configured };
    } catch (error) {
      if (!(error instanceof HostingFailed)) throw error;
      otherForm = { domain: otherDomain, configured: false };
    }
  }
  let change: OwnDomainCheckChange = null;
  await recordWithStaffFunction(services, CHECK_DOMAIN, async (tx) => {
    const { rows } = await sql<{ change: OwnDomainCheckChange }>`
      select staff_console.record_own_domain_check(
        ${staff.id}::uuid, ${services.clock.now()}, ${associationId}::uuid, ${domain}, ${setup.configured},
        ${otherForm?.configured ?? null}
      ) as change
    `.execute(tx);
    change = rows[0]?.change ?? null;
  });
  return { domain, configured: setup.configured, change, otherForm };
}

/**
 * Removes an own domain and its other form from hosting. The other form goes
 * first: it redirects to the own domain.
 */
async function releaseFromHosting(services: StaffServices, domain: string, otherForm: string | null) {
  if (otherForm) await services.hosting.release(otherForm);
  await services.hosting.release(domain);
}

/**
 * Releases the own domain, and its other form, from hosting. They serve nothing
 * from then on, and the subdomain serves the site again.
 */
export async function releaseOwnDomain(
  services: StaffServices,
  staff: SignedInStaff,
  associationId: string,
): Promise<{ domain: string; otherForm: string | null }> {
  const { domain, otherForm } = await services.database.transaction(async (tx) => {
    const facts = await addressFacts(tx, RELEASE_DOMAIN, associationId);
    if (!facts.ownDomain) throw new CommandRefused(RELEASE_DOMAIN, "This Association has no own domain to release.");
    return { domain: facts.ownDomain, otherForm: facts.otherForm };
  });

  await callHosting(RELEASE_DOMAIN, () => releaseFromHosting(services, domain, otherForm));
  await recordWithStaffFunction(services, RELEASE_DOMAIN, (tx) =>
    sql`
      select staff_console.release_own_domain(${staff.id}::uuid, ${services.clock.now()}, ${associationId}::uuid, ${domain})
    `.execute(tx),
  );
  return { domain, otherForm };
}

// ---------------------------------------------------------------------------
// Leaving Mercurius HOA
// ---------------------------------------------------------------------------

export interface Departure {
  /** The director whose written instruction it is (D-073). */
  authorisingDirector: string;
  /** How the instruction was given, such as "Letter of 1 December 2026, e-mailed to support". */
  writtenInstruction: string;
}

export type DepartureProblems = Partial<Record<keyof Departure, string>>;

export function checkDeparture(input: Departure): DepartureProblems {
  const problems: DepartureProblems = {};
  if (!input.authorisingDirector.trim()) problems.authorisingDirector = "Enter the director's name.";
  if (!input.writtenInstruction.trim()) {
    problems.writtenInstruction = "Say what the written instruction was and how it reached Mercurius.";
  }
  return problems;
}

/**
 * Records that an Association has left Mercurius HOA, on a director's written
 * instruction (D-071, D-073). Its Public Site and Owner Area go offline, its
 * records become read-only and its own domain and its other form are released,
 * recorded first and then removed from hosting. Nothing is deleted, and it
 * can't be undone in the first release.
 */
export async function recordDeparture(
  services: StaffServices,
  staff: SignedInStaff,
  associationId: string,
  input: Departure,
): Promise<{ releasedDomain: string | null; releasedOtherForm: string | null; hostingFailure: string | null }> {
  const problems = Object.values(checkDeparture(input));
  if (problems.length > 0) throw new CommandRefused(LEAVE, problems.join(" "));

  const { ownDomain: domain, otherForm } = await services.database.transaction((tx) =>
    addressFacts(tx, LEAVE, associationId),
  );
  await recordWithStaffFunction(services, LEAVE, (tx) =>
    sql`
      select staff_console.record_departure(
        ${staff.id}::uuid, ${services.clock.now()}, ${associationId}::uuid,
        ${input.authorisingDirector.trim()}, ${input.writtenInstruction.trim()}
      )
    `.execute(tx),
  );
  // Leaving never waits on hosting: the app already serves nothing at the
  // domain. If hosting can't release it now, staff remove it there by hand.
  if (!domain) return { releasedDomain: null, releasedOtherForm: null, hostingFailure: null };
  // Each name is tried even when the other fails, so as little as possible is
  // left to remove by hand.
  const failures: string[] = [];
  for (const name of otherForm ? [otherForm, domain] : [domain]) {
    try {
      await services.hosting.release(name);
    } catch (error) {
      if (!(error instanceof HostingFailed)) throw error;
      failures.push(error.message);
    }
  }
  return { releasedDomain: domain, releasedOtherForm: otherForm, hostingFailure: failures.join(" ") || null };
}
