import { test, type Page } from "@playwright/test";
import { sql } from "kysely";

import { createAssociation, recordBudget } from "@/server/associations/commands";
import { fiscalYearOf } from "@/server/associations/fiscal-year";
import { addDays, localDate } from "@/server/clock/calendar";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import { inviteManager } from "@/server/people/invitations";
import { STAFF, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 07: a Manager opens a Bid Request with Scope Lines, edits the lines,
 * adds Candidates with their source, sets an outcome and marks one Not considered
 * (D-021, D-042, D-043, D-051, D-110), with axe on each Bid Request screen. The
 * server runs on the real clock, so dates are set from today.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });
const EASTERN = "America/New_York";

/** A day from today in US Eastern, YYYY-MM-DD. */
const day = (days: number) => localDate(addDays(new Date(), days, EASTERN), EASTERN);

test("a Manager opens a Bid Request, edits its Scope Lines and gathers Candidates", async ({ page }) => {
  const { fiscalYear } = await associationWithBudget(page);

  // ---- The list, empty, with the 10% figure beside the question ----
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Bid Requests" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Bid Requests" })).toBeVisible();
  await expect(page.getByText("No Bid Requests yet.")).toBeVisible();
  const open = page.getByRole("region", { name: "Open a Bid Request" });
  const question = open.getByRole("group", { name: "Competitive Bids required?" });
  await expect(question).toContainText(
    `10% of the fiscal year ${fiscalYear} budget, including reserves ($412,000), is $41,200.`,
  );
  await expectAxeClean(page);

  // ---- A problem keeps what was typed ----
  await open.getByLabel("Title").fill("Common-area landscape maintenance");
  await open.getByLabel("Scope", { exact: true }).fill("Mowing, trimming and mulch of all common areas.");
  await open.getByLabel("Scope Lines").fill("Mowing, edging, blowing\nAnnual mulch\n\nPalm trimming (2×/yr)");
  await open.getByLabel("Bids due").fill(day(14));
  await open.getByRole("button", { name: "Open Bid Request" }).click();
  await expect(open.getByRole("alert")).toHaveText("Answer “Competitive Bids required?”: yes, no or unsure.");
  await expect(open.getByLabel("Title")).toHaveValue("Common-area landscape maintenance");

  // ---- Opened ----
  await open.getByLabel("Incumbent's contract ends (optional)").fill(day(60));
  await question.getByLabel("Yes").check();
  await open.getByRole("button", { name: "Open Bid Request" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Common-area landscape maintenance" })).toBeVisible();
  await expect(page.getByText(/^Open, opened /)).toBeVisible();
  const details = page.getByRole("region", { name: "Details" });
  await expect(details).toContainText("Competitive Bids required?Yes");
  await expect(details).toContainText("$41,200");
  const scopeLines = page.getByRole("list", { name: "Scope Lines" }).getByRole("listitem");
  await expect(scopeLines).toHaveText([/^1\. Mowing, edging, blowing/, /^2\. Annual mulch/, /^3\. Palm trimming \(2×\/yr\)/]);
  await expectAxeClean(page);

  // ---- Scope Lines while Open ----
  const scope = page.getByRole("region", { name: "Scope Lines" });
  await scope.getByRole("form", { name: "Add a Scope Line" }).getByLabel("Scope Line").fill("Debris removal");
  await scope.getByRole("button", { name: "Add Scope Line" }).click();
  await expect(scopeLines).toHaveCount(4);
  await scope.getByRole("button", { name: "Move up: Palm trimming (2×/yr)" }).click();
  await expect(scopeLines.nth(1)).toContainText("2. Palm trimming (2×/yr)");
  await scope.getByRole("button", { name: "Remove: Mowing, edging, blowing" }).click();
  await expect(scopeLines).toHaveCount(3);
  await scopeLines.nth(1).getByText("Reword").click();
  await scopeLines.nth(1).getByLabel("Scope Line 2").fill("Annual mulch of all beds");
  await scopeLines.nth(1).getByRole("button", { name: "Save Scope Line" }).click();
  await expect(scopeLines).toHaveText([
    /^1\. Palm trimming \(2×\/yr\)/,
    /^2\. Annual mulch of all beds/,
    /^3\. Debris removal/,
  ]);

  // ---- Candidates, each with its source ----
  const candidates = page.getByRole("region", { name: "Candidates" });
  const add = candidates.getByRole("form", { name: "Add a Candidate" });
  await add.getByLabel("Business name").fill("Caloosa Turf & Tree Co.");
  await add.getByLabel("E-mail address (optional)").fill("estimates@caloosaturf.example.com");
  await add.getByRole("button", { name: "Add Candidate" }).click();
  const listed = candidates.getByRole("list", { name: "Candidates" }).getByRole("listitem");
  await expect(listed).toHaveCount(1);
  await add.getByLabel("The Incumbent, doing the work now").check();
  await add.getByLabel("Business name").fill("Gulfline Grounds LLC");
  await add.getByRole("button", { name: "Add Candidate" }).click();
  await expect(listed).toHaveCount(2);
  await add.getByLabel("Business name").fill("Big Cypress Grounds");
  await add.getByRole("button", { name: "Add Candidate" }).click();
  await expect(listed).toHaveCount(3);
  await expect(listed.nth(0)).toContainText("Caloosa Turf & Tree Co.Added by the Manager");
  await expect(listed.nth(1)).toContainText("Gulfline Grounds LLCIncumbent");
  await expect(listed.nth(2)).toContainText("Big Cypress GroundsAdded by the Manager");

  // A second Incumbent is refused, keeping what was typed.
  await add.getByLabel("The Incumbent, doing the work now").check();
  await add.getByLabel("Business name").fill("Other Grounds");
  await add.getByRole("button", { name: "Add Candidate" }).click();
  await expect(add.getByRole("alert")).toHaveText("Gulfline Grounds LLC is already the Incumbent on this Bid Request.");
  await expect(add.getByLabel("The Incumbent, doing the work now")).toBeChecked();

  // ---- Outcome and Not considered ----
  const bigCypress = listed.nth(2);
  await expect(bigCypress).toContainText("Outcome: Awaiting");
  await bigCypress.getByLabel("Outcome for Big Cypress Grounds").selectOption("declined");
  await bigCypress.getByRole("button", { name: "Save outcome for Big Cypress Grounds" }).click();
  await expect(bigCypress).toContainText("Outcome: Declined");
  await expect(bigCypress.getByLabel("Outcome for Big Cypress Grounds")).toHaveValue("declined");

  const caloosa = listed.nth(0);
  await caloosa.locator("summary", { hasText: "Mark Not considered" }).click();
  await caloosa.getByRole("button", { name: "Mark Not considered for Caloosa Turf & Tree Co." }).click();
  await expect(caloosa.getByRole("alert")).toHaveText("Give the reason Caloosa Turf & Tree Co. is not considered.");
  await caloosa.getByLabel("Reason").fill("Not licensed in Lee County");
  await caloosa.getByRole("button", { name: "Mark Not considered for Caloosa Turf & Tree Co." }).click();
  await expect(caloosa).toContainText("Not considered: Not licensed in Lee County");
  await expect(caloosa).toContainText("Left out of the Bid Comparison and the Bid List.");

  // ---- The page with its edit forms open, for axe ----
  await details.locator("summary", { hasText: "Edit details" }).click();
  await expect(details.getByRole("group", { name: "Competitive Bids required?" }).getByLabel("Yes")).toBeChecked();
  await expect(details.getByLabel("Incumbent's contract ends (optional)")).toHaveValue(day(60));
  await scopeLines.nth(0).getByText("Reword").click();
  await bigCypress.locator("summary", { hasText: "Mark Not considered" }).click();
  await expectAxeClean(page);

  // ---- Back on the list ----
  await page.getByRole("link", { name: "All Bid Requests" }).click();
  const row = page.getByRole("row", { name: /Common-area landscape maintenance/ });
  await expect(row).toContainText("3");
  await expect(row).toContainText("Open");
  await expectAxeClean(page);
});

/** A new Association with this fiscal year's budget, its Manager signed in. */
async function associationWithBudget(page: Page) {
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
  const fiscalYear = fiscalYearOf(new Date(), 1, EASTERN);
  await run(recordBudget, manager, { associationId, fiscalYear, amountCents: 412_000_00 });
  return { associationId, fiscalYear };
}

/** The login an address belongs to. */
async function managerId(email: string): Promise<string | undefined> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string }>`select id from people.login_for_email(${email})`.execute(tx);
    return rows[0]?.id;
  });
}
