import { randomUUID } from "node:crypto";

import { test } from "@playwright/test";

import { createAssociation, editAssociationRecord } from "@/server/associations/commands";
import { FakeClock, systemClock } from "@/server/clock/clock";
import { createCommandRunner, type RunCommand } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import { acceptManagerInvitation, inviteManager, resendManagerInvitation } from "@/server/people/invitations";
import { invitedManager, PASSWORD, STAFF, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean, signIn } from "./workspace";

/**
 * Ticket 02: a Manager accepts an invitation, enrols an authenticator with the
 * code pasted into one box, and reaches the Workspace (D-068, D-126, D-164).
 * Each test makes its own Associations and invitations, as staff would, with
 * the e-mail kept in memory.
 */

test.describe.configure({ timeout: 240_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run: RunCommand = createCommandRunner({ database, clock: systemClock, mailer });

async function association(name: string, runner: RunCommand = run) {
  const { associationId } = await runner(createAssociation, STAFF, {
    legalName: `${name} Homeowners' Association, Inc.`,
    county: "Lee",
    subdomain: uniqueSubdomain("e2e"),
    demo: false,
  });
  const manager = await invitedManager({ run: runner, mailer }, associationId);
  await runner(editAssociationRecord, manager, { associationId, changes: { displayName: name } });
  return associationId;
}

function latestLink(email: string): string {
  const link = mailer.linksTo(email).find((url) => url.includes("/invitation/"));
  if (!link) throw new Error(`No invitation reached ${email}.`);
  return link;
}

test("invite → accept → enrol with a pasted code → Workspace", async ({ page, context }) => {
  const associationId = await association("Egret Point");
  const email = uniqueEmail("e2e");
  await run(inviteManager, STAFF, { associationId, email });

  await page.goto(latestLink(email));
  await expect(page.getByRole("heading", { level: 1, name: "Manage Egret Point" })).toBeVisible();
  await expectAxeClean(page);

  await acceptAndEnrol(page, latestLink(email), "Robin Egret");
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));
  await expect(page.getByRole("heading", { level: 1, name: "Egret Point" })).toBeVisible();
  await expect(page.getByText("Robin Egret")).toBeVisible();

  // The session cookie is the Workspace's alone (D-119).
  const cookies = await context.cookies();
  const session = cookies.find((c) => c.name === "hoa-workspace-session");
  expect(session).toMatchObject({ domain: "app.localhost", httpOnly: true });
  expect(cookies.every((c) => c.domain === "app.localhost")).toBe(true);

  // Signing out ends it, and the Workspace asks for sign-in again.
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(address("app", "/sign-in"));
  await page.goto(address("app", `/associations/${associationId}`));
  await expect(page).toHaveURL(address("app", "/sign-in"));
  await expectAxeClean(page);
});

test("an expired invitation is refused, and a resent one works", async ({ page }) => {
  const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  const past = createCommandRunner({ database, clock: new FakeClock(eightDaysAgo), mailer });
  const associationId = await association("Ibis Hollow", past);
  const email = uniqueEmail("e2e");
  const { invitationId } = await past(inviteManager, STAFF, { associationId, email });
  const expired = latestLink(email);

  await page.goto(expired);
  await expect(page.getByRole("heading", { level: 1, name: "This invitation has expired" })).toBeVisible();

  await run(resendManagerInvitation, STAFF, { associationId, invitationId });
  const fresh = latestLink(email);
  expect(fresh).not.toBe(expired);
  await page.goto(expired);
  await expect(page.getByRole("heading", { level: 1, name: "A newer invitation was sent" })).toBeVisible();

  await acceptAndEnrol(page, fresh, "Ibis Manager");
  await expect(page.getByRole("heading", { level: 1, name: "Ibis Hollow" })).toBeVisible();
});

test("a login invited to a second Association gets a second role, and the picker shows both", async ({ page }) => {
  const first = await association("Anhinga Lakes");
  const second = await association("Bittern Bay");
  const email = uniqueEmail("e2e");

  await run(inviteManager, STAFF, { associationId: first, email });
  const setupKey = await acceptAndEnrol(page, latestLink(email), "Avery Both");
  await expect(page.getByRole("heading", { level: 1, name: "Anhinga Lakes" })).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();

  await run(inviteManager, STAFF, { associationId: second, email });
  await page.goto(latestLink(email));
  await expect(page.getByText("You already have a Mercurius HOA login")).toBeVisible();
  await page.getByRole("link", { name: "Sign in to accept" }).click();
  await signIn(page, email, setupKey);

  // Back at the invitation, signed in: accept adds the role to the same login.
  await page.getByRole("button", { name: "Become a Manager of Bittern Bay" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Bittern Bay" })).toBeVisible();

  // The header switcher reaches the other Association.
  await page.getByText("Switch Association").click();
  await page.getByRole("navigation", { name: "Switch Association" }).getByRole("link", { name: "Anhinga Lakes" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Anhinga Lakes" })).toBeVisible();

  // After sign-in, the picker lists both.
  await page.goto(address("app"));
  const picker = page.getByRole("navigation", { name: "Your Associations" });
  await expect(picker.getByRole("link")).toHaveText(["Anhinga Lakes", "Bittern Bay"]);
  await expectAxeClean(page);
});

test("repeated failed sign-ins are slowed, and the account is never locked", async ({ browser }) => {
  const associationId = await association("Limpkin Run");
  const email = uniqueEmail("e2e");
  await run(inviteManager, STAFF, { associationId, email });
  const link = latestLink(email);
  await run(acceptManagerInvitation, { kind: "person", id: randomUUID(), name: "Lee Limpkin" }, {
    associationId,
    token: link.slice(link.lastIndexOf("/") + 1),
    newLogin: { name: "Lee Limpkin", camLicenceNumber: "CAM 1", password: PASSWORD },
  });

  const attacker = await browser.newPage({ extraHTTPHeaders: { "x-forwarded-for": `203.0.113.${Math.floor(Math.random() * 250)}` } });
  await attacker.goto(address("app", "/sign-in"));
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await attacker.getByLabel("E-mail address").fill(email);
    await attacker.getByLabel("Password").fill("not the password");
    await Promise.all([
      attacker.waitForResponse((response) => response.request().method() === "POST"),
      attacker.getByRole("button", { name: "Sign in" }).click(),
    ]);
    await expect(attacker.locator("form [role=alert]")).toHaveText("That e-mail address and password don't match a login.");
  }
  // Now even the right password has to wait.
  await attacker.getByLabel("E-mail address").fill(email);
  await attacker.getByLabel("Password").fill(PASSWORD);
  await attacker.getByRole("button", { name: "Sign in" }).click();
  await expect(attacker.locator("form [role=alert]")).toContainText("Try again in 15 seconds");

  // The login itself isn't locked: from anywhere else the right password works at once.
  const owner = await browser.newPage({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.77" } });
  await owner.goto(address("app", "/sign-in"));
  await owner.getByLabel("E-mail address").fill(email);
  await owner.getByLabel("Password").fill(PASSWORD);
  await owner.getByRole("button", { name: "Sign in" }).click();
  // No authenticator yet, so enrolment is required before anything else.
  await expect(owner.getByRole("heading", { name: "Set up your authenticator app" })).toBeVisible();
});
