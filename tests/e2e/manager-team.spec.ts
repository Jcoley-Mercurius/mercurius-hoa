import { randomUUID } from "node:crypto";

import { test } from "@playwright/test";

import { systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import { acceptManagerInvitation } from "@/server/people/invitations";
import { createAssociationWithManager } from "@/server/staff-console/associations";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { addStaffLogin } from "@/server/staff-console/logins";
import { createStaffServices } from "@/server/staff-console/services";
import { invitedManager, PASSWORD, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { address } from "./addresses";
import { firstStaffSignIn } from "./staff";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 32: the Manager team (D-067). A Manager invites a colleague and removes
 * another with a reason, never the last; Mercurius Staff record a change of
 * Management Firm on a director's written instruction.
 */

test.describe.configure({ timeout: 240_000 });

const database = createDatabase();
const staffDatabase = createStaffConsoleDatabase();
test.afterAll(async () => {
  await database.close();
  await staffDatabase.close();
});

const staffEmail = () => uniqueEmail("e2e-team-staff", "mercuriusmarketplace.com");

/** An Association set up from the Staff Console, with its invitation e-mails kept here. */
async function association(name: string) {
  const mailer = new MemoryTransport();
  const services = createStaffServices({ database: staffDatabase, clock: systemClock, mailer });
  const staffId = await addStaffLogin({ name: "Blair Staff", email: staffEmail(), password: PASSWORD });
  const managerEmail = uniqueEmail("e2e-team");
  const { associationId } = await createAssociationWithManager(
    services,
    { id: staffId, name: "Blair Staff", email: "", twoFactorEnabled: true },
    { legalName: name, county: "Lee", governingChapter: "720", subdomain: uniqueSubdomain("e2e-team"), managerEmail },
  );
  const link = mailer.linksTo(managerEmail).find((url) => url.includes("/invitation/"))!;
  return { associationId, managerEmail, link };
}

test("a Manager invites a colleague and removes another with a reason, never the last", async ({ page }) => {
  const { associationId, link } = await association("Limpkin Run Homeowners' Association, Inc.");
  await acceptAndEnrol(page, link, "Avery Limpkin");
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));

  // A colleague who already accepted an invitation.
  const mailer = new MemoryTransport();
  await invitedManager({ run: createCommandRunner({ database, clock: systemClock, mailer }), mailer }, associationId, "Brook Colleague");

  await page.getByRole("link", { name: "Managers" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Managers" })).toBeVisible();
  const current = page.getByRole("region", { name: "Current Managers" });
  await expect(current.getByRole("listitem")).toHaveCount(2);
  await expect(current.getByRole("listitem").filter({ hasText: "Avery Limpkin" })).toContainText("(you)");
  await expectAxeClean(page);

  // Invite a colleague.
  const colleague = uniqueEmail("e2e-colleague");
  await page.getByLabel("Colleague's e-mail address").fill(colleague);
  await page.getByRole("button", { name: "Send the invitation" }).click();
  await expect(page.getByRole("status")).toHaveText("The invitation is sent. It lasts 7 days.");
  await expect(page.getByRole("row", { name: new RegExp(colleague) })).toContainText("Waiting");

  // Remove Brook, with a reason.
  await page.locator("summary", { hasText: "Remove Brook Colleague" }).click();
  await page.getByLabel("Why Brook Colleague is being removed").fill("Left the firm on 30 November");
  await page.getByRole("button", { name: "Remove Brook Colleague now" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Tick the box to confirm. They lose access at once.");
  await page.getByLabel("Remove Brook Colleague as a Manager").check();
  await page.getByRole("button", { name: "Remove Brook Colleague now" }).click();
  await expect(page.getByRole("status")).toHaveText("Removed. They no longer have access to this Association.");
  await expect(current.getByRole("listitem")).toHaveCount(1);
  await expect(page.getByRole("region", { name: "Removed Managers" })).toContainText("Left the firm on 30 November");
  await expectAxeClean(page);
});

test("staff record a change of Management Firm on a director's written instruction", async ({ page }) => {
  const { associationId, managerEmail, link } = await association("Anhinga Point Homeowners' Association, Inc.");
  const token = link.slice(link.lastIndexOf("/") + 1);
  const run = createCommandRunner({ database, clock: systemClock, mailer: new MemoryTransport() });
  await run(acceptManagerInvitation, { kind: "person", id: randomUUID(), name: "Outgoing Owen" }, {
    associationId,
    token,
    newLogin: { name: "Outgoing Owen", camLicenceNumber: "CAM 1", password: PASSWORD },
  });

  const email = staffEmail();
  await addStaffLogin({ name: "Casey Staff", email, password: PASSWORD });
  await firstStaffSignIn(page, email);
  await page.goto(address("staff", `/associations/${associationId}`));
  await expect(page.getByRole("heading", { level: 1, name: "Anhinga Point Homeowners' Association, Inc." })).toBeVisible();
  await expect(page.getByRole("region", { name: "Managers" })).toContainText(managerEmail);

  const form = page.getByRole("region", { name: "Management Firm" });
  await form.getByRole("button", { name: "Record the change of Management Firm" }).click();
  await expect(page.getByText("Choose the director's written instruction.")).toBeVisible();
  await expectAxeClean(page);

  const incoming = uniqueEmail("e2e-incoming");
  await form.getByLabel("Authorising director").fill("Ari Director");
  await form.getByLabel("Written instruction").setInputFiles({
    name: "Board letter.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n% Board letter\n%%EOF\n"),
  });
  await form.getByLabel("Incoming Management Firm").fill("Gulf Coast Community Management");
  await form.getByLabel("Firm's business telephone (optional)").fill("239-555-0142");
  await form.getByLabel("Incoming Manager's e-mail address").fill(incoming);
  await form.getByLabel("Remove every current Manager and withdraw their unaccepted invitations").check();
  await form.getByRole("button", { name: "Record the change of Management Firm" }).click();

  await expect(page.getByRole("status")).toContainText("The outgoing Managers are removed");
  await expect(page.getByRole("region", { name: "Managers" })).toContainText("No Manager has accepted an invitation yet.");
  await expect(page.getByRole("row", { name: new RegExp(incoming) })).toContainText("Waiting");
  await expect(form).toContainText("to Gulf Coast Community Management, on Ari Director's written instruction (Board letter.pdf)");
  await expectAxeClean(page);
});
