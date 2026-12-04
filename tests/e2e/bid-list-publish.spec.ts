import { test, type Page } from "@playwright/test";
import { sql } from "kysely";

import { createAssociation, editAssociationRecord, launchSite } from "@/server/associations/commands";
import { recordBid, type BidForm } from "@/server/bid-requests/bids";
import { closeBidding } from "@/server/bid-requests/closing";
import { addCandidate, openBidRequest } from "@/server/bid-requests/commands";
import { publishBidList } from "@/server/bid-requests/publish-bid-list";
import { getBidRequest } from "@/server/bid-requests/queries";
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
import { LANDSCAPE_BID_REQUEST } from "@/seed/heron-reach";
import { PASSWORD, STAFF, uniqueEmail, uniqueSubdomain, upload } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 16, the demo run sheet's step 8: with bidding closed, the Manager finds
 * the Bid List flagged, ready, not yet published, on the Bid Requests list and the
 * Bid Request, and Publishes it with the typed authorising director. A Parcel
 * Owner reads it in the Owner Area: each Vendor, amount and date received, and
 * never who published or authorised it. A correction, once Published, shows as
 * corrected with the earlier version. axe runs on each page. The server runs on
 * the real clock, so dates are set from today.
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
const PARCEL = "99-47-24-01-00200.0010";

test("a Manager publishes the Bid List and a Parcel Owner reads it, then its correction, in the Owner Area", async ({
  page,
  browser,
}) => {
  const { associationId, subdomain, manager, bidRequestId, adaId, correct } = await closedLandscapeBidding(page);
  const received = formatCalendarDate(day(0));

  // ---- Flagged on the list and on the Bid Request ----
  await page.goto(address("app", `/associations/${associationId}/bid-requests`));
  await expect(page.getByRole("row", { name: /Common-area landscape maintenance, 2027/ })).toContainText(
    "Bid List ready, not yet published",
  );
  await expectAxeClean(page);

  await page.goto(address("app", `/associations/${associationId}/bid-requests/${bidRequestId}`));
  const bidList = page.getByRole("region", { name: "Bid List" });
  await expect(bidList).toContainText("Ready, not yet published.");
  await expect(bidList).toContainText("Not published.");
  await expectAxeClean(page);

  // ---- Publish, with the typed authorising director ----
  const publish = bidList.getByRole("form", { name: "Publish the Bid List" });
  await publish.getByRole("button", { name: "Publish version 1" }).click();
  await expect(publish.getByRole("alert")).toContainText("The authorising director is required.");
  await publish.getByLabel("Authorising director").fill("Ruth Alvarez");
  await publish.getByRole("button", { name: "Publish version 1" }).click();

  await expect(bidList).toContainText("Published to the Owner Area.");
  await expect(bidList).toContainText(/Published .+ by Sam Egret, authorised by Ruth Alvarez\./);
  await expect(bidList).not.toContainText("Ready, not yet published.");
  await expect(publish).toHaveCount(0);
  await expectAxeClean(page);
  await page.goto(address("app", `/associations/${associationId}/bid-requests`));
  await expect(page.getByText("Bid List ready, not yet published")).toHaveCount(0);

  // ---- Ada reads it in the Owner Area ----
  const owner = await signedInOwner(await (await browser.newContext()).newPage(), { associationId, subdomain, manager, adaId });
  await owner.getByRole("navigation", { name: "Owner Area" }).getByRole("link", { name: "Bid Lists" }).click();
  await expect(owner).toHaveURL(address(subdomain, "/owner-area/bid-lists"));
  await expect(owner.getByRole("heading", { level: 1, name: "Bid Lists" })).toBeVisible();
  const article = owner.getByRole("article", { name: "Common-area landscape maintenance, 2027" });
  await expect(article).toContainText(`Bidding closed ${formatCalendarDate(day(0))}.`);
  await expect(article.getByRole("table").getByRole("row")).toHaveText([
    /^VendorAmountReceived$/,
    `Caloosa Turf & Tree Co.$4,550 per month${received}`,
    `Gulfline Grounds LLC$58,800 per year${received}`,
  ]);
  await expect(owner.locator("body")).not.toContainText("Ruth Alvarez");
  await expect(owner.locator("body")).not.toContainText("Sam Egret");
  await expectAxeClean(owner);

  // ---- A correction, Published in its turn, shows as corrected with the earlier version ----
  await correct();
  await owner.reload();
  await expect(article.getByText(/^Corrected /)).toBeVisible();
  await expect(article.getByRole("table").first().getByRole("row").nth(2)).toHaveText(
    `Gulfline Grounds LLC$56,800 per year${received}`,
  );
  await article.getByText("Previous versions").click();
  const previous = article.getByRole("listitem");
  await expect(previous).toHaveCount(1);
  await expect(previous.getByRole("row").nth(2)).toHaveText(`Gulfline Grounds LLC$58,800 per year${received}`);
  await expectAxeClean(owner);
});

/**
 * A launched Association with Ada on its Roster and the landscape Bid Request
 * closed today, Gulfline and Caloosa having bid; its Manager is signed in on `page`.
 */
async function closedLandscapeBidding(page: Page) {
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
  const manager: Actor = { kind: "manager", id: (await loginId(email))!, name: "Sam Egret" };
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Egret Point", firmName: "Gulfside Management", firmPhone: "(239) 555-0123" },
  });
  const roster = [ROSTER_TEMPLATE.trim(), [PARCEL, "1 Egret Run", "Ada Lovelace", "1 Egret Run", ...Array(6).fill("")].join(",")];
  await run(applyRosterUpload, manager, { associationId, csv: roster.join("\r\n") });
  await run(launchSite, manager, { associationId, authorisingDirector: "Avery Director" });
  const adaId = (await getRoster(database, associationId)).owners.find((o) => o.name === "Ada Lovelace")!.id;

  const { bidRequestId, scopeLineIds } = await run(openBidRequest, manager, {
    associationId,
    title: "Common-area landscape maintenance, 2027",
    scope: LANDSCAPE_BID_REQUEST.scope,
    scopeLines: [...LANDSCAPE_BID_REQUEST.scopeLines],
    bidDueOn: day(-1),
    competitiveBidsRequired: "yes",
  });
  const bid = async (candidateId: string, form: Partial<BidForm>) =>
    run(recordBid, manager, {
      associationId,
      bidRequestId,
      candidateId,
      uploadId: await upload(files, associationId, pdf(`${candidateId}-${form.amountCents}`), "application/pdf"),
      receivedOn: day(0),
      channel: "email",
      amountCents: 58_800_00,
      priceBasis: "per_year",
      thirtyDayCancellation: "yes",
      generalLiability: "on_file",
      workersComp: "on_file",
      scopeLines: scopeLineIds.map((scopeLineId) => ({ scopeLineId, mark: "included" as const })),
      ...form,
    });
  const add = async (businessName: string, source: "manager" | "incumbent") =>
    (await run(addCandidate, manager, { associationId, bidRequestId, source, businessName })).candidateId;
  const gulfline = await add("Gulfline Grounds LLC", "incumbent");
  const caloosa = await add("Caloosa Turf & Tree Co.", "manager");
  await bid(gulfline, { amountCents: 58_800_00, priceBasis: "per_year" });
  await bid(caloosa, { amountCents: 4_550_00, priceBasis: "per_month" });
  await run(closeBidding, manager, { associationId, bidRequestId, closedOn: day(0), authorisingDirector: "Ruth Alvarez" });

  /** Gulfline's Bid corrected after close, and the new Bid List version Published. */
  const correct = async () => {
    await bid(gulfline, { amountCents: 56_800_00, priceBasis: "per_year", reason: "Typed $58,800; the Bid says $56,800" });
    const [latest] = (await getBidRequest(database, associationId, bidRequestId, new Date()))!.bidLists;
    await run(publishBidList, manager, { associationId, bidRequestId, bidListVersionId: latest!.id, authorisingDirector: "Ruth Alvarez" });
  };
  return { associationId, subdomain, manager, bidRequestId, adaId, correct };
}

/** Ada, invited by the Manager, accepts in her own browser and signs in on the Association's address. */
async function signedInOwner(
  owner: Page,
  { associationId, subdomain, manager, adaId }: { associationId: string; subdomain: string; manager: Actor; adaId: string },
): Promise<Page> {
  const email = uniqueEmail("ada", "example.com");
  await run(inviteOwner, manager, { associationId, person: { ownerId: adaId }, email });
  await owner.goto(mailer.linksTo(email).find((url) => url.includes("/invitation/"))!);
  await owner.getByRole("checkbox", { name: /^I own Parcel/ }).check();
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
