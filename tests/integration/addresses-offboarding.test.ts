import { afterAll, describe, expect, it, vi } from "vitest";

import { siteRoute } from "@/lib/routing/address";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { getDeparture, listMercuriusActivity } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner, READ_ONLY } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { FAKE_APEX_IP, FakeDomainHosting } from "@/server/domains/hosting";
import { MemoryTransport } from "@/server/mail/transport";
import { exportRecords } from "@/server/records-export/export";
import { exportRoster } from "@/server/roster/commands";
import { loadPublicSite } from "@/server/site/public-site";
import {
  changeSubdomain,
  checkOwnDomain,
  connectOwnDomain,
  recordDeparture,
  releaseOwnDomain,
} from "@/server/staff-console/addresses";
import { createAssociationWithManager, getAssociationSetup } from "@/server/staff-console/associations";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { addStaffLogin } from "@/server/staff-console/logins";
import { createStaffServices, type SignedInStaff } from "@/server/staff-console/services";
import { createTestAssociation, invitedManager, PASSWORD, uniqueEmail, uniqueSubdomain } from "./support";

/**
 * Ticket 31: Mercurius Staff change an Association's subdomain, connect, check
 * and release its own domain, and record that it has left (D-065, D-071, D-073,
 * D-119). Hosting is the fake; everything else is the real database.
 */

vi.setConfig({ testTimeout: 60_000 });

const database = createDatabase();
const staffDatabase = createStaffConsoleDatabase();
afterAll(async () => {
  await database.close();
  await staffDatabase.close();
});

const HOA_DOMAIN = "localhost";

async function setUp() {
  const clock = new FakeClock(new Date("2026-12-07T15:00:00Z"));
  const mailer = new MemoryTransport();
  const hosting = new FakeDomainHosting();
  const services = createStaffServices({ database: staffDatabase, clock, mailer, hosting });
  const name = "Sam Staff";
  const email = uniqueEmail("staff", "mercuriusmarketplace.com");
  const staffId = await addStaffLogin({ name, email, password: PASSWORD });
  const staff: SignedInStaff = { id: staffId, name, email, twoFactorEnabled: true };

  const run = createCommandRunner({ database, clock, mailer });
  const { associationId, subdomain } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId);
  return { clock, hosting, services, staff, run, associationId, subdomain, manager };
}

/** Launches the site, as its Manager would. */
async function launch({ run, manager, associationId }: Awaited<ReturnType<typeof setUp>>) {
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Test Firm", firmPhone: "(239) 555-0100" },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: "A Director" });
}

async function route(address: { subdomain: string } | { domain: string }) {
  return siteRoute(await database.siteAddress(address), HOA_DOMAIN);
}

describe("changing the subdomain", () => {
  it("keeps the old one as a redirect that no other Association can take", async () => {
    const world = await setUp();
    const { services, staff, associationId, subdomain } = world;
    const renamed = uniqueSubdomain("renamed");

    expect(await changeSubdomain(services, staff, associationId, renamed)).toEqual({ from: subdomain, to: renamed });

    const setup = await getAssociationSetup(staffDatabase, associationId, new Date());
    expect(setup?.subdomain).toBe(renamed);
    expect(setup?.formerSubdomains.map((f) => f.subdomain)).toEqual([subdomain]);
    expect(await route({ subdomain })).toEqual({ kind: "redirect", host: `${renamed}.${HOA_DOMAIN}` });
    expect(await route({ subdomain: renamed })).toEqual({ kind: "serve", subdomain: renamed });

    // Neither a new Association nor another one may take the old subdomain.
    await expect(
      createAssociationWithManager(services, staff, {
        legalName: "Other Homeowners' Association, Inc.",
        county: "Lee",
        subdomain,
        managerEmail: uniqueEmail(),
      }),
    ).rejects.toThrow(`The subdomain "${subdomain}" is already in use.`);
    const other = await setUp();
    await expect(changeSubdomain(other.services, other.staff, other.associationId, subdomain)).rejects.toThrow(
      `The subdomain "${subdomain}" is already in use.`,
    );

    // The Manager reads it as Mercurius activity.
    const activity = await listMercuriusActivity(database, associationId);
    expect(activity[0]).toMatchObject({
      command: "association.change_subdomain",
      actor: { kind: "staff", name: "Sam Staff" },
      detail: { from: subdomain, to: renamed },
    });
  });

  it("refuses a malformed, reserved or unchanged subdomain", async () => {
    const { services, staff, associationId, subdomain } = await setUp();
    await expect(changeSubdomain(services, staff, associationId, "Not Valid")).rejects.toThrow(
      "Use only lower-case letters",
    );
    await expect(changeSubdomain(services, staff, associationId, "staff")).rejects.toThrow('"staff" is reserved.');
    await expect(changeSubdomain(services, staff, associationId, subdomain)).rejects.toThrow(
      `The subdomain is already "${subdomain}".`,
    );
  });
});

describe("an own domain", () => {
  it("is connected on hosting, shows its DNS records, and is redirected to once a check finds it configured", async () => {
    const world = await setUp();
    const { services, staff, hosting, associationId, subdomain } = world;
    await launch(world);
    const domain = `${uniqueSubdomain("own")}.example`;

    expect(await connectOwnDomain(services, staff, associationId, ` ${domain.toUpperCase()}. `)).toEqual({
      domain,
      configured: false,
    });
    expect(hosting.connected.has(domain)).toBe(true);
    const connected = await getAssociationSetup(staffDatabase, associationId, new Date());
    expect(connected?.ownDomain).toMatchObject({ domain, configured: false });
    expect(connected?.ownDomain?.dnsRecords).toContainEqual({ type: "A", name: domain, value: FAKE_APEX_IP });

    // It serves the site at once; the subdomain keeps serving until it is configured.
    expect(await route({ domain })).toEqual({ kind: "serve", subdomain });
    expect(await route({ subdomain })).toEqual({ kind: "serve", subdomain });

    expect(await checkOwnDomain(services, staff, associationId)).toEqual({ domain, configured: false, change: null });
    expect(await route({ subdomain })).toEqual({ kind: "serve", subdomain });

    hosting.configure(domain);
    expect(await checkOwnDomain(services, staff, associationId)).toEqual({ domain, configured: true, change: "configured" });
    expect(await route({ subdomain })).toEqual({ kind: "redirect", host: domain });
    expect(await route({ domain })).toEqual({ kind: "serve", subdomain });

    // Released, it serves nothing and the subdomain serves the site again.
    expect(await releaseOwnDomain(services, staff, associationId)).toEqual({ domain });
    expect(hosting.released).toEqual([domain]);
    expect(await route({ domain })).toEqual({ kind: "none" });
    expect(await route({ subdomain })).toEqual({ kind: "serve", subdomain });

    const commands = (await listMercuriusActivity(database, associationId)).map((entry) => entry.command);
    expect(commands.slice(0, 4)).toEqual(["domain.release", "domain.check", "domain.check", "domain.connect"]);
  });

  it("stops being redirected to when a check finds it broken, until a check finds it working again (D-239)", async () => {
    const world = await setUp();
    const { clock, services, staff, hosting, associationId, subdomain } = world;
    await launch(world);
    const renamed = uniqueSubdomain("renamed");
    await changeSubdomain(services, staff, associationId, renamed);
    const domain = `${uniqueSubdomain("own")}.example`;
    await connectOwnDomain(services, staff, associationId, domain);
    hosting.configure(domain);
    await checkOwnDomain(services, staff, associationId);

    // A check of a domain that still works changes nothing.
    expect(await checkOwnDomain(services, staff, associationId)).toEqual({ domain, configured: true, change: null });
    expect(await route({ subdomain: renamed })).toEqual({ kind: "redirect", host: domain });
    expect(await route({ subdomain })).toEqual({ kind: "redirect", host: domain });

    // Its DNS breaks: the subdomain and the former one serve the site again.
    hosting.unconfigure(domain);
    clock.advance(60 * 60 * 1000);
    expect(await checkOwnDomain(services, staff, associationId)).toEqual({
      domain,
      configured: false,
      change: "unconfigured",
    });
    expect(await route({ subdomain: renamed })).toEqual({ kind: "serve", subdomain: renamed });
    expect(await route({ subdomain })).toEqual({ kind: "redirect", host: `${renamed}.${HOA_DOMAIN}` });
    expect(await route({ domain })).toEqual({ kind: "serve", subdomain: renamed });
    const broken = await getAssociationSetup(staffDatabase, associationId, clock.now());
    expect(broken?.ownDomain).toMatchObject({ domain, configured: false, stoppedWorkingAt: clock.now() });

    // A further failed check changes nothing more.
    expect(await checkOwnDomain(services, staff, associationId)).toEqual({ domain, configured: false, change: null });

    // Fixed, the redirect comes back.
    hosting.configure(domain);
    expect(await checkOwnDomain(services, staff, associationId)).toEqual({ domain, configured: true, change: "configured" });
    expect(await route({ subdomain: renamed })).toEqual({ kind: "redirect", host: domain });
    expect(await route({ subdomain })).toEqual({ kind: "redirect", host: domain });
    const fixed = await getAssociationSetup(staffDatabase, associationId, clock.now());
    expect(fixed?.ownDomain).toMatchObject({ configured: true, stoppedWorkingAt: null });

    // Each check is Mercurius activity, newest first, saying what it changed.
    const checks = (await listMercuriusActivity(database, associationId))
      .filter((entry) => entry.command === "domain.check")
      .map((entry) => entry.detail);
    expect(checks).toEqual([
      { domain, configured: true, change: "configured" },
      { domain, configured: false, change: null },
      { domain, configured: false, change: "unconfigured" },
      { domain, configured: true, change: null },
      { domain, configured: true, change: "configured" },
    ]);
  });

  it("refuses a Mercurius address, a second domain, or another Association's", async () => {
    const { services, staff, associationId } = await setUp();
    await expect(connectOwnDomain(services, staff, associationId, "heronreach.localhost")).rejects.toThrow(
      "That is a Mercurius HOA address.",
    );
    await expect(connectOwnDomain(services, staff, associationId, "https://heronreach.org/")).rejects.toThrow(
      "Enter a domain name only",
    );

    const domain = `${uniqueSubdomain("own")}.example`;
    await connectOwnDomain(services, staff, associationId, domain);
    await expect(connectOwnDomain(services, staff, associationId, `www.${domain}`)).rejects.toThrow(
      `This Association already has its own domain, ${domain}. Release it first.`,
    );

    const other = await setUp();
    await expect(connectOwnDomain(other.services, other.staff, other.associationId, domain)).rejects.toThrow(
      `${domain} is another Association's own domain.`,
    );
    expect(other.hosting.connected.size).toBe(0);
  });

  it("records nothing when hosting fails", async () => {
    const { services, staff, hosting, associationId } = await setUp();
    hosting.failNext = "Vercel couldn't add it (500).";
    await expect(connectOwnDomain(services, staff, associationId, `${uniqueSubdomain("own")}.example`)).rejects.toThrow(
      "Vercel couldn't add it (500). Nothing has changed; try again in a few minutes.",
    );
    expect((await getAssociationSetup(staffDatabase, associationId, new Date()))?.ownDomain).toBeNull();
    expect((await listMercuriusActivity(database, associationId)).map((e) => e.command)).not.toContain(
      "domain.connect",
    );
  });
});

describe("leaving Mercurius HOA", () => {
  it("takes the site offline, releases the own domain and makes the records read-only", async () => {
    const world = await setUp();
    const { services, staff, hosting, run, manager, associationId, subdomain } = world;
    await launch(world);
    const renamed = uniqueSubdomain("renamed");
    await changeSubdomain(services, staff, associationId, renamed);
    const domain = `${uniqueSubdomain("own")}.example`;
    await connectOwnDomain(services, staff, associationId, domain);
    hosting.configure(domain);
    await checkOwnDomain(services, staff, associationId);
    expect(await loadPublicSite(database, renamed)).not.toBeNull();

    expect(
      await recordDeparture(services, staff, associationId, {
        authorisingDirector: "Dana Director",
        writtenInstruction: "Letter of 1 December 2026, e-mailed to support",
      }),
    ).toEqual({ releasedDomain: domain, hostingFailure: null });

    // Its addresses serve nothing: not the site, and not a redirect.
    expect(hosting.released).toEqual([domain]);
    expect(await route({ subdomain: renamed })).toEqual({ kind: "none" });
    expect(await route({ subdomain })).toEqual({ kind: "none" });
    expect(await route({ domain })).toEqual({ kind: "none" });
    expect(await loadPublicSite(database, renamed)).toBeNull();

    const setup = await getAssociationSetup(staffDatabase, associationId, new Date());
    expect(setup).toMatchObject({
      siteStatus: "offline",
      ownDomain: null,
      departure: { authorisingDirector: "Dana Director", writtenInstruction: "Letter of 1 December 2026, e-mailed to support" },
    });
    expect(await getDeparture(database, associationId)).toMatchObject({ leftAt: world.clock.now() });

    // The Manager can still read and export, but can change nothing.
    await expect(
      run(editAssociationRecord, manager, { associationId, changes: { displayName: "Changed" } }),
    ).rejects.toThrow(new CommandRefused("association.edit_record", READ_ONLY));
    await expect(run(launchSite, manager, { associationId, authorisingDirector: "A Director" })).rejects.toThrow(
      READ_ONLY,
    );
    const exported = await run(exportRoster, manager, { associationId, includeContacts: false });
    expect(exported.csv).toBeTruthy();
    // So it keeps its Official Records (D-073).
    const records = await run(exportRecords, manager, { associationId, includeContacts: false });
    expect(records.documents.find((d) => d.path === "association/departure.csv")?.text).toContain("Dana Director");

    // Nor can staff, and it leaves only once.
    await expect(changeSubdomain(services, staff, associationId, uniqueSubdomain())).rejects.toThrow(
      "This Association has left Mercurius HOA, so its records are read-only.",
    );
    await expect(connectOwnDomain(services, staff, associationId, `${uniqueSubdomain()}.example`)).rejects.toThrow(
      "This Association has left Mercurius HOA",
    );
    await expect(
      recordDeparture(services, staff, associationId, { authorisingDirector: "Dana Director", writtenInstruction: "Again" }),
    ).rejects.toThrow("This Association has left Mercurius HOA");

    const entry = (await listMercuriusActivity(database, associationId)).find((e) => e.command === "association.leave");
    expect(entry?.detail).toMatchObject({ authorisingDirector: "Dana Director", tookSiteOffline: true, releasedDomain: domain });
  });

  it("doesn't wait on hosting: the Association leaves even when Vercel can't release the domain", async () => {
    const world = await setUp();
    const { services, staff, hosting, associationId } = world;
    await launch(world);
    const domain = `${uniqueSubdomain("own")}.example`;
    await connectOwnDomain(services, staff, associationId, domain);

    hosting.failNext = "Vercel couldn't remove it (503).";
    expect(
      await recordDeparture(services, staff, associationId, {
        authorisingDirector: "Dana Director",
        writtenInstruction: "Letter of 1 December 2026",
      }),
    ).toEqual({ releasedDomain: domain, hostingFailure: "Vercel couldn't remove it (503)." });
    expect(await getDeparture(database, associationId)).not.toBeNull();
    expect(await route({ domain })).toEqual({ kind: "none" });
  });

  it("needs the director and the written instruction", async () => {
    const { services, staff, associationId } = await setUp();
    await expect(
      recordDeparture(services, staff, associationId, { authorisingDirector: " ", writtenInstruction: "" }),
    ).rejects.toThrow("Enter the director's name.");
    expect(await getDeparture(database, associationId)).toBeNull();
  });
});