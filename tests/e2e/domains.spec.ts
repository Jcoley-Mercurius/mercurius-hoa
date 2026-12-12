import { test } from "@playwright/test";

import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { FakeDomainHosting } from "@/server/domains/hosting";
import { MemoryTransport } from "@/server/mail/transport";
import { inviteManager } from "@/server/people/invitations";
import { checkOwnDomain } from "@/server/staff-console/addresses";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { addStaffLogin } from "@/server/staff-console/logins";
import { createStaffServices } from "@/server/staff-console/services";
import { createTestAssociation, invitedManager, PASSWORD, STAFF, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { address, E2E_PORT } from "./addresses";
import { firstStaffSignIn } from "./staff";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 31: Mercurius Staff rename an Association's subdomain, connect its own
 * domain, and record that it has left (D-065, D-071, D-073, D-119). The test
 * server's hosting is the fake, whose checks find a domain configured; Chromium
 * sends the .example own domain to the test server. Ticket 112: a check that
 * finds the domain broken ends the redirect until one finds it working (D-239).
 * Ticket 113: its www. form is connected with it, as a redirect, and released
 * with it (D-240).
 */

test.describe.configure({ timeout: 240_000 });

const database = createDatabase();
const staffDatabase = createStaffConsoleDatabase();
test.afterAll(async () => {
  await database.close();
  await staffDatabase.close();
});

/** An own domain's address on the test server. */
const ownDomain = (domain: string, path = "/") => `http://${domain}:${E2E_PORT}${path}`;

test("staff rename the subdomain, connect an own domain, and record that the Association has left", async ({
  page,
  browser,
}) => {
  // A live Association with a Manager signed in to the Workspace.
  const mailer = new MemoryTransport();
  const run = createCommandRunner({ database, clock: systemClock, mailer });
  const { associationId, subdomain } = await createTestAssociation(run);
  const launcher = await invitedManager({ run, mailer }, associationId);
  await run(editAssociationRecord, launcher, {
    associationId,
    changes: { displayName: "Limpkin Point", firmName: "Limpkin Management", firmPhone: "(239) 555-0142" },
  });
  await run(launchSite, launcher, { associationId, authorisingDirector: "A Director" });
  const managerEmail = uniqueEmail("e2e-domains");
  await run(inviteManager, STAFF, { associationId, email: managerEmail });
  const managerPage = await (await browser.newContext()).newPage();
  await acceptAndEnrol(managerPage, mailer.linksTo(managerEmail).find((url) => url.includes("/invitation/"))!, "Lee Limpkin");

  const staffEmail = uniqueEmail("e2e-domains-staff", "mercuriusmarketplace.com");
  const staffId = await addStaffLogin({ name: "Quinn Staff", email: staffEmail, password: PASSWORD });
  await firstStaffSignIn(page, staffEmail);
  await page.goto(address("staff", `/associations/${associationId}`));
  await expect(page.getByRole("heading", { level: 2, name: "Addresses" })).toBeVisible();
  await expectAxeClean(page);
  const status = page.getByRole("main").getByRole("status");

  // Renamed, the old subdomain redirects to the new one (D-065).
  const renamed = uniqueSubdomain("e2e-renamed");
  await page.getByLabel("New subdomain").fill(renamed);
  await page.getByRole("button", { name: "Change the subdomain" }).click();
  await expect(status).toHaveText("The subdomain is changed. The old address redirects to the new one.");
  await expect(page.getByText(`${subdomain}.localhost:${E2E_PORT}, until`)).toBeVisible();
  await expectAxeClean(page);

  const site = await browser.newPage();
  await site.goto(address(subdomain, "/notices"));
  await expect(site).toHaveURL(address(renamed, "/notices"));
  await expect(site.getByRole("heading", { level: 1, name: "Notices" })).toBeVisible();

  // Connected, the own domain's DNS records are shown and it serves the site at once.
  const domain = `${uniqueSubdomain("limpkin")}.example`;
  await page.getByLabel("The Association's own domain").fill(domain);
  await page.getByRole("button", { name: "Connect the domain" }).click();
  await expect(status).toHaveText("The domain is connected. Give the Association the DNS records below, then check them.");
  const records = page.getByRole("table", { name: new RegExp(`DNS records for ${domain}`) });
  const pointing = records.getByRole("row").filter({ hasText: "76.76.21.21" });
  await expect(pointing.getByRole("cell")).toHaveText(["A", domain, "76.76.21.21"]);
  await expect(records.getByRole("row").filter({ hasText: `_vercel.${domain}` }).getByRole("cell").first()).toHaveText(
    "TXT",
  );
  // Its www. form redirects to it, with a DNS record of its own (D-240).
  const www = `www.${domain}`;
  const wwwRecords = page.getByRole("table", { name: `DNS records for ${www}, which redirects to ${domain}` });
  await expect(wwwRecords.getByRole("row").filter({ hasText: "cname.vercel-dns.com" }).getByRole("cell")).toHaveText([
    "CNAME",
    www,
    "cname.vercel-dns.com",
  ]);
  await expectAxeClean(page);

  await site.goto(ownDomain(domain));
  await expect(site).toHaveURL(ownDomain(domain));
  await expect(site.getByRole("heading", { level: 1, name: "Limpkin Point" })).toBeVisible();
  // Until a check finds it configured, the subdomain still serves the site.
  await site.goto(address(renamed));
  await expect(site).toHaveURL(address(renamed));

  // Configured, the subdomain and the former one redirect to it. The check
  // reports the www. form too.
  const wwwWorks = `${www} redirects to ${domain}.`;
  await page.getByRole("button", { name: "Check the DNS records" }).click();
  await expect(status).toHaveText(`The domain works. The Mercurius address now redirects to it. ${wwwWorks}`);
  await expectAxeClean(page);

  await site.goto(address(renamed, "/notices"));
  await expect(site).toHaveURL(ownDomain(domain, "/notices"));
  await expect(site.getByRole("heading", { level: 1, name: "Notices" })).toBeVisible();
  await site.goto(address(subdomain));
  await expect(site).toHaveURL(ownDomain(domain));
  await expect(site.getByRole("heading", { level: 1, name: "Limpkin Point" })).toBeVisible();

  // Working, the check stays on offer and finds nothing changed (D-239).
  await page.getByRole("button", { name: "Check the DNS records" }).click();
  await expect(status).toHaveText(`The domain still works. The Mercurius address keeps redirecting to it. ${wwwWorks}`);

  // Its DNS breaks. The test server's hosting finds every domain configured, so
  // a check against hosting of this test's own finds it broken.
  const broken = new FakeDomainHosting();
  await broken.connect(domain);
  await checkOwnDomain(
    createStaffServices({ database: staffDatabase, clock: systemClock, mailer, hosting: broken }),
    { id: staffId, name: "Quinn Staff", email: staffEmail, twoFactorEnabled: true },
    associationId,
  );
  await page.goto(address("staff", `/associations/${associationId}`));
  await expect(page.getByText(`${domain} stopped working: a check on`)).toContainText(
    "the Mercurius address serves the Public Site and Owner Area instead of redirecting to it",
  );
  await expect(records.getByRole("row").filter({ hasText: `_vercel.${domain}` })).toHaveCount(1);
  await expectAxeClean(page);

  // The subdomain serves the site again, and the former one redirects to it.
  await site.goto(address(renamed, "/notices"));
  await expect(site).toHaveURL(address(renamed, "/notices"));
  await expect(site.getByRole("heading", { level: 1, name: "Notices" })).toBeVisible();
  await site.goto(address(subdomain));
  await expect(site).toHaveURL(address(renamed));

  // Working again, a check brings the redirect back.
  await page.getByRole("button", { name: "Check the DNS records" }).click();
  await expect(status).toHaveText(`The domain works. The Mercurius address now redirects to it. ${wwwWorks}`);
  await site.goto(address(renamed));
  await expect(site).toHaveURL(ownDomain(domain));

  // Leaving takes the site offline at every address and releases the domain (D-071, D-073).
  await page.getByRole("button", { name: "Record that the Association has left" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Check the details below, and tick the box to confirm.",
  );
  // The change-of-firm form has the same labels, so look only in this section.
  const leaving = page.getByRole("region", { name: "Leaving Mercurius HOA" });
  await leaving.getByLabel("Authorising director").fill("Dana Director");
  await leaving.getByLabel("Written instruction").fill("Letter of 1 December 2026, e-mailed to support");
  await page.getByLabel("Take the Public Site and Owner Area offline, release its own domain and make its records read-only").check();
  await page.getByRole("button", { name: "Record that the Association has left" }).click();
  await expect(status).toHaveText(
    "Recorded. The Public Site and Owner Area are offline, its own domain is released and its records are read-only.",
  );
  await expect(page.getByText("on Dana Director's written instruction: Letter of 1 December 2026")).toBeVisible();
  await expect(page.getByRole("button", { name: "Change the subdomain" })).toHaveCount(0);
  await expectAxeClean(page);

  for (const url of [ownDomain(domain), address(renamed), address(subdomain, "/notices")]) {
    const response = await site.goto(url);
    expect(response?.status()).toBe(404);
    await expect(site).toHaveURL(url);
    await expect(site.getByRole("heading", { name: "No website here" })).toBeVisible();
  }

  // The Manager can still read the records, says the Workspace, and sees what staff did.
  await managerPage.goto(address("app", `/associations/${associationId}`));
  await expect(managerPage.getByRole("status").filter({ hasText: "This Association left Mercurius HOA" })).toContainText(
    "its records are kept read-only",
  );
  await managerPage.getByRole("link", { name: "Mercurius activity" }).click();
  const entries = managerPage.getByRole("listitem").filter({ hasText: "Quinn Staff, Mercurius Staff" });
  await expect(entries.nth(0)).toContainText("Recorded that the Association has left Mercurius HOA");
  await expect(entries.nth(0)).toContainText(`${domain} and ${www} are released`);
  await expect(entries.nth(1)).toContainText(`Checked ${domain}: it works, and the Mercurius address now redirects to it`);
  await expect(entries.nth(1)).toContainText(`${www} redirects to it`);
  await expect(entries.nth(2)).toContainText(
    `Checked ${domain}: it has stopped working, so the Mercurius address no longer redirects to it`,
  );
  await expect(entries.nth(2)).toContainText(`${www} doesn't redirect to it`);
  await expect(entries.nth(3)).toContainText(`Checked ${domain}: it still works`);
  await expect(entries.nth(4)).toContainText(`Checked ${domain}: it works, and the Mercurius address now redirects to it`);
  await expect(entries.nth(5)).toContainText(
    `Connected the Association's own domain, ${domain}, waiting for its DNS records, with ${www} redirecting to it`,
  );
  await expect(entries.nth(6)).toContainText(`Changed the Association's Mercurius subdomain from ${subdomain} to ${renamed}`);
  await expectAxeClean(managerPage);
});