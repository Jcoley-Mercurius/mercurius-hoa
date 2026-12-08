import { test } from "@playwright/test";
import { sql } from "kysely";

import { attachScopeDocument } from "@/server/bid-requests/bids";
import { openBidRequest } from "@/server/bid-requests/commands";
import { addDays, localDate } from "@/server/clock/calendar";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { createAssociation } from "@/server/associations/commands";
import { inviteManager } from "@/server/people/invitations";
import { addStaffLogin } from "@/server/staff-console/logins";
import { PASSWORD, STAFF, uniqueEmail, uniqueSubdomain, upload } from "../integration/support";
import { address } from "./addresses";
import { firstStaffSignIn } from "./staff";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 34: a Manager asks Mercurius to refer Vendors to an Open Bid Request,
 * sharing one of its scope documents; staff find it in the Staff Console's
 * queue, open it to see only its scope, and answer No Marketplace Vendor fits,
 * which the Manager then reads on the Bid Request (D-102, D-103, D-109). Axe on
 * each screen.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock: systemClock, mailer, files });
const EASTERN = "America/New_York";
const day = (days: number) => localDate(addDays(new Date(), days, EASTERN), EASTERN);
const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

test("a Manager makes a Referral Request and staff answer that no Marketplace Vendor fits", async ({ page }) => {
  // ---- An Open Bid Request with two scope documents ----
  const subdomain = uniqueSubdomain("e2e-referral");
  const { associationId } = await run(createAssociation, STAFF, {
    legalName: "Roseate Spoonbill Homeowners' Association, Inc.",
    county: "Lee",
    subdomain,
    demo: false,
  });
  const managerEmail = uniqueEmail("e2e-referral");
  await run(inviteManager, STAFF, { associationId, email: managerEmail });
  const link = mailer.linksTo(managerEmail).find((url) => url.includes("/invitation/"))!;
  await acceptAndEnrol(page, link, "Sam Spoonbill");
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));
  const manager = { kind: "manager" as const, id: (await managerId(managerEmail))!, name: "Sam Spoonbill" };

  const title = `Pond fountain maintenance ${subdomain}`;
  const { bidRequestId } = await run(openBidRequest, manager, {
    associationId,
    title,
    scope: "Monthly cleaning and repair of the three pond fountains.",
    bidDueOn: day(14),
    desiredStartOn: day(45),
    incumbentContractEndsOn: day(44),
    competitiveBidsRequired: "no",
    scopeLines: ["Monthly cleaning", "Pump repairs"],
  });
  for (const document of ["Fountain scope of work", "Gate codes and site plan"]) {
    await run(attachScopeDocument, manager, {
      associationId,
      bidRequestId,
      uploadId: await upload(files, associationId, pdf(document), "application/pdf"),
      title: document,
    });
  }

  // ---- The Manager asks, sharing one document ----
  await page.goto(address("app", `/associations/${associationId}/bid-requests/${bidRequestId}`));
  const referrals = page.getByRole("region", { name: "Mercurius referrals" });
  await expect(referrals).toContainText("Mercurius Staff see nothing of this Bid Request until you ask.");
  await expectAxeClean(page);

  const ask = referrals.getByRole("form", { name: "Ask Mercurius to refer Vendors" });
  await ask.getByLabel("The community's ZIP").fill("339");
  await ask.getByLabel("Share Fountain scope of work").check();
  await ask.getByRole("button", { name: "Ask Mercurius to refer Vendors" }).click();
  await expect(ask.getByRole("alert")).toHaveText("The community's ZIP must be five digits, such as 33913.");
  await expect(ask.getByLabel("Share Fountain scope of work")).toBeChecked();

  await ask.getByLabel("The community's ZIP").fill("33913");
  await ask.getByRole("button", { name: "Ask Mercurius to refer Vendors" }).click();
  await expect(referrals).toContainText(
    "Sam Spoonbill asked Mercurius to refer Vendors on",
  );
  await expect(referrals).toContainText("sharing Lee County and ZIP 33913 and Fountain scope of work.");
  await expect(referrals).toContainText("Waiting for Mercurius to refer Vendors or say that none fits.");
  await expectAxeClean(page);

  // ---- Staff find it in the queue and open it: only its scope ----
  const staffEmail = uniqueEmail("e2e-referral-staff", "mercuriusmarketplace.com");
  await addStaffLogin({ name: "Casey Staff", email: staffEmail, password: PASSWORD });
  await firstStaffSignIn(page, staffEmail);
  await page.getByRole("navigation", { name: "Staff Console" }).getByRole("link", { name: "Referral Requests" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Referral Requests" })).toBeVisible();
  const row = page.getByRole("row", { name: new RegExp(title) });
  await expect(row).toContainText("Roseate Spoonbill Homeowners' Association, Inc.");
  await expect(row).toContainText("Waiting for an answer");
  await expectAxeClean(page);

  await row.getByRole("link", { name: title }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page.getByText("Lee County, ZIP 33913")).toBeVisible();
  await expect(page.getByRole("list", { name: "Scope Lines" })).toHaveText(/Monthly cleaning\s*Pump repairs/);
  const shared = page.getByRole("list", { name: "Shared scope documents" });
  await expect(shared.getByRole("link")).toHaveText(["Fountain scope of work"]);
  await expect(page.getByText("Gate codes and site plan")).toHaveCount(0);
  await expectAxeClean(page);

  // ---- Staff answer: no Marketplace Vendor fits ----
  const answer = page.getByRole("form", { name: "Answer No Marketplace Vendor fits" });
  await answer.getByLabel("Reason (optional)").fill("No Marketplace fountain specialist serves 33913 yet.");
  await answer.getByRole("button", { name: "No Marketplace Vendor fits" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Answered: No Marketplace Vendor fits. The Manager sees it on the Bid Request.",
  );
  await expectAxeClean(page);

  // ---- The Manager reads the answer, and the views as Mercurius activity ----
  await page.goto(address("app", `/associations/${associationId}/bid-requests/${bidRequestId}`));
  await expect(referrals).toContainText("No Marketplace Vendor fits, Mercurius answered on");
  await expect(referrals).toContainText("No Marketplace fountain specialist serves 33913 yet.");
  await page.goto(address("app", `/associations/${associationId}/mercurius-activity`));
  await expect(page.getByText(`Viewed the Referral Request on ${title}`).first()).toBeVisible();
  await expect(
    page.getByText(`Answered the Referral Request on ${title}: No Marketplace Vendor fits`),
  ).toBeVisible();
  await expectAxeClean(page);
});

/** The login an address belongs to. */
async function managerId(email: string): Promise<string | undefined> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string }>`select id from people.login_for_email(${email})`.execute(tx);
    return rows[0]?.id;
  });
}
