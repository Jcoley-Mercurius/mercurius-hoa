import { randomUUID } from "node:crypto";

import { test, type Page } from "@playwright/test";
import { sql } from "kysely";

import { createAssociation, editAssociationRecord, launchSite } from "@/server/associations/commands";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import { BULK_INVITE_TEMPLATE } from "@/server/owner-area/bulk-invite-csv";
import { acceptOwnerInvitation, inviteOwner, viewOwnerInvitation } from "@/server/owner-area/invitations";
import { requestLoginEmailChange } from "@/server/owner-area/your-login";
import { inviteManager } from "@/server/people/invitations";
import { applyRosterUpload } from "@/server/roster/commands";
import { getRoster, getRosterOwner } from "@/server/roster/queries";
import { ROSTER_TEMPLATE } from "@/server/roster/roster-csv";
import { PASSWORD, STAFF, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 14: the Manager invites owners in bulk from their own CSV, matched to
 * the Roster with an error preview and never changing it (D-146); suspends and
 * restores a login, refused on its very next page (D-060); and an owner changes
 * their own password and login e-mail (D-062).
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });

const ADA_PARCEL = "99-48-24-01-00100.0010";
const GRACE_PARCEL = "99-48-24-01-00100.0020";
const NOTICE_EMAIL = "ada.bulk.notices@example.com";
const NEW_PASSWORD = "a different long passphrase";

const quote = (cell: string) => (/[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
function rosterCsv(...rows: string[][]): string {
  const lines = rows.map((cells) => [...cells, ...Array(10 - cells.length).fill("")].map(quote).join(","));
  return [ROSTER_TEMPLATE.trim(), ...lines].join("\r\n");
}

function bulkFile(name: string, ...rows: string[][]) {
  const text = [BULK_INVITE_TEMPLATE.trim(), ...rows.map((cells) => cells.map(quote).join(","))].join("\r\n");
  return { name, mimeType: "text/csv", buffer: Buffer.from(text) };
}

test("a Manager invites owners in bulk from a CSV, through its error preview, leaving the Roster unchanged", async ({
  page,
}) => {
  const { associationId, ownerIds } = await liveAssociation(page);
  const before = await getRosterOwner(database, associationId, ownerIds.ada);

  await page.goto(address("app", `/associations/${associationId}/roster`));
  await page.getByRole("link", { name: "Invite owners to the Owner Area in bulk" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Invite owners in bulk" })).toBeVisible();
  await expectAxeClean(page);

  // A file with problems: each listed by row, nothing sent.
  await page.getByLabel("Bulk-invite CSV", { exact: true }).setInputFiles(
    bulkFile("owners.csv", [ADA_PARCEL, "Grace Hopper", ""], ["99-00-00-00-00000.0000", "Nobody", "x@example.com"]),
  );
  await page.getByRole("button", { name: "Check the file" }).click();
  const preview = page.getByRole("region", { name: "2 problems in owners.csv" });
  await expect(preview).toContainText(`Grace Hopper isn't an owner of Parcel ${ADA_PARCEL} on the Roster (Ada Lovelace).`);
  await expect(preview).toContainText("Parcel 99-00-00-00-00000.0000 isn't on the Roster.");
  await expect(page.getByRole("button", { name: /^Send/ })).toHaveCount(0);
  await expectAxeClean(page);

  // A clean file: Ada falls back to her notice e-mail; Grace's address is given.
  const graceEmail = uniqueEmail("grace", "example.com");
  await page.getByLabel("Bulk-invite CSV", { exact: true }).setInputFiles(
    bulkFile("owners-fixed.csv", [ADA_PARCEL, "Ada Lovelace", ""], [GRACE_PARCEL, "Grace Hopper", graceEmail]),
  );
  await page.getByRole("button", { name: "Check the file" }).click();
  const clean = page.getByRole("region", { name: "Who owners-fixed.csv would invite" });
  await expect(clean).toContainText("2 people to invite");
  await expect(clean.getByRole("row", { name: /Ada Lovelace/ })).toContainText(`${NOTICE_EMAIL}The notice e-mail on the Roster`);
  await expect(clean.getByRole("row", { name: /Grace Hopper/ })).toContainText(graceEmail);
  await expectAxeClean(page);
  await clean.getByRole("button", { name: "Send 2 invitations" }).click();

  await expect(page).toHaveURL(address("app", `/associations/${associationId}/roster?invited=2`));
  await expect(page.getByRole("status").first()).toHaveText("2 invitations were sent. The Roster is unchanged.");
  await page.goto(address("app", `/associations/${associationId}/roster/owners/${ownerIds.ada}`));
  await expect(page.getByRole("region", { name: "Owner Area access" })).toContainText(`Invited at ${NOTICE_EMAIL}`);
  expect(await getRosterOwner(database, associationId, ownerIds.ada)).toEqual(before);
});

test("a suspended login is refused on its next page until lifted; the owner changes their password and login e-mail", async ({
  page,
  browser,
}) => {
  const { associationId, subdomain, manager, ownerIds } = await liveAssociation(page);
  const graceEmail = uniqueEmail("grace", "example.com");
  const graceId = await ownerWithLogin(associationId, manager, ownerIds.grace, graceEmail);

  // ---- Grace signs in on the Association's address ----
  const owner = await (await browser.newContext()).newPage();
  await signInAsOwner(owner, subdomain, graceEmail, PASSWORD);

  // ---- The Manager suspends her login, with a reason ----
  const ownerPage = address("app", `/associations/${associationId}/roster/owners/${ownerIds.grace}`);
  await page.goto(ownerPage);
  const access = page.getByRole("region", { name: "Owner Area access" });
  await access.locator("summary", { hasText: "Suspend this login" }).click();
  const suspend = access.getByRole("form", { name: "Suspend this login: Grace Hopper" });
  await suspend.getByRole("button", { name: "Suspend the login" }).click();
  await expect(suspend.getByRole("alert")).toHaveText("A reason for the suspension is required.");
  await suspend.getByLabel("Reason").fill("Login shared with a tenant");
  await suspend.getByRole("button", { name: "Suspend the login" }).click();
  await expect(page).toHaveURL(`${ownerPage}?access=suspended`);
  await expect(access).toContainText("No access now: suspended.");
  await expect(access).toContainText("Login shared with a tenant");
  await expectAxeClean(page);

  // Grace's very next page refuses her; the reason stays with the Manager.
  await owner.reload();
  await expect(owner.getByRole("heading", { level: 1, name: "Owner Area access suspended" })).toBeVisible();
  await expect(owner.locator("body")).not.toContainText("Login shared with a tenant");
  await expectAxeClean(owner);

  // ---- Lifted, her access comes back ----
  await access.locator("summary", { hasText: "Lift the suspension" }).click();
  const lift = access.getByRole("form", { name: "Lift the suspension: Grace Hopper" });
  await lift.getByLabel("Reason").fill("Spoke to Grace");
  await lift.getByRole("button", { name: "Lift the suspension" }).click();
  await expect(page).toHaveURL(`${ownerPage}?access=lifted`);
  await expect(access).toContainText("Has access.");
  await owner.reload();
  await expect(owner.getByRole("heading", { level: 1, name: "Owner Area" })).toBeVisible();

  // ---- Your login: she changes her password ----
  await owner.getByRole("navigation", { name: "Owner Area" }).getByRole("link", { name: "Your login" }).click();
  await expect(owner.getByRole("heading", { level: 1, name: "Your login" })).toBeVisible();
  await expect(owner.locator("main")).toContainText(`You sign in as ${graceEmail}.`);
  await expectAxeClean(owner);
  const password = owner.getByRole("form", { name: "Change your password" });
  await password.getByLabel("Current password").fill("not my password");
  await password.getByLabel("New password").fill(NEW_PASSWORD);
  await password.getByRole("button", { name: "Change my password" }).click();
  await expect(password.getByRole("alert")).toHaveText("That isn't your current password.");
  await password.getByLabel("Current password").fill(PASSWORD);
  await password.getByLabel("New password").fill(NEW_PASSWORD);
  await password.getByRole("button", { name: "Change my password" }).click();
  await expect(owner).toHaveURL(address(subdomain, "/owner-area/your-login?changed=password"));
  await expect(owner.getByRole("status").first()).toHaveText(
    "Your password is changed. You've been signed out everywhere else.",
  );

  // ---- And asks for a new login e-mail ----
  const nextEmail = uniqueEmail("grace-new", "example.com");
  const change = owner.getByRole("form", { name: "Change your login e-mail" });
  await change.getByLabel("New login e-mail").fill(nextEmail);
  await change.getByLabel("Your current password").fill(NEW_PASSWORD);
  await change.getByRole("button", { name: "Send the confirmation link" }).click();
  await expect(owner).toHaveURL(address(subdomain, "/owner-area/your-login?changed=email-requested"));
  await expectAxeClean(owner);

  // The test server only logs the e-mail it would send, so ask again from here to
  // read the link; it replaces the one above.
  await run(requestLoginEmailChange, { kind: "person", id: graceId, name: "Grace Hopper" }, { associationId, newEmail: nextEmail });
  const link = mailer.linksTo(nextEmail).find((url) => url.includes("/confirm-email/"))!;
  expect(link.startsWith(address(subdomain, "/confirm-email/"))).toBe(true);

  // Opening the link changes nothing until she confirms, and is never cached.
  const response = await owner.goto(link);
  expect(response?.headers()["cache-control"]).toContain("no-store");
  await expect(owner.locator("main")).toContainText(`will change to ${nextEmail}`);
  await expectAxeClean(owner);
  await owner.getByRole("button", { name: "Confirm my new login e-mail" }).click();
  await expect(owner).toHaveURL(address(subdomain, "/owner-area/your-login?changed=email"));
  await expect(owner.locator("main")).toContainText(`You sign in as ${nextEmail}.`);

  // She signs in afresh with the new address and password.
  const fresh = await (await browser.newContext()).newPage();
  await signInAsOwner(fresh, subdomain, nextEmail, NEW_PASSWORD);
});

async function signInAsOwner(page: Page, subdomain: string, email: string, password: string) {
  await page.goto(address(subdomain, "/sign-in"));
  await page.getByLabel("E-mail address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(address(subdomain, "/owner-area"));
}

/** Invites an owner and accepts with a new password, as they would from the link. Returns their login's id. */
async function ownerWithLogin(
  associationId: string,
  manager: { kind: "manager"; id: string; name: string },
  ownerId: string,
  email: string,
): Promise<string> {
  const { token } = await run(inviteOwner, manager, { associationId, person: { ownerId }, email });
  const view = (await viewOwnerInvitation(database, associationId, token, systemClock.now()))!;
  const { personId } = await run(acceptOwnerInvitation, { kind: "person", id: randomUUID(), name: view.name }, {
    associationId,
    token,
    statement: view.statement,
    newLogin: { kind: "password", password: PASSWORD },
  });
  return personId;
}

/** A launched Association with Ada and Grace on its Roster, whose Manager is signed in on `page`. */
async function liveAssociation(page: Page) {
  const subdomain = uniqueSubdomain("e2e");
  const { associationId } = await run(createAssociation, STAFF, {
    legalName: "Ibis Cove Homeowners' Association, Inc.",
    county: "Lee",
    subdomain,
    demo: false,
  });
  const email = uniqueEmail("e2e");
  await run(inviteManager, STAFF, { associationId, email });
  const link = mailer.linksTo(email).find((url) => url.includes("/invitation/"))!;
  await acceptAndEnrol(page, link, "Sam Ibis");
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));
  const manager = { kind: "manager" as const, id: (await loginId(email))!, name: "Sam Ibis" };
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Ibis Cove", firmName: "Gulfside Management", firmPhone: "(239) 555-0123" },
  });
  await run(applyRosterUpload, manager, {
    associationId,
    csv: rosterCsv(
      [ADA_PARCEL, "1 Ibis Run", "Ada Lovelace", "PO Box 12, Fort Myers", "", "", NOTICE_EMAIL, "2026-01-22", "Signed consent form"],
      [GRACE_PARCEL, "5 Ibis Run", "Grace Hopper", "5 Ibis Run"],
    ),
  });
  await run(launchSite, manager, { associationId, authorisingDirector: "Avery Director" });
  const roster = await getRoster(database, associationId);
  const id = (name: string) => roster.owners.find((o) => o.name === name)!.id;
  return { associationId, subdomain, manager, ownerIds: { ada: id("Ada Lovelace"), grace: id("Grace Hopper") } };
}

/** The login an address belongs to. */
async function loginId(email: string): Promise<string | undefined> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string }>`select id from people.login_for_email(${email})`.execute(tx);
    return rows[0]?.id;
  });
}
