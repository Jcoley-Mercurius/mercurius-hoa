import { test } from "@playwright/test";

import { systemClock } from "@/server/clock/clock";
import { createDatabase } from "@/server/db/database";
import { setUpDemoFromConsole } from "@/server/demo/reset";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { addStaffLogin } from "@/server/staff-console/logins";
import { invitationToken, PASSWORD, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { address } from "./addresses";
import { firstStaffSignIn } from "./staff";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 46: a presenter resets a demo from the Workspace after a confirmation
 * (D-157). The fresh copy takes over the demo's subdomain and their login, and
 * staff find the old copy archived in the Staff Console. The demo is one staff
 * set up for a prospect (D-150): the canonical Heron Reach, pinned at R, stays
 * as the other tests expect it.
 */

// Setting up the demo and resetting it each run the whole seed.
test.describe.configure({ timeout: 420_000 });

const database = createDatabase();
const staffDatabase = createStaffConsoleDatabase();
test.afterAll(async () => {
  await database.close();
  await staffDatabase.close();
});

test("a presenter resets their demo, and staff find the old copy archived", async ({ page }) => {
  const staffEmail = uniqueEmail("e2e-demo-staff", "mercuriusmarketplace.com");
  const staffId = await addStaffLogin({ name: "Rowan Staff", email: staffEmail, password: PASSWORD });
  const subdomain = uniqueSubdomain("e2e-demo");
  const presenterEmail = uniqueEmail("e2e-presenter", "mercuriusmarketplace.com");
  const mailer = new MemoryTransport();
  const { associationId: first } = await setUpDemoFromConsole(
    { database, clock: systemClock, files: createFileStore(), staffDatabase, mailer },
    { id: staffId, name: "Rowan Staff", email: staffEmail, twoFactorEnabled: true },
    { subdomain, managerEmail: presenterEmail },
  );

  await acceptAndEnrol(page, address("app", `/invitation/${invitationToken(mailer, presenterEmail)}`), "Pat Presenter");
  await page.goto(address("app", `/associations/${first}/record`));
  const demo = page.getByRole("region", { name: "Demo" });
  await expect(demo).toContainText("made from the Heron Reach seed");
  await expectAxeClean(page);

  // The reset asks for a confirmation first.
  await demo.getByRole("button", { name: "Reset the demo" }).click();
  await expect(demo.getByRole("alert")).toHaveText("Tick the box to confirm the reset.");
  await expectAxeClean(page);

  await demo.getByLabel("Replace this demo with a fresh copy of the seed").check();
  await demo.getByRole("button", { name: "Reset the demo" }).click();
  await expect(page).not.toHaveURL(new RegExp(`/associations/${first}/`), { timeout: 300_000 });
  const fresh = new URL(page.url()).pathname.split("/")[2]!;
  await expect(page.getByRole("region", { name: "Demo" })).toContainText("Last reset");
  await expect(page.getByRole("region", { name: "Demo" })).toContainText("by Pat Presenter");
  await expect(page.getByRole("region", { name: "Recent changes" })).toContainText("Reset the demo");
  await expectAxeClean(page);

  // The demo's address serves the fresh copy.
  expect(await database.associationIdForSubdomain(subdomain)).toBe(fresh);
  await page.goto(address(subdomain));
  await expect(page.getByRole("heading", { level: 1, name: "Heron Reach" })).toBeVisible();
  await expect(page.getByText("Demonstration: not a real association")).toBeVisible();

  // An old link to the archived copy leads the presenter to the fresh one.
  await page.goto(address("app", `/associations/${first}/record`));
  await expect(page).toHaveURL(address("app", `/associations/${fresh}`));

  // Staff find the old copy archived, apart from the others.
  await firstStaffSignIn(page, staffEmail);
  const archived = page.getByRole("region", { name: "Archived demos" });
  const row = archived.getByRole("row", { name: new RegExp(`${subdomain}\\.localhost`) });
  await expect(row).toContainText("by Pat Presenter (Manager)");
  await expectAxeClean(page);
  // The "Replaced by" cell links to the fresh copy under the same name; open the archived one.
  await row.getByRole("rowheader").getByRole("link", { name: "Heron Reach" }).click();
  await expect(page.getByRole("status")).toContainText("An archived demo");
  await expect(page.getByRole("button", { name: "Reset the demo" })).toHaveCount(0);
  await expectAxeClean(page);
  await page.getByRole("link", { name: "the fresh copy" }).click();
  await expect(page.getByRole("region", { name: "Demo" })).toContainText("The copy it replaced");
  await expect(page.getByRole("button", { name: "Reset the demo" })).toBeVisible();
});

test("staff set up a demo for a prospect from the Staff Console's form", async ({ page }) => {
  const staffEmail = uniqueEmail("e2e-demo-form", "mercuriusmarketplace.com");
  await addStaffLogin({ name: "Rowan Staff", email: staffEmail, password: PASSWORD });
  await firstStaffSignIn(page, staffEmail);
  await page.getByRole("link", { name: "Set up a demo Association for a prospect" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Set up a demo Association" })).toBeVisible();
  await expectAxeClean(page);

  await page.getByLabel("Mercurius subdomain").fill("heronreach-demo");
  await page.getByLabel("Presenter's e-mail address").fill("presenter@example.com");
  await page.getByRole("button", { name: "Set up the demo and invite the presenter" }).click();
  await expect(page.getByText("Enter a real person's address, not one at example.com.")).toBeVisible();
  await expectAxeClean(page);

  // A subdomain in use is refused before anything is seeded.
  await page.getByLabel("Presenter's e-mail address").fill(uniqueEmail("e2e-prospect"));
  await page.getByRole("button", { name: "Set up the demo and invite the presenter" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText('The subdomain "heronreach-demo" is already in use.');
});
