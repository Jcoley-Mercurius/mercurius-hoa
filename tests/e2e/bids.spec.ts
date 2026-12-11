import { readFile } from "node:fs/promises";

import { test, type Page } from "@playwright/test";
import { sql } from "kysely";

import { createAssociation } from "@/server/associations/commands";
import { addCandidate, openBidRequest } from "@/server/bid-requests/commands";
import { addDays, localDate } from "@/server/clock/calendar";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import { inviteManager } from "@/server/people/invitations";
import { CALOOSA_BID, CALOOSA_INCLUDED } from "@/seed/demo-kit";
import { LANDSCAPE_BID_REQUEST, LANDSCAPE_SCOPE_DOCUMENT } from "@/seed/heron-reach";
import { STAFF, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 08, the demo run sheet's step 3: a Manager records Caloosa's e-mailed
 * Bid on the one D-052 form with its original PDF from the demo kit (D-156),
 * then a revised price as version 2, keeping both; attaches a scope document;
 * and the files are served with no-sniff and download-forcing headers. axe runs
 * on the Bid form. The server runs on the real clock, so dates are set from today.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });
const EASTERN = "America/New_York";

/** A day from today in US Eastern, YYYY-MM-DD. */
const day = (days: number) => localDate(addDays(new Date(), days, EASTERN), EASTERN);

test("a Manager records Caloosa's e-mailed Bid with its file, then a revised version", async ({ page }) => {
  const { associationId, bidRequestId } = await landscapeBidRequest(page);
  await page.goto(address("app", `/associations/${associationId}/bid-requests/${bidRequestId}`));

  // ---- A scope document, through the same upload path ----
  const documents = page.getByRole("region", { name: "Scope documents" });
  await expect(documents).toContainText("No scope documents attached.");
  const attach = documents.getByRole("form", { name: "Attach a scope document" });
  await attach.getByLabel("Document title").fill(LANDSCAPE_SCOPE_DOCUMENT.title);
  await attach.getByLabel("Document", { exact: true }).setInputFiles({
    name: "scope.pdf",
    mimeType: "application/pdf",
    buffer: await readFile(LANDSCAPE_SCOPE_DOCUMENT.file),
  });
  await attach.getByRole("button", { name: "Attach document" }).click();
  await expect(documents.getByRole("link", { name: LANDSCAPE_SCOPE_DOCUMENT.title })).toBeVisible();

  // ---- To Caloosa's Bid form ----
  const candidates = page.getByRole("region", { name: "Candidates" });
  await candidates.getByRole("link", { name: "Record a Bid from Caloosa Turf & Tree Co." }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Bid from Caloosa Turf & Tree Co." })).toBeVisible();
  await expect(page.getByText("No Bid recorded yet.")).toBeVisible();
  const form = page.getByRole("form", { name: "Record the Bid" });
  await expectAxeClean(page);

  // ---- A problem keeps what was typed; the file is chosen again ----
  await form.getByLabel("Date received").fill(day(0));
  await form.getByLabel("Amount (dollars)").fill(CALOOSA_BID.amount);
  await form.getByRole("group", { name: "Price basis" }).getByLabel(CALOOSA_BID.priceBasis).check();
  await expect(page.getByTestId("annual-equivalent")).toHaveText("$61,500");
  await form.getByRole("button", { name: "Record Bid" }).click();
  await expect(form.getByRole("alert")).toHaveText("Attach the original file of Caloosa Turf & Tree Co.'s Bid.");
  await expect(form.getByLabel("Amount (dollars)")).toHaveValue(CALOOSA_BID.amount);
  await expect(form.getByRole("group", { name: "Price basis" }).getByLabel(CALOOSA_BID.priceBasis)).toBeChecked();

  // ---- Recorded, as the kit's PDF says ----
  await form.getByLabel("Original file").setInputFiles({
    name: CALOOSA_BID.fileName,
    mimeType: "application/pdf",
    buffer: await readFile(CALOOSA_BID.file),
  });
  await form.getByLabel("Term offered, in months (optional)").fill(String(CALOOSA_BID.termMonths));
  await form.getByRole("group", { name: "May the Board cancel on 30 days' notice?" }).getByLabel(CALOOSA_BID.thirtyDayCancellation).check();
  await form.getByRole("group", { name: "General liability" }).getByLabel(CALOOSA_BID.generalLiability).check();
  await form.getByRole("group", { name: "Workers' compensation" }).getByLabel(CALOOSA_BID.workersComp).check();
  for (const line of CALOOSA_INCLUDED) {
    await form.getByRole("group", { name: new RegExp(`^\\d\\. ${escape(line)}$`) }).getByLabel("Included").check();
  }
  await form.getByLabel("Price terms (optional)").fill(CALOOSA_BID.priceTerms);
  await form.getByRole("button", { name: "Record Bid" }).click();

  const versions = page.getByRole("list", { name: "Versions" }).getByRole("listitem");
  await expect(versions).toHaveCount(1);
  const first = versions.nth(0);
  await expect(first).toContainText("Version 1 (latest)");
  await expect(first).toContainText("Amount$61,500 per year");
  await expect(first).toContainText("Annual equivalent$61,500");
  await expect(first).toContainText("Term offered12 months");
  // The e-mail doesn't mention debris removal: Not stated, never read as excluded.
  await expect(first.getByRole("row", { name: /Debris removal/ })).toContainText("Not stated");
  await expect(first.getByRole("row", { name: /Shrub and hedge trimming/ })).toContainText("Included");

  // ---- The original file is served as a PDF, never sniffed ----
  const href = await first.getByRole("link", { name: "Version 1 as received (PDF)" }).getAttribute("href");
  // Fetched by the signed-in page itself, as a click would.
  const served = await page.evaluate(async (url) => {
    const response = await fetch(url);
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers.entries()),
      bytes: [...new Uint8Array(await response.arrayBuffer())],
    };
  }, href!);
  expect(served.status).toBe(200);
  expect(served.headers["content-type"]).toBe("application/pdf");
  expect(served.headers["x-content-type-options"]).toBe("nosniff");
  expect(served.headers["content-disposition"]).toBe("inline");
  expect(served.headers["cache-control"]).toBe("private, no-store");
  expect(Buffer.from(served.bytes).equals(await readFile(CALOOSA_BID.file))).toBe(true);

  // ---- A revised price: version 2, starting from version 1's answers ----
  const revise = page.getByRole("form", { name: "Record version 2" });
  await expect(revise.getByLabel("Amount (dollars)")).toHaveValue("61500");
  await expect(revise.getByRole("group", { name: /^8\. Debris removal$/ }).getByLabel("Not stated")).toBeChecked();
  await expect(revise.getByRole("group", { name: /^7\. Annual mulch$/ }).getByLabel("Included")).toBeChecked();
  await revise.getByLabel("Why there's a new version").fill("Revised price after the walk-through");
  await revise.getByLabel("Date received").fill(day(0));
  await revise.getByLabel("Amount (dollars)").fill("5,000");
  await revise.getByRole("group", { name: "Price basis" }).getByLabel("Per month").check();
  await expect(page.getByTestId("annual-equivalent")).toHaveText("$60,000");
  await expectAxeClean(page);
  await revise.getByRole("button", { name: "Record version 2" }).click();

  await expect(versions).toHaveCount(2);
  await expect(versions.nth(0)).toContainText("Version 2 (latest)");
  await expect(versions.nth(0)).toContainText("Why a new version: Revised price after the walk-through");
  await expect(versions.nth(0)).toContainText("Annual equivalent$60,000");
  // Received the same day as version 1, so flagged, and both kept.
  await expect(versions.nth(0)).toContainText("Possible duplicate: received the same day as version 1.");
  await expect(versions.nth(1)).toContainText("Annual equivalent$61,500");
  // No new file was chosen, so version 2 keeps version 1's.
  expect(await versions.nth(0).getByRole("link", { name: "Version 2 as received (PDF)" }).getAttribute("href")).toBe(href);
  await expectAxeClean(page);

  // ---- Back on the Bid Request: Bid received, with the latest version ----
  await page.getByRole("link", { name: "Common-area landscape maintenance, 2027" }).click();
  const caloosa = page.getByRole("region", { name: "Candidates" }).getByRole("listitem").filter({ hasText: "Caloosa" });
  await expect(caloosa).toContainText("Outcome: Bid received");
  await expect(caloosa).toContainText("Bid: $5,000 per month (annual equivalent $60,000)");
  await expect(caloosa).toContainText("version 2 of 2");
  await expectAxeClean(page);
});

/** Escapes a Scope Line for a regular expression. */
function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A new Association with the landscape Bid Request and its Candidates, its Manager signed in. */
async function landscapeBidRequest(page: Page) {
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
  const manager = { kind: "manager" as const, id: (await managerId(email))!, name: "Sam Egret" };
  const { bidRequestId } = await run(openBidRequest, manager, {
    associationId,
    title: "Common-area landscape maintenance, 2027",
    scope: LANDSCAPE_BID_REQUEST.scope,
    scopeLines: [...LANDSCAPE_BID_REQUEST.scopeLines],
    bidDueOn: day(14),
    competitiveBidsRequired: "yes",
  });
  for (const businessName of ["Caloosa Turf & Tree Co.", "Gulfline Grounds LLC"]) {
    await run(addCandidate, manager, { associationId, bidRequestId, source: "manager", businessName });
  }
  return { associationId, bidRequestId };
}

/** The login an address belongs to. */
async function managerId(email: string): Promise<string | undefined> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string }>`select id from people.login_for_email(${email})`.execute(tx);
    return rows[0]?.id;
  });
}
