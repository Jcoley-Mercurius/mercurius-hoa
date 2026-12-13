import { test, type Page } from "@playwright/test";
import { sql } from "kysely";

import { createAssociation, editAssociationRecord, launchSite, recordBudget } from "@/server/associations/commands";
import { recordBid, type BidForm } from "@/server/bid-requests/bids";
import { closeBidding } from "@/server/bid-requests/closing";
import { addCandidate, openBidRequest } from "@/server/bid-requests/commands";
import { addDays, localDate } from "@/server/clock/calendar";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { inviteOwner } from "@/server/owner-area/invitations";
import { inviteManager } from "@/server/people/invitations";
import { applyRosterUpload } from "@/server/roster/commands";
import { getRoster } from "@/server/roster/queries";
import { ROSTER_TEMPLATE } from "@/server/roster/roster-csv";
import { formatCalendarDate } from "@/lib/format";
import { PASSWORD, STAFF, uniqueEmail, uniqueSubdomain, upload } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket #154: a condominium's Bid Request shows the 5% figure with the
 * § 718.3026(2) exceptions (D-263). With bidding closed, the Manager Publishes
 * the Bid List, and with it a Bid Summary of each Bid over $500 (D-261, D-278).
 * A Unit Owner reads both in the Owner Area: every Bid on the Bid List, a Bid
 * Summary for the $500.01 Bid and none for the $500.00 one (B10), and never the
 * Vendor's contact details. The server runs on the real clock, so dates are set
 * from today.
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
const PARCEL = "99-47-24-01-00200.0101";

test("a condominium publishes Bid Summaries of its Bids over $500 with the Bid List", async ({ page, browser }) => {
  const { associationId, subdomain, manager, bidRequestId, adaId } = await closedPoolDeckBidding(page);
  const received = formatCalendarDate(day(0));

  // ---- The 5% figure, with the exceptions as help ----
  await page.goto(address("app", `/associations/${associationId}/bid-requests/${bidRequestId}`));
  await expect(page.locator("main")).toContainText(
    `5% of the fiscal year ${day(0).slice(0, 4)} budget, including reserves ($720,000), is $36,000.`,
  );
  await expect(page.locator("main")).toContainText("(§ 718.3026(2))");

  // ---- Publish: the form says which Bids get a Bid Summary ----
  const bidList = page.getByRole("region", { name: "Bid List" });
  const publish = bidList.getByRole("form", { name: "Publish the Bid List" });
  await expect(publish).toContainText(
    "A Bid Summary of each Bid over $500 is published with it, for Bayside Pool Care, Coastal Decks Inc.",
  );
  await expectAxeClean(page);
  await publish.getByLabel("Authorising director").fill("Ruth Alvarez");
  await publish.getByRole("button", { name: "Publish version 1" }).click();
  await expect(bidList).toContainText(/Published .+ by Sam Mangrove, authorised by Ruth Alvarez, with its Bid Summaries\./);

  // ---- Ada reads the Bid List and its Bid Summaries ----
  const owner = await signedInOwner(await (await browser.newContext()).newPage(), { associationId, subdomain, manager, adaId });
  await owner.goto(address(subdomain, "/owner-area/bid-lists"));
  const article = owner.getByRole("article", { name: "Pool deck resurfacing" });
  await expect(article.getByRole("table").getByRole("row")).toHaveText([
    /^VendorAmountReceived$/,
    `Anchor Handyman$500 one-time${received}`,
    `Bayside Pool Care$500.01 one-time${received}`,
    `Coastal Decks Inc.$1,200 per month${received}`,
  ]);
  const summaries = article.getByRole("region", { name: "Bid Summaries" });
  await expect(summaries.getByRole("listitem")).toHaveCount(2);
  const bayside = summaries.getByRole("listitem").filter({ hasText: "Bayside Pool Care" });
  await expect(bayside).toContainText("Included" + "Pressure washing");
  await expect(bayside).toContainText("Excluded" + "Crack repair");
  const coastal = summaries.getByRole("listitem").filter({ hasText: "Coastal Decks Inc." });
  await expect(coastal).toContainText("Annual equivalent" + "$14,400");
  await expect(coastal).toContainText("Term" + "12 months");
  await expect(summaries).not.toContainText("Anchor Handyman");
  await expect(owner.locator("body")).not.toContainText("vendor.example");
  await expect(owner.locator("body")).not.toContainText("Ruth Alvarez");
  await expectAxeClean(owner);
});

/**
 * A launched condominium with Ada on its Roster, a $720,000 budget and the pool
 * deck Bid Request closed today, three Vendors having bid; its Manager is signed
 * in on `page`.
 */
async function closedPoolDeckBidding(page: Page) {
  const subdomain = uniqueSubdomain("e2e");
  const { associationId } = await run(createAssociation, STAFF, {
    legalName: "Mangrove Point Condominium Association, Inc.",
    county: "Collier",
    subdomain,
    demo: false,
    governingChapter: "718",
  });
  const email = uniqueEmail("e2e");
  await run(inviteManager, STAFF, { associationId, email });
  const link = mailer.linksTo(email).find((url) => url.includes("/invitation/"))!;
  await acceptAndEnrol(page, link, "Sam Mangrove");
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));
  const manager: Actor = { kind: "manager", id: (await loginId(email))!, name: "Sam Mangrove" };
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Mangrove Point", firmName: "Gulfside Management", firmPhone: "(239) 555-0123" },
  });
  await run(recordBudget, manager, { associationId, fiscalYear: Number(day(0).slice(0, 4)), amountCents: 720_000_00 });
  const roster = [ROSTER_TEMPLATE.trim(), [PARCEL, "101 Mangrove Way", "Ada Lovelace", "101 Mangrove Way", ...Array(6).fill("")].join(",")];
  await run(applyRosterUpload, manager, { associationId, csv: roster.join("\r\n") });
  await run(launchSite, manager, { associationId, authorisingDirector: "Avery Director" });
  const adaId = (await getRoster(database, associationId)).owners.find((o) => o.name === "Ada Lovelace")!.id;

  const { bidRequestId, scopeLineIds } = await run(openBidRequest, manager, {
    associationId,
    title: "Pool deck resurfacing",
    scope: "Repair and reseal the pool deck.",
    scopeLines: ["Pressure washing", "Crack repair", "Sealing"],
    bidDueOn: day(-1),
    competitiveBidsRequired: "yes",
  });
  const [washing, cracks, sealing] = scopeLineIds as [string, string, string];
  const bid = async (candidateId: string, form: Partial<BidForm>) =>
    run(recordBid, manager, {
      associationId,
      bidRequestId,
      candidateId,
      uploadId: await upload(files, associationId, pdf(`${candidateId}-${form.amountCents}`), "application/pdf"),
      receivedOn: day(0),
      channel: "email",
      amountCents: 500_00,
      priceBasis: "one_time",
      thirtyDayCancellation: "not_stated",
      generalLiability: "on_file",
      workersComp: "on_file",
      scopeLines: [],
      ...form,
    });
  const add = async (businessName: string, slug: string) =>
    (
      await run(addCandidate, manager, {
        associationId,
        bidRequestId,
        source: "manager",
        businessName,
        email: `bids@${slug}.vendor.example`,
      })
    ).candidateId;
  await bid(await add("Anchor Handyman", "anchor"), { amountCents: 500_00 });
  await bid(await add("Bayside Pool Care", "bayside"), {
    amountCents: 500_01,
    scopeLines: [
      { scopeLineId: washing, mark: "included" },
      { scopeLineId: cracks, mark: "excluded" },
    ],
  });
  await bid(await add("Coastal Decks Inc.", "coastal"), {
    amountCents: 1_200_00,
    priceBasis: "per_month",
    termMonths: 12,
    scopeLines: [washing, cracks, sealing].map((scopeLineId) => ({ scopeLineId, mark: "included" as const })),
  });
  await run(closeBidding, manager, { associationId, bidRequestId, closedOn: day(0), authorisingDirector: "Ruth Alvarez" });
  return { associationId, subdomain, manager, bidRequestId, adaId };
}

/** Ada, invited by the Manager, accepts in her own browser and signs in on the Association's address. */
async function signedInOwner(
  owner: Page,
  { associationId, subdomain, manager, adaId }: { associationId: string; subdomain: string; manager: Actor; adaId: string },
): Promise<Page> {
  const email = uniqueEmail("ada", "example.com");
  await run(inviteOwner, manager, { associationId, person: { ownerId: adaId }, email });
  await owner.goto(mailer.linksTo(email).find((url) => url.includes("/invitation/"))!);
  await owner.getByRole("checkbox", { name: /^I own Unit/ }).check();
  await owner.getByLabel("Choose a password").fill(PASSWORD);
  await owner.getByRole("button", { name: "Accept and set up my login" }).click();
  await expect(owner).toHaveURL(address(subdomain, "/sign-in?accepted=1"));
  await owner.getByLabel("E-mail address").fill(email);
  await owner.getByLabel("Password").fill(PASSWORD);
  await owner.getByRole("button", { name: "Sign in" }).click();
  await expect(owner).toHaveURL(address(subdomain, "/owner-area"));
  return owner;
}

/** The login an address belongs to. */
async function loginId(email: string): Promise<string | undefined> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string }>`select id from people.login_for_email(${email})`.execute(tx);
    return rows[0]?.id;
  });
}
