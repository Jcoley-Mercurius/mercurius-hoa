import { test, type Page } from "@playwright/test";
import { sql } from "kysely";

import { createAssociation, editAssociationRecord, launchSite } from "@/server/associations/commands";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import { inviteOwner } from "@/server/owner-area/invitations";
import { inviteManager } from "@/server/people/invitations";
import { applyRosterUpload } from "@/server/roster/commands";
import { getRoster } from "@/server/roster/queries";
import { ROSTER_TEMPLATE } from "@/server/roster/roster-csv";
import { PAT_ALVAREZ_EMAIL } from "@/seed/heron-reach-roster";
import { PASSWORD, STAFF, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 13: the Manager invites a Parcel Owner; the owner accepts, which records
 * their written request (D-057), signs in on the Association's own address, sees
 * the one-time "don't share your login" banner and reads Your details, which never
 * shows the Roster's e-mail or telephone (D-062). Revoking there clears consent as
 * the Manager's revocation does. Owner Area pages are never cached. Pat Alvarez
 * signs in to the Heron Reach demo with two-factor off (D-150).
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });

const PARCEL = "99-47-24-01-00100.0010";
const NOTICE_EMAIL = "ada.notices@example.com";
const TELEPHONE = "(239) 555-0142";

const quote = (cell: string) => (/[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
function csv(...rows: string[][]): string {
  const lines = rows.map((cells) => [...cells, ...Array(10 - cells.length).fill("")].map(quote).join(","));
  return [ROSTER_TEMPLATE.trim(), ...lines].join("\r\n");
}

test("a Manager invites an owner, who accepts, signs in on the Association's address and reads Your details", async ({
  page,
  browser,
}) => {
  const { associationId, subdomain, manager, adaId } = await liveAssociation(page);

  // ---- The Manager invites Ada from her Roster page ----
  const ownerPage = address("app", `/associations/${associationId}/roster/owners/${adaId}`);
  await page.goto(ownerPage);
  const access = page.getByRole("region", { name: "Owner Area access" });
  await expect(access).toContainText("Not invited");
  await expectAxeClean(page);
  const loginEmail = uniqueEmail("ada", "example.com");
  const invite = access.getByRole("form", { name: "Invite Ada Lovelace to the Owner Area" });
  await invite.getByLabel("Ada Lovelace's login e-mail").fill(loginEmail);
  await invite.getByRole("button", { name: "Invite to the Owner Area" }).click();
  await expect(page).toHaveURL(`${ownerPage}?access=invited`);
  await expect(page.getByRole("status").first()).toHaveText("Invitation sent.");
  await expect(access).toContainText(loginEmail);
  await expectAxeClean(page);

  // The test server only logs the e-mail it would send, so send a new invitation
  // from here to read its link; it replaces the one above.
  await run(inviteOwner, manager, { associationId, person: { ownerId: adaId }, email: loginEmail });
  const link = mailer.linksTo(loginEmail).find((url) => url.includes("/invitation/"))!;
  expect(link.startsWith(address(subdomain, "/invitation/"))).toBe(true);

  // ---- Ada, in her own browser, accepts: the ticked statement is her written request ----
  const owner = await (await browser.newContext()).newPage();
  await owner.goto(link);
  await expect(owner.getByRole("heading", { level: 1, name: "Your Egret Point Owner Area login" })).toBeVisible();
  await expect(owner.locator("main")).toContainText(`${PARCEL}, 1 Egret Run`);
  await expectAxeClean(owner);

  const statement = owner.getByRole("checkbox", { name: /^I own Parcel 99-47-24-01-00100\.0010 and request access/ });
  await owner.getByLabel("Choose a password").fill(PASSWORD);
  await owner.getByRole("button", { name: "Accept and set up my login" }).click();
  await expect(owner.locator("main").getByRole("alert")).toContainText("Tick the statement");
  await statement.check();
  await owner.getByLabel("Choose a password").fill(PASSWORD);
  await owner.getByRole("button", { name: "Accept and set up my login" }).click();

  // ---- She signs in on the Association's own address, with no second factor ----
  await expect(owner).toHaveURL(address(subdomain, "/sign-in?accepted=1"));
  await expect(owner.getByRole("heading", { level: 1, name: "Sign in to the Owner Area" })).toBeVisible();
  await expectAxeClean(owner);
  await owner.getByLabel("E-mail address").fill(loginEmail);
  await owner.getByLabel("Password").fill(PASSWORD);
  await owner.getByRole("button", { name: "Sign in" }).click();

  await expect(owner).toHaveURL(address(subdomain, "/owner-area"));
  await expect(owner.getByRole("heading", { level: 1, name: "Owner Area" })).toBeVisible();
  await expect(owner.getByText("Signed in as Ada Lovelace")).toBeVisible();
  const banner = owner.getByRole("region", { name: "Don't share your login" });
  await expect(banner).toContainText("Don't share your login: each owner has their own.");
  await expectAxeClean(owner);
  await banner.getByRole("button", { name: "I understand" }).click();
  await expect(banner).toHaveCount(0);
  await owner.reload();
  await expect(owner.getByRole("heading", { level: 1, name: "Owner Area" })).toBeVisible();
  await expect(banner).toHaveCount(0);

  // ---- Your details: never the Roster's e-mail or telephone, and never cached ----
  const response = await owner.goto(address(subdomain, "/owner-area/your-details"));
  expect(response?.headers()["cache-control"]).toContain("no-store");
  await expect(owner.getByRole("heading", { level: 1, name: "Your details" })).toBeVisible();
  const details = owner.getByRole("region", { name: "Your details" });
  await expect(details).toContainText("Ada Lovelace");
  await expect(details).toContainText(PARCEL);
  await expect(details).toContainText("PO Box 12, Fort Myers");
  await expect(details).toContainText("Consent to notices by e-mailYes, on file");
  await expect(owner.locator("body")).not.toContainText(NOTICE_EMAIL);
  await expect(owner.locator("body")).not.toContainText(TELEPHONE);
  await expectAxeClean(owner);

  // ---- Revoking clears consent, as the Manager's revocation does ----
  await details.getByText("Revoke my consent", { exact: true }).click();
  await expectAxeClean(owner);
  await details.getByRole("button", { name: "Revoke my consent to notices by e-mail" }).click();
  await expect(owner).toHaveURL(address(subdomain, "/owner-area/your-details?consent=revoked"));
  await expect(owner.getByRole("status").first()).toHaveText(
    "Your consent is revoked. The Association has deleted the e-mail address it held for notices.",
  );
  await expect(details).toContainText("Consent to notices by e-mailNo");
  await expectAxeClean(owner);

  // The Manager sees the revocation, and the address gone, on the Roster.
  await page.goto(ownerPage);
  const consent = page.getByRole("region", { name: "E-mail notice consent" });
  await expect(consent).toContainText("Revoked by the owner in the Owner Area");
  await expect(page.getByText(NOTICE_EMAIL)).toHaveCount(0);
  await expect(access).toContainText("Has access.");
});

test("Pat Alvarez signs in to the Heron Reach demo's Owner Area with two-factor off", async ({ page }) => {
  const response = await page.goto(address("heronreach-demo", "/sign-in"));
  expect(response?.headers()["cache-control"]).toContain("no-store");
  await page.getByLabel("E-mail address").fill(PAT_ALVAREZ_EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(address("heronreach-demo", "/owner-area"));
  await expect(page.getByText("Signed in as Pat Alvarez")).toBeVisible();
  await expect(page.getByRole("region", { name: "Don't share your login" })).toBeVisible();
});

/** A launched Association with Ada on its Roster, whose Manager is signed in on `page`. */
async function liveAssociation(page: Page) {
  const subdomain = uniqueSubdomain("e2e");
  const { associationId } = await run(createAssociation, STAFF, {
    legalName: "Egret Point Homeowners' Association, Inc.",
    county: "Lee",
    subdomain,
    demo: false,
  });
  const email = uniqueEmail("e2e");
  await run(inviteManager, STAFF, { associationId, email });
  const link = mailer.linksTo(email).find((url) => url.includes("/invitation/"))!;
  await acceptAndEnrol(page, link, "Sam Egret");
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));
  const manager = { kind: "manager" as const, id: (await loginId(email))!, name: "Sam Egret" };
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Egret Point", firmName: "Gulfside Management", firmPhone: "(239) 555-0123" },
  });
  await run(applyRosterUpload, manager, {
    associationId,
    csv: csv(
      [PARCEL, "1 Egret Run", "Ada Lovelace", "PO Box 12, Fort Myers", "", "", NOTICE_EMAIL, "2026-01-22", "Signed consent form", TELEPHONE],
      ["99-47-24-01-00100.0020", "5 Egret Run", "Grace Hopper", "5 Egret Run"],
    ),
  });
  await run(launchSite, manager, { associationId, authorisingDirector: "Avery Director" });
  const roster = await getRoster(database, associationId);
  const adaId = roster.owners.find((o) => o.name === "Ada Lovelace")!.id;
  return { associationId, subdomain, manager, adaId };
}

/** The login an address belongs to. */
async function loginId(email: string): Promise<string | undefined> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string }>`select id from people.login_for_email(${email})`.execute(tx);
    return rows[0]?.id;
  });
}
