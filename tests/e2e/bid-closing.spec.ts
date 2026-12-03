import { test, type Page } from "@playwright/test";
import { sql } from "kysely";

import { createAssociation } from "@/server/associations/commands";
import { recordBid } from "@/server/bid-requests/bids";
import { addCandidate, openBidRequest, setCandidateOutcome } from "@/server/bid-requests/commands";
import { addDays, localDate } from "@/server/clock/calendar";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { inviteManager } from "@/server/people/invitations";
import { formatCalendarDate } from "@/lib/format";
import { LANDSCAPE_BID_REQUEST } from "@/seed/heron-reach";
import { STAFF, uniqueEmail, uniqueSubdomain, upload } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 10, the demo run sheet's step 5: with the due date passed, the Manager
 * is prompted to close bidding, closes it with the typed authorising director,
 * and finds the Bid List ready, not yet published, with the declined and
 * no-response Candidates left off. The page no longer offers to add Candidates
 * or Bids. Reopening, with a reason, is recorded in the history. axe runs on the
 * page before and after closing. The server runs on the real clock, so dates are
 * set from today.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock: systemClock, mailer, files });
const EASTERN = "America/New_York";

/** A day from today in US Eastern, YYYY-MM-DD. */
const day = (days: number) => localDate(addDays(new Date(), days, EASTERN), EASTERN);
const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

test("a Manager closes bidding after the due date, finds the Bid List ready, then reopens with a reason", async ({ page }) => {
  const { associationId, bidRequestId } = await landscapePastDue(page);
  await page.goto(address("app", `/associations/${associationId}/bid-requests/${bidRequestId}`));

  // ---- Prompted, because the due date has passed ----
  const bidding = page.getByRole("region", { name: "Bidding", exact: true });
  await expect(bidding).toContainText(
    `Bids were due on ${formatCalendarDate(day(-1))}. Close bidding once you have every Bid you expect.`,
  );
  await expect(page.getByRole("region", { name: "Bid List" })).toHaveCount(0);
  await expectAxeClean(page);

  // ---- Close, with today's date and the typed authorising director ----
  const close = bidding.getByRole("form", { name: "Close bidding" });
  await expect(close.getByLabel("Close date")).toHaveValue(day(0));
  await close.getByRole("button", { name: "Close bidding" }).click();
  await expect(close.getByRole("alert")).toContainText("The authorising director is required.");
  await close.getByLabel("Authorising director").fill("Ruth Alvarez");
  await close.getByRole("button", { name: "Close bidding" }).click();

  await expect(bidding).toContainText(`Bidding closed on ${formatCalendarDate(day(0))}, authorised by Ruth Alvarez.`);
  await expect(page.getByText("Bidding closed", { exact: true }).first()).toBeVisible();

  // ---- The Bid List: alphabetical, declined and no response left off ----
  const bidList = page.getByRole("region", { name: "Bid List" });
  await expect(bidList).toContainText("Ready, not yet published.");
  const rows = bidList.getByRole("table").getByRole("row");
  await expect(rows).toHaveText([
    /^VendorAmountReceived$/,
    `Caloosa Turf & Tree Co.$4,550 per month${formatCalendarDate(day(0))}`,
    `Gulfline Grounds LLC$58,800 per year${formatCalendarDate(day(0))}`,
  ]);

  // ---- Locked: no new Candidates or Bids; awaiting became no response ----
  const candidates = page.getByRole("region", { name: "Candidates" });
  await expect(candidates.getByRole("heading", { name: "Add a Candidate" })).toHaveCount(0);
  await expect(candidates.getByRole("link", { name: "Big Cypress Grounds: no Bid recorded" })).toBeVisible();
  await expect(candidates).toContainText("Outcome: No response");
  await expect(page.getByRole("region", { name: "Scope Lines" })).toContainText("Locked when bidding closed.");
  await expectAxeClean(page);

  // ---- Reopen, with a reason: recorded, and the Bid List stays ----
  await bidding.locator("summary", { hasText: "Reopen bidding" }).click();
  const reopen = bidding.getByRole("form", { name: "Reopen bidding" });
  await reopen.getByLabel("Reason for reopening").fill("Big Cypress Grounds' Bid arrived by post before the close");
  await reopen.getByRole("button", { name: "Reopen bidding" }).click();

  await expect(page.getByText("Open", { exact: true }).first()).toBeVisible();
  const history = bidding.getByRole("list", { name: "Bidding history" }).getByRole("listitem");
  await expect(history).toHaveCount(2);
  await expect(history.nth(1)).toContainText("Bidding reopened");
  await expect(history.nth(1)).toContainText("Big Cypress Grounds' Bid arrived by post before the close");
  await expect(bidList).toContainText("Bidding was reopened.");
  await expect(candidates.getByRole("heading", { name: "Add a Candidate" })).toBeVisible();
});

async function landscapePastDue(page: Page) {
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

  const { bidRequestId, scopeLineIds } = await run(openBidRequest, manager, {
    associationId,
    title: "Common-area landscape maintenance, 2027",
    scope: LANDSCAPE_BID_REQUEST.scope,
    scopeLines: [...LANDSCAPE_BID_REQUEST.scopeLines],
    bidDueOn: day(-1),
    competitiveBidsRequired: "yes",
  });
  const ids: Record<string, string> = {};
  for (const [businessName, source] of [
    ["Gulfline Grounds LLC", "incumbent"],
    ["Caloosa Turf & Tree Co.", "manager"],
    ["Sunrise Lawn Care", "manager"],
    ["Big Cypress Grounds", "manager"],
  ] as const) {
    ({ candidateId: ids[businessName] } = await run(addCandidate, manager, { associationId, bidRequestId, source, businessName }));
  }
  await run(setCandidateOutcome, manager, { associationId, bidRequestId, candidateId: ids["Sunrise Lawn Care"]!, outcome: "declined" });
  for (const [businessName, amountCents, priceBasis] of [
    ["Gulfline Grounds LLC", 58_800_00, "per_year"],
    ["Caloosa Turf & Tree Co.", 4_550_00, "per_month"],
  ] as const) {
    await run(recordBid, manager, {
      associationId,
      bidRequestId,
      candidateId: ids[businessName]!,
      uploadId: await upload(files, associationId, pdf(businessName), "application/pdf"),
      receivedOn: day(0),
      channel: "email",
      amountCents,
      priceBasis,
      thirtyDayCancellation: "yes",
      generalLiability: "on_file",
      workersComp: "on_file",
      scopeLines: scopeLineIds.map((scopeLineId) => ({ scopeLineId, mark: "included" as const })),
    });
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
