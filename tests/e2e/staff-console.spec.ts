import { test } from "@playwright/test";

import { systemClock } from "@/server/clock/clock";
import { MemoryTransport } from "@/server/mail/transport";
import { createAssociationWithManager } from "@/server/staff-console/associations";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { addStaffLogin } from "@/server/staff-console/logins";
import { createStaffServices } from "@/server/staff-console/services";
import { inviteStaffMember } from "@/server/staff-console/staff-invitations";
import { PASSWORD, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { totpCode } from "../support/totp";
import { address } from "./addresses";
import { firstStaffSignIn } from "./staff";
import { acceptAndEnrol, expect, expectAxeClean, pasteInto } from "./workspace";

/**
 * Ticket 30: Mercurius Staff sign in to the Staff Console with their own login
 * and authenticator, and set up an Association by inviting its first Manager
 * (D-063, D-064, D-126). A staff login works nowhere else, and the Manager reads
 * what staff did as Mercurius activity (D-114).
 */

test.describe.configure({ timeout: 240_000 });

const staffDatabase = createStaffConsoleDatabase();
test.afterAll(() => staffDatabase.close());

const staffEmail = () => uniqueEmail("e2e-staff", "mercuriusmarketplace.com");

test("staff sign in, enrol, and set up an Association by inviting its first Manager", async ({ page, context }) => {
  const email = staffEmail();
  await addStaffLogin({ name: "Avery Staff", email, password: PASSWORD });
  const setupKey = await firstStaffSignIn(page, email);

  // Setup facts only: the seeded demo is listed with its status, nothing more.
  // By its address: other demos made from the seed share its name (D-150).
  const heronReach = page.getByRole("row", { name: /heronreach-demo\.localhost/ });
  await expect(heronReach).toContainText("Demo");
  await expect(heronReach).toContainText("heronreach-demo.localhost");
  await expect(heronReach).toContainText("Live");
  await expectAxeClean(page);

  await page.getByRole("link", { name: "Set up an Association" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Set up an Association" })).toBeVisible();
  await expectAxeClean(page);

  // Problems are shown beside their fields.
  await page.getByRole("button", { name: "Set up the Association and invite the Manager" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Check the details below.");
  await expect(page.getByText("Choose the Florida county the community is in.")).toBeVisible();
  await expect(page.getByText("Choose whether Chapter 720 or Chapter 718 governs the Association.")).toBeVisible();
  await expectAxeClean(page);

  const subdomain = uniqueSubdomain("e2e-staff");
  const managerEmail = uniqueEmail("e2e-first");
  await page.getByLabel("Legal name").fill("Spoonbill Landing Homeowners' Association, Inc.");
  await page.getByLabel("County").selectOption("Charlotte");
  await page.getByLabel("Governing chapter").selectOption("Chapter 720 (homeowners' association)");
  await page.getByLabel("Mercurius subdomain").fill(subdomain);
  await page.getByLabel("First Manager's e-mail address").fill(managerEmail);
  await page.getByRole("button", { name: "Set up the Association and invite the Manager" }).click();

  await expect(
    page.getByRole("heading", { level: 1, name: "Spoonbill Landing Homeowners' Association, Inc." }),
  ).toBeVisible();
  await expect(page.getByRole("status")).toContainText("its first Manager has been sent an invitation");
  await expect(page.getByRole("row", { name: new RegExp(managerEmail) })).toContainText("Waiting");
  await expect(page.getByText(`${subdomain}.localhost`)).toBeVisible();
  await expect(page.getByText("Not launched")).toBeVisible();
  await expect(page.getByText("Chapter 720 (homeowners' association)")).toBeVisible();
  await expectAxeClean(page);

  // While no Manager can sign in, staff send a new link; the old one is replaced (D-238).
  await page
    .getByRole("row", { name: new RegExp(managerEmail) })
    .getByRole("button", { name: "Send a new link" })
    .click();
  await expect(page.getByRole("status")).toContainText("A new link has been sent, and the old one no longer works.");
  const invitations = page.getByRole("row", { name: new RegExp(managerEmail) });
  await expect(invitations).toHaveCount(2);
  await expect(invitations.filter({ hasText: "Replaced by a newer invitation" }).getByRole("button")).toHaveCount(0);
  await expect(invitations.filter({ hasText: "Waiting" }).getByRole("button", { name: "Send a new link" })).toBeVisible();
  await expectAxeClean(page);

  // Morgan Reyes is a staff actor who can't sign in (D-152).
  await page.getByRole("link", { name: "Staff", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Staff" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Morgan Reyes" })).toContainText("can't sign in");
  await expectAxeClean(page);

  // The staff session is the Staff Console's alone (D-119).
  const cookies = await context.cookies();
  expect(cookies.filter((c) => c.name === "hoa-staff-session").map((c) => c.domain)).toEqual(["staff.localhost"]);
  expect(cookies.some((c) => c.domain !== "staff.localhost")).toBe(false);

  // A staff login doesn't sign in to the Workspace (D-126).
  await page.goto(address("app", "/sign-in"));
  await page.getByLabel("E-mail address").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("That e-mail address and password don't match a login.");

  // Signing out and back in asks for the code.
  await page.goto(address("staff"));
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(address("staff", "/sign-in"));
  await page.getByLabel("Mercurius e-mail address").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Enter your code" })).toBeVisible();
  await expectAxeClean(page);
  await pasteInto(page, "Authentication code", totpCode(setupKey, new Date(), 1));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Associations" })).toBeVisible();
});

test("an invited colleague sets a password and an authenticator, then invites and removes staff (D-247)", async ({
  page,
}) => {
  const mailer = new MemoryTransport();
  const services = createStaffServices({ database: staffDatabase, clock: systemClock, mailer });
  const suffix = Math.random().toString(36).slice(2, 8);
  const inviterName = `Sam Inviter ${suffix}`;
  const inviterId = await addStaffLogin({ name: inviterName, email: staffEmail(), password: PASSWORD });
  const email = staffEmail();
  const name = `Quinn Staff ${suffix}`;
  await inviteStaffMember(services, { id: inviterId, name: inviterName, email: "", twoFactorEnabled: true }, { name, email });
  const link = mailer.linksTo(email).find((url) => url.includes("/invitation/"))!;

  // The link opens on the Staff Console's own address: a password, then the authenticator at first sign-in.
  await page.goto(link);
  await expect(page.getByRole("heading", { level: 1, name: "Join the Staff Console" })).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
  await expectAxeClean(page);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Set my password" }).click();
  await expect(page.getByRole("status")).toContainText("Your password is set.");
  await firstStaffSignIn(page, email);

  // The link works once.
  await page.goto(link);
  await expect(page.getByRole("heading", { level: 1, name: "This invitation has been accepted" })).toBeVisible();

  // Inviting from the Staff page lists the invitation until it is withdrawn.
  await page.goto(address("staff", "/staff"));
  await expect(page.getByRole("heading", { level: 1, name: "Staff" })).toBeVisible();
  const invitee = staffEmail();
  await page.getByLabel("Name", { exact: true }).fill(`Robin New ${suffix}`);
  await page.getByLabel("Mercurius e-mail address").fill(invitee);
  await page.getByRole("button", { name: "Send the invitation" }).click();
  await expect(page.getByRole("status")).toContainText("Invitation sent.");
  await expect(page.getByRole("listitem").filter({ hasText: invitee })).toBeVisible();
  await expectAxeClean(page);
  await page.getByRole("button", { name: `Withdraw the invitation to ${invitee}` }).click();
  await expect(page.getByRole("status")).toContainText("Invitation withdrawn.");
  await expect(page.getByRole("listitem").filter({ hasText: invitee })).toHaveCount(0);

  // Removing the inviter, after confirming, lists them as removed by whoever removed them.
  await page.getByLabel(`Remove ${inviterName} from the Staff Console`).check();
  await page.getByRole("button", { name: `Remove ${inviterName}`, exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Removed.");
  await expect(page.getByRole("region", { name: "Removed staff" }).getByRole("listitem").filter({ hasText: inviterName })).toContainText(
    `by ${name}`,
  );
  // Nobody removes themselves.
  await expect(page.getByRole("button", { name: `Remove ${name}`, exact: true })).toHaveCount(0);
  await expectAxeClean(page);
});

test("a staff member who forgot their password asks for a link, and hears the same whatever the address", async ({
  page,
}) => {
  await page.goto(address("staff", "/sign-in"));
  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await expect(page).toHaveURL(address("staff", "/forgot-password"));
  await expect(page.getByRole("heading", { level: 1, name: "Reset your password" })).toBeVisible();

  // An address with no staff login gets the same answer as one with a login (D-246).
  await page.getByLabel("Mercurius e-mail address").fill(staffEmail());
  await page.getByRole("button", { name: "E-mail me a link" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "If that address has a staff login, we've sent a link to choose a new password. The link works for an hour.",
  );
  await expectAxeClean(page);
});

test("the first Manager reads what staff did as Mercurius activity", async ({ page }) => {
  const mailer = new MemoryTransport();
  const services = createStaffServices({ database: staffDatabase, clock: systemClock, mailer });
  const staffId = await addStaffLogin({ name: "Blair Staff", email: staffEmail(), password: PASSWORD });
  const managerEmail = uniqueEmail("e2e-activity");
  const { associationId } = await createAssociationWithManager(
    services,
    { id: staffId, name: "Blair Staff", email: "", twoFactorEnabled: true },
    {
      legalName: "Wood Stork Hammock Homeowners' Association, Inc.",
      county: "Lee",
      governingChapter: "720",
      subdomain: uniqueSubdomain("e2e-activity"),
      managerEmail,
    },
  );
  const link = mailer.linksTo(managerEmail).find((url) => url.includes("/invitation/"))!;

  await acceptAndEnrol(page, link, "Morgan Stork");
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));

  await page.getByRole("link", { name: "Mercurius activity" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Mercurius activity" })).toBeVisible();
  const entries = page.getByRole("listitem").filter({ hasText: "Blair Staff, Mercurius Staff" });
  await expect(entries).toHaveCount(2);
  await expect(entries.nth(0)).toContainText(`Invited ${managerEmail} to be a Manager`);
  await expect(entries.nth(1)).toContainText("Set up the Association");
  await expectAxeClean(page);
});
