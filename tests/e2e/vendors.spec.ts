import { randomUUID } from "node:crypto";

import { test } from "@playwright/test";

import { formatCalendarDate } from "@/lib/format";
import { addDays, localDate } from "@/server/clock/calendar";
import { addStaffLogin } from "@/server/staff-console/logins";
import { PASSWORD, uniqueEmail } from "../integration/support";
import { firstStaffSignIn } from "./staff";
import { expect, expectAxeClean } from "./workspace";

/**
 * Ticket 35: staff publish a Referral Terms version, add a Vendor record, record
 * its acceptance and correct it with a new entry and a reason (D-104, D-112).
 * Demo Vendors stay out of the list (D-152). Axe on each screen.
 */

test.describe.configure({ timeout: 300_000 });

const EASTERN = "America/New_York";
const today = localDate(addDays(new Date(), 0, EASTERN), EASTERN);
const pdf = (text: string) => ({
  name: "terms.pdf",
  mimeType: "application/pdf",
  buffer: Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`),
});

test("staff keep a Vendor record and its Referral Terms acceptance, corrected by a new entry", async ({ page }) => {
  const staffEmail = uniqueEmail("e2e-vendors-staff", "mercuriusmarketplace.com");
  await addStaffLogin({ name: "Robin Staff", email: staffEmail, password: PASSWORD });
  await firstStaffSignIn(page, staffEmail);
  const nav = page.getByRole("navigation", { name: "Staff Console" });
  // Next's route announcer is an alert too, so a form's problem is looked for in main.
  const main = page.getByRole("main");
  const suffix = randomUUID().slice(0, 6);

  // ---- Publish a Referral Terms version ----
  const label = `E2E Referral Terms ${suffix}`;
  await nav.getByRole("link", { name: "Referral Terms" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Referral Terms" })).toBeVisible();
  await expect(page.getByText("Demonstration terms")).toHaveCount(0);
  await expectAxeClean(page);

  await page.getByLabel("Label").fill(label);
  await page.getByLabel("Referral Fee rate (%)").fill("6.5");
  await page.getByLabel("Terms document").setInputFiles(pdf(label));
  await page.getByRole("button", { name: "Publish the Referral Terms" }).click();
  await expect(main.getByRole("alert")).toHaveText("Tick the box to confirm. A published version can't be changed.");
  await page.getByLabel("Terms document").setInputFiles(pdf(label));
  await page.getByLabel("Publish this version").check();
  await page.getByRole("button", { name: "Publish the Referral Terms" }).click();
  await expect(page.getByRole("status")).toHaveText("Referral Terms published.");
  const version = page.getByRole("row", { name: new RegExp(label) });
  await expect(version).toContainText("In effect");
  await expect(version).toContainText("6.5%");
  await expectAxeClean(page);

  // ---- Add a Vendor ----
  const businessName = `Coquina Grounds ${suffix}`;
  await nav.getByRole("link", { name: "Vendors" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Vendors" })).toBeVisible();
  // Demo Vendors are never listed (D-152).
  await expect(page.getByText("Palmetto Edge Landscaping Inc.")).toHaveCount(0);
  await expect(page.getByText("DEMO-0001")).toHaveCount(0);
  await expectAxeClean(page);

  await page.getByRole("link", { name: "Add a Vendor" }).click();
  await page.getByLabel("Marketplace ID").fill("DEMO-0042");
  await page.getByRole("button", { name: "Add the Vendor" }).click();
  await expect(main.getByRole("alert")).toHaveText("Check the details below.");
  await expect(page.getByText("DEMO- IDs are kept for demo Vendors.")).toBeVisible();
  await expectAxeClean(page);

  await page.getByLabel("Marketplace ID").fill(`MP-E2E-${suffix}`);
  await page.getByLabel("Business name").fill(businessName);
  await page.getByLabel("Contact's name").fill("Jo Alvarez");
  await page.getByLabel("E-mail address").fill(`jo-${suffix}@coquina.example.com`);
  await page.getByLabel("Telephone").fill("(239) 555-0199");
  await page.getByLabel("Services").fill("Landscape maintenance and irrigation");
  await page.getByRole("button", { name: "Add the Vendor" }).click();
  await expect(page.getByRole("heading", { level: 1, name: businessName })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Vendor added.");
  await expect(page.getByText(`Hasn't accepted ${label}, which is in effect.`)).toBeVisible();
  await expectAxeClean(page);

  // ---- Record its acceptance ----
  const record = page.getByRole("form", { name: "Record an acceptance" });
  await record.getByLabel("Referral Terms version").selectOption({ label });
  await record.getByLabel("Date accepted").fill(today);
  await record.getByLabel("Signer's name").fill("Jo Alvarez");
  await record.getByLabel("Signer's title").fill("Owner");
  await record.getByLabel("How the Vendor accepted").selectOption({ label: "Signed copy returned" });
  await record.getByLabel("Signed copy").setInputFiles(pdf("signed"));
  await record.getByRole("button", { name: "Record the acceptance" }).click();
  await expect(page.getByRole("status")).toHaveText("Acceptance recorded.");
  await expect(page.getByText(`Accepted ${label} on ${formatCalendarDate(today)}.`)).toBeVisible();
  await expect(page.getByText("Signed by Jo Alvarez, Owner. Signed copy returned.")).toBeVisible();
  await expectAxeClean(page);

  // ---- Correct it: a new entry with a reason; the mistaken one stays ----
  await page.getByText("Correct this entry").click();
  const correct = page.getByRole("form", { name: "Correct this acceptance" });
  await correct.getByLabel("Signer's title").fill("President");
  await correct.getByRole("button", { name: "Record the correction" }).click();
  await expect(correct.getByText("Say what was wrong with the entry.")).toBeVisible();
  await expectAxeClean(page);
  await correct.getByLabel("Signer's title").fill("President");
  await correct.getByLabel("Reason for the correction").fill("Jo signed as President, not Owner.");
  await correct.getByRole("button", { name: "Record the correction" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Correction recorded. The entry it replaces is kept, marked corrected.",
  );
  await expect(page.getByText("Signed by Jo Alvarez, President. Signed copy returned.")).toBeVisible();
  await expect(page.getByText("Signed by Jo Alvarez, Owner. Signed copy returned.")).toBeVisible();
  await expect(page.getByText("(corrected: replaced by a later entry)")).toBeVisible();
  await expect(page.getByText(/Jo signed as President, not Owner\./)).toBeVisible();
  await expectAxeClean(page);

  // ---- The list shows it, accepted ----
  await nav.getByRole("link", { name: "Vendors" }).click();
  const row = page.getByRole("row", { name: new RegExp(businessName) });
  await expect(row).toContainText(`MP-E2E-${suffix}`);
  await expect(row).toContainText(`Accepted ${label} on ${formatCalendarDate(today)}`);
});
