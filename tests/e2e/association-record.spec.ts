import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { sql } from "kysely";

import { createAssociation, launchSite } from "@/server/associations/commands";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import { inviteManager } from "@/server/people/invitations";
import { STAFF, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 03: a Manager keeps the Association record and the homepage in the
 * Workspace, and homepage edits show on the Public Site (D-066, D-069, D-070).
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });
const PHOTO = fileURLToPath(new URL("../../src/seed/files/heron-reach-homepage.jpg", import.meta.url));

test("a Manager keeps the record and homepage, and the homepage shows on the Public Site", async ({ page }) => {
  const subdomain = uniqueSubdomain("e2e");
  const { associationId } = await run(createAssociation, STAFF, {
    legalName: "Spoonbill Cove Homeowners' Association, Inc.",
    county: "Lee",
    subdomain,
    demo: false,
  });
  const email = uniqueEmail("e2e");
  await run(inviteManager, STAFF, { associationId, email });
  const link = mailer.linksTo(email).find((url) => url.includes("/invitation/"))!;
  await acceptAndEnrol(page, link, "Sam Spoonbill");
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));

  // ---- The Association record ----
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Association record" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Association record" })).toBeVisible();
  await expectAxeClean(page);

  // Choosing a county sets its time zone, which the Manager can still change.
  const place = page.getByRole("region", { name: "County and time zone" });
  await place.getByLabel("County").selectOption("Escambia");
  await expect(place.getByLabel("Time zone")).toHaveValue("America/Chicago");
  await place.getByRole("button", { name: "Save county and time zone" }).click();
  await expect(place.getByRole("status")).toHaveText("Saved.");

  // Under 100 parcels the website is voluntary; the note never blocks the save.
  const parcels = page.getByRole("region", { name: "Parcels" });
  await expect(parcels).toContainText("No Roster yet");
  await parcels.getByLabel("Declared parcel count").fill("80");
  await parcels.getByRole("button", { name: "Save parcel count" }).click();
  await expect(parcels.getByRole("status")).toHaveText("Saved.");
  await expect(parcels).toContainText(
    "With fewer than 100 parcels, the website is voluntary for this Association (§ 720.303(4)(b)1).",
  );
  // Only a condominium is asked about timeshare units (D-258).
  await expect(parcels.getByRole("group", { name: "Contains timeshare units" })).toHaveCount(0);

  // The budget is kept per fiscal year.
  const fiscal = page.getByRole("region", { name: "Fiscal year and budget" });
  await fiscal.getByLabel("Annual budget, including reserves").fill("$250,000");
  await fiscal.getByRole("button", { name: "Record budget" }).click();
  await expect(fiscal.getByRole("table")).toContainText("$250,000");

  // A refusal is shown on the form, and what was typed stays.
  const notices = page.getByRole("region", { name: "Notice settings" });
  await expect(
    notices.getByRole("group", { name: "Has the Board adopted the § 720.303(2)(c)1 website-notice rule?" }),
  ).toBeVisible();
  await notices.getByLabel("Bylaws set their own Board Meeting notice rule").check();
  await notices.getByRole("button", { name: "Save notice settings" }).click();
  await expect(notices.getByRole("alert")).toHaveText("Summarise the bylaws' Board Meeting notice rule.");
  await notices.getByLabel("Summary of the bylaws' Board Meeting notice rule").fill("Posted at the clubhouse 72 hours before.");
  await notices.getByRole("button", { name: "Save notice settings" }).click();
  await expect(notices.getByRole("status")).toHaveText("Saved.");

  // Every change is logged, with who made it.
  const history = page.getByRole("region", { name: "Recent changes" });
  await expect(history.getByRole("listitem").first()).toContainText(
    "Changed: Bylaws set their own Board Meeting notice rule; Summary of the bylaws' Board Meeting notice rule",
  );
  await expect(history).toContainText("Changed: County; Time zone");
  await expect(history).toContainText("Sam Spoonbill");
  await expectAxeClean(page);

  // The weekday digest is on by default, and switched off for every Manager at once (D-137).
  const digest = page.getByRole("region", { name: "Weekday e-mail" });
  const digestBox = digest.getByLabel("E-mail each Manager on weekday mornings when something needs attention");
  await expect(digestBox).toBeChecked();
  await digestBox.uncheck();
  await digest.getByRole("button", { name: "Save e-mail setting" }).click();
  await expect(digest.getByRole("status")).toHaveText("Saved.");
  await expect(digestBox).not.toBeChecked();
  await expect(history.getByRole("listitem").first()).toContainText("Changed: Weekday e-mail to Managers");

  // ---- The homepage ----
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Homepage" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Homepage" })).toBeVisible();
  await expect(page.getByText("The site hasn't launched yet")).toBeVisible();
  await expectAxeClean(page);

  const fields = page.getByRole("region", { name: "Name, description and Management Firm" });
  await fields.getByLabel("Name on the website").fill("Spoonbill Cove");
  await fields.getByLabel("Description (optional)").fill("Eighty homes beside the bay.");
  await fields.getByLabel("Firm name").fill("Gulfside Management");
  await fields.getByLabel("Telephone").fill("(850) 555-0123");
  await fields.getByRole("button", { name: "Save homepage" }).click();
  await expect(fields.getByRole("status")).toHaveText("Saved.");

  // The photo goes straight to Storage through a one-time address, then is kept.
  const photo = page.getByRole("region", { name: "Photo (optional)" });
  await photo.getByLabel("Photo", { exact: true }).setInputFiles(PHOTO);
  await photo.getByLabel("Describe the photo").fill("A heron in the lake at sunrise.");
  await photo.getByRole("button", { name: "Upload photo" }).click();
  await expect(photo.getByRole("status").first()).toHaveText("Photo saved.");
  const preview = photo.getByRole("img", { name: "A heron in the lake at sunrise." });
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expectAxeClean(page);

  // ---- The Public Site, once launched (the launch screen is ticket 33) ----
  const manager = { kind: "manager" as const, id: (await managerId(email))!, name: "Sam Spoonbill" };
  await run(launchSite, manager, { associationId, authorisingDirector: "Pat Director" });

  await page.goto(address(subdomain));
  await expect(page.getByRole("heading", { level: 1, name: "Spoonbill Cove" })).toBeVisible();
  await expect(page.getByText("Eighty homes beside the bay.")).toBeVisible();
  await expect(page.getByText("Gulfside Management")).toBeVisible();
  const sitePhoto = page.getByRole("img", { name: "A heron in the lake at sunrise." });
  await expect.poll(() => sitePhoto.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  // Fetched from the page itself: Node can't resolve *.localhost names, but the browser can.
  const photoHeaders = await page.evaluate(async (src) => {
    const response = await fetch(src);
    return Object.fromEntries(response.headers.entries());
  }, (await sitePhoto.getAttribute("src"))!);
  expect(photoHeaders).toMatchObject({
    "content-type": "image/jpeg",
    "x-content-type-options": "nosniff",
    "content-disposition": "attachment",
  });
  await expectAxeClean(page);

  // An edit in the Workspace shows on the site straight away.
  await page.goto(address("app", `/associations/${associationId}/homepage`));
  await expect(page.getByText("The site is live")).toBeVisible();
  await fields.getByLabel("Description (optional)").fill("Eighty homes beside Pensacola Bay.");
  await fields.getByRole("button", { name: "Save homepage" }).click();
  await expect(fields.getByRole("status")).toHaveText("Saved.");
  await page.goto(address(subdomain));
  await expect(page.getByText("Eighty homes beside Pensacola Bay.")).toBeVisible();
});

test("a condominium's Manager records timeshare units, and the voluntary note gives its reason", async ({ page }) => {
  const { associationId } = await run(createAssociation, STAFF, {
    legalName: "Mangrove Point Condominium Association, Inc.",
    county: "Collier",
    subdomain: uniqueSubdomain("e2e"),
    demo: false,
    governingChapter: "718",
  });
  const email = uniqueEmail("e2e");
  await run(inviteManager, STAFF, { associationId, email });
  const link = mailer.linksTo(email).find((url) => url.includes("/invitation/"))!;
  await acceptAndEnrol(page, link, "Sam Mangrove");
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));

  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Association record" }).click();
  // A condominium's record speaks of Units (D-257).
  const parcels = page.getByRole("region", { name: "Units" });
  const timeshare = parcels.getByRole("group", { name: "Contains timeshare units" });
  await expect(timeshare.getByLabel("No")).toBeChecked();
  await expectAxeClean(page);

  // Under 25 units the website is voluntary (D-259, D-271).
  await parcels.getByLabel("Declared unit count").fill("24");
  await parcels.getByRole("button", { name: "Save unit count" }).click();
  await expect(parcels.getByRole("status")).toHaveText("Saved.");
  await expect(parcels).toContainText(
    "With fewer than 25 units, the website is voluntary for this Association (§ 718.111(12)(g)1).",
  );

  // At 25 units it is required, unless the condominium contains timeshare units.
  await parcels.getByLabel("Declared unit count").fill("25");
  await parcels.getByRole("button", { name: "Save unit count" }).click();
  await expect(parcels.getByRole("status")).toHaveText("Saved.");
  // The timeshare question's hint also mentions a voluntary website, so look for the note's own words.
  await expect(parcels).not.toContainText("the website is voluntary for this Association");

  await timeshare.getByLabel("Yes").check();
  await parcels.getByRole("button", { name: "Save unit count" }).click();
  await expect(parcels.getByRole("status")).toHaveText("Saved.");
  await expect(parcels).toContainText(
    "With timeshare units in the condominium, the website is voluntary for this Association (§ 718.111(12)(g)1).",
  );
  await expect(timeshare.getByLabel("Yes")).toBeChecked();
  await expectAxeClean(page);

  // The website-notice question cites Chapter 718, never Chapter 720 (D-287).
  const notices = page.getByRole("region", { name: "Notice settings" });
  const websiteRule = notices.getByRole("group", {
    name: "Has the Board adopted the § 718.112(2)(c)2. website-notice rule?",
  });
  await expect(websiteRule).toContainText("each unit owner whose e-mail address is in the official records");
  await expect(notices).not.toContainText("720.303");
  // Nor is it asked about the bylaws' Board Meeting rule, which wouldn't change its duties (D-289).
  await expect(notices.getByLabel("Bylaws set their own Board Meeting notice rule")).toHaveCount(0);
  await websiteRule.getByLabel("Yes").check();
  await notices.getByLabel("Date the Board adopted it").fill("2026-11-02");
  await notices.getByRole("button", { name: "Save notice settings" }).click();
  await expect(notices.getByRole("status")).toHaveText("Saved.");
});

test("a Manager downloads the full records export, contacts only if chosen, and each is logged", async ({ page }) => {
  const { associationId } = await run(createAssociation, STAFF, {
    legalName: "Anhinga Hammock Homeowners' Association, Inc.",
    county: "Lee",
    subdomain: uniqueSubdomain("e2e"),
    demo: false,
  });
  const email = uniqueEmail("e2e");
  await run(inviteManager, STAFF, { associationId, email });
  await acceptAndEnrol(page, mailer.linksTo(email).find((url) => url.includes("/invitation/"))!, "Avery Anhinga");
  await page.goto(address("app", `/associations/${associationId}/record`));

  const section = page.getByRole("region", { name: "Records export" });
  await expectAxeClean(page);
  const download = async () => {
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      section.getByRole("button", { name: "Download the records export" }).click(),
    ]);
    const entries = unzipSync(new Uint8Array(await readFile(await file.path())));
    return { name: file.suggestedFilename(), entries, readme: strFromU8(entries["README.txt"]!) };
  };

  const plain = await download();
  expect(plain.name).toMatch(/-records-\d{4}-\d{2}-\d{2}\.zip$/);
  expect(plain.readme).toContain("Records export: Anhinga Hammock Homeowners' Association, Inc.");
  expect(plain.readme).toContain("Owners' e-mail addresses and telephone numbers are left out");
  expect(Object.keys(plain.entries)).toEqual(
    expect.arrayContaining(["roster/roster.csv", "notices/notice-versions.csv", "audit-log.csv", "files/index.csv"]),
  );

  await section.getByLabel("Include owners' e-mail addresses and telephone numbers").check();
  const full = await download();
  expect(full.name).toMatch(/-records-\d{4}-\d{2}-\d{2}-with-contacts\.zip$/);
  expect(full.readme).toContain("are INCLUDED");

  await page.reload();
  const logged = page.getByRole("region", { name: "Records export" }).getByRole("listitem");
  await expect(logged.nth(0)).toContainText("Downloaded the records export, with owners' e-mail addresses and telephone numbers");
  await expect(logged.nth(1)).toContainText("Downloaded the records export, without owners' e-mail addresses and telephone numbers");
  await expect(logged.nth(1)).toContainText("Avery Anhinga");
});

/** The login an address belongs to. */
async function managerId(email: string): Promise<string | undefined> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string }>`select id from people.login_for_email(${email})`.execute(tx);
    return rows[0]?.id;
  });
}
