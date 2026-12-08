import { test } from "@playwright/test";
import { sql } from "kysely";

import { createAssociation, editAssociationRecord } from "@/server/associations/commands";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import { inviteManager } from "@/server/people/invitations";
import { STAFF, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 33: before launch the launch checklist heads the Workspace (D-138).
 * Only the homepage stops a launch (D-071); the contracts line is ticked
 * (D-099) and the Previous website recorded with the launch (D-147). Taking
 * the site offline needs a reason and a director, after a warning.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });

test("a Manager launches with gaps on the checklist, takes the site offline and brings it back", async ({ page }) => {
  const subdomain = uniqueSubdomain("e2e");
  const { associationId } = await run(createAssociation, STAFF, {
    legalName: "Ibis Hollow Homeowners' Association, Inc.",
    county: "Lee",
    subdomain,
    demo: false,
  });
  const email = uniqueEmail("e2e");
  await run(inviteManager, STAFF, { associationId, email });
  const link = mailer.linksTo(email).find((url) => url.includes("/invitation/"))!;
  await acceptAndEnrol(page, link, "Sam Ibis");
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));

  // ---- Before the homepage is filled, the checklist says so and there is no launch button ----
  const checklist = page.getByRole("region", { name: "Launch checklist" });
  await expect(checklist).toContainText("Needed before launch: the name on the website");
  await expect(page.getByRole("button", { name: "Launch the Public Site and Owner Area" })).toHaveCount(0);
  await expectAxeClean(page);

  const manager: Actor = { kind: "manager", id: (await loginId(email))!, name: "Sam Ibis" };
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Ibis Hollow", firmName: "Gulfside Management", firmPhone: "(239) 555-0144" },
  });
  await page.reload();

  // ---- The contracts line is ticked; the document sections stay open and never block ----
  await expect(checklist.getByRole("row", { name: /Articles of incorporation/ })).toContainText("Missing");
  await expect(checklist).toContainText("No Contracts are entered yet.");
  await checklist.getByRole("button", { name: "Tick: the current contracts are entered" }).click();
  await expect(checklist).toContainText("Ticked by Sam Ibis");

  // ---- Launch, recording the Previous website ----
  const launch = page.getByRole("region", { name: "Launch", exact: true });
  await launch.getByRole("button", { name: "Launch the Public Site and Owner Area" }).click();
  await expect(launch.getByRole("alert")).toContainText("authorising director");
  await launch.getByLabel("Authorising director").fill("Rosa Director");
  await launch.getByRole("radio", { name: "It was at an address" }).check();
  await launch.getByLabel("Previous website's address").fill("www.ibishollow.example.com");
  await launch.getByRole("button", { name: "Launch the Public Site and Owner Area" }).click();
  await expect(page).toHaveURL(address("app", `/associations/${associationId}?done=launched`));
  await expect(page.getByRole("status").filter({ hasText: "Launched." })).toContainText("The Public Site and Owner Area are live.");
  await expect(page.getByRole("region", { name: "Launch checklist" })).toHaveCount(0);
  expect((await page.request.get(address(subdomain))).status()).toBe(200);

  // ---- Take it offline from the Homepage screen, after the warning ----
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Homepage" }).click();
  const offline = page.getByRole("region", { name: "Take the site offline" });
  await expect(offline).toContainText("statutory website");
  await expectAxeClean(page);
  await offline.getByLabel("Why the site is going offline").fill("A document was posted by mistake");
  await offline.getByLabel("Authorising director").fill("Rosa Director");
  await offline.getByRole("button", { name: "Take the site offline now" }).click();
  await expect(offline.getByRole("alert")).toContainText("Tick the box to confirm");
  await offline.getByLabel("Take the Public Site and Owner Area offline").check();
  await offline.getByRole("button", { name: "Take the site offline now" }).click();
  // The Homepage screen's own forms have status lines too: wait for the Workspace home.
  await expect(page).toHaveURL(address("app", `/associations/${associationId}?done=offline`));
  await expect(page.getByRole("status").filter({ hasText: "Taken offline." })).toBeVisible();
  expect((await page.request.get(address(subdomain))).status()).toBe(404);

  // ---- The checklist heads the Workspace again; bringing the site back is a fresh launch ----
  await expect(page.getByRole("region", { name: "Launch checklist" })).toContainText(
    "www.ibishollow.example.com, recorded at the last launch.",
  );
  const back = page.getByRole("region", { name: "Bring the site back online" });
  await back.getByLabel("Authorising director").fill("Rosa Director");
  await back.getByRole("radio", { name: "It was at an address" }).check();
  await back.getByLabel("Previous website's address").fill("www.ibishollow.example.com");
  await back.getByRole("button", { name: "Bring the site back online" }).click();
  await expect(page).toHaveURL(address("app", `/associations/${associationId}?done=launched`));
  await expect(page.getByRole("status").filter({ hasText: "Launched." })).toBeVisible();
  expect((await page.request.get(address(subdomain))).status()).toBe(200);

  // Every change is logged on the Association record.
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Association record" }).click();
  const history = page.getByRole("region", { name: "Recent changes" });
  await expect(history).toContainText("Took the Public Site and Owner Area offline, authorised by Rosa Director: A document was posted by mistake");
  await expect(history).toContainText("Launched the Public Site and Owner Area, authorised by Rosa Director; previous website www.ibishollow.example.com");
  await expect(history).toContainText("Ticked that the current contracts are entered");
});

/** The login an address belongs to. */
async function loginId(email: string): Promise<string | undefined> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string }>`select id from people.login_for_email(${email})`.execute(tx);
    return rows[0]?.id;
  });
}
