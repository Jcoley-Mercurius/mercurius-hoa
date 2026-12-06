import { test, type Page } from "@playwright/test";
import { sql } from "kysely";

import { meetingWhen } from "@/lib/meetings";
import { createAssociation, editAssociationRecord, launchSite } from "@/server/associations/commands";
import { cancelBidRequest } from "@/server/bid-requests/closing";
import { openBidRequest } from "@/server/bid-requests/commands";
import { addDays, localDate } from "@/server/clock/calendar";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import { inviteOwner } from "@/server/owner-area/invitations";
import { inviteManager } from "@/server/people/invitations";
import { applyRosterUpload } from "@/server/roster/commands";
import { getRoster } from "@/server/roster/queries";
import { ROSTER_TEMPLATE } from "@/server/roster/roster-csv";
import { PASSWORD, STAFF, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 23: Agenda Item documents and the Bid Request item (D-014, D-076,
 * D-080). The Manager adds a Bid Request item, which offers only Open or Bidding
 * closed Bid Requests, attaches one document to post and one for the Board Packet
 * only, publishes the Notice and posts the first document after the (5)(g)
 * checklist. The Notices Page says "Documents: sign in to view"; the owner finds
 * the posted document, and only that one, under Meeting documents. The server runs
 * on the real clock, so the meeting is set from today.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });
const EASTERN = "America/New_York";
const PARCEL = "99-47-24-01-00100.0010";

/** A day from today in US Eastern, YYYY-MM-DD. */
const day = (days: number) => localDate(addDays(new Date(), days, EASTERN), EASTERN);

const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.4\n% ${name}\n%%EOF\n`) });

test("a Manager posts an Agenda Item document to the Owner Area, and keeps another for the Board Packet", async ({
  page,
  browser,
}) => {
  const { associationId, subdomain, manager, adaId } = await liveAssociation(page);
  const openBid = async (title: string) =>
    (
      await run(openBidRequest, manager, {
        associationId,
        title,
        scope: "Weekly service of all common areas.",
        bidDueOn: day(7),
        competitiveBidsRequired: "yes",
        scopeLines: ["Service"],
      })
    ).bidRequestId;
  await openBid("Common-area landscape maintenance, 2027");
  const fountain = await openBid("Fountain pump replacement");
  await run(cancelBidRequest, manager, { associationId, bidRequestId: fountain, reason: "The pump was repaired." });

  // ---- A draft three weeks out ----
  const meetingTime = { meetingDate: day(21), startTime: "18:30" };
  await page.goto(address("app", `/associations/${associationId}/notices`));
  const start = page.getByRole("region", { name: "New Board Meeting Notice" });
  await start.getByLabel("Date").fill(meetingTime.meetingDate);
  await start.getByLabel("Start time").fill(meetingTime.startTime);
  await start.getByLabel("Place").fill("Egret Point Clubhouse, 12 Egret Point Drive");
  await start.getByRole("button", { name: "Start a draft" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Board Meeting Notice" })).toBeVisible();

  const agenda = page.getByRole("region", { name: "Agenda" });
  const addItem = agenda.getByRole("form", { name: "Add an item" });
  // The agenda's own items, not the document rows nested in them.
  const items = agenda
    .getByRole("list", { name: "Agenda Items" })
    .locator(":scope > li")
    .filter({ has: page.locator("details") });

  // ---- A Bid Request item: only Open or Bidding closed ones are offered, with a default title ----
  await addItem.getByLabel("Kind of item").selectOption("bid_request");
  const bidRequest = addItem.getByLabel("Bid Request");
  await expect(bidRequest.locator("option")).toHaveText([
    "Choose a Bid Request",
    "Common-area landscape maintenance, 2027 (Open)",
  ]);
  await bidRequest.selectOption({ label: "Common-area landscape maintenance, 2027 (Open)" });
  const landscapeTitle = "Consider Bids for Common-area landscape maintenance, 2027 and make a Selection";
  await expect(addItem.getByLabel("Title", { exact: true })).toHaveValue(landscapeTitle);
  await addItem.getByRole("button", { name: "Add item" }).click();
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText(`1. ${landscapeTitle}`);
  await expect(items.first()).toContainText("Bid Request: Common-area landscape maintenance, 2027 (Open)");

  // ---- A business item with two documents: one posted, one for the Board Packet only ----
  const poolTitle = "Pool resurfacing";
  await addItem.getByLabel("Title", { exact: true }).fill(poolTitle);
  await addItem.getByRole("button", { name: "Add item" }).click();
  await expect(items).toHaveCount(2);
  const pool = items.nth(1);

  const attachForm = pool.getByRole("form", { name: `Attach a document: ${poolTitle}` });
  const attach = async (title: string, posted: boolean) => {
    // The disclosure stays open after an attach.
    if (!(await attachForm.isVisible())) await pool.getByText("Attach a document").click();
    await attachForm.getByLabel("Document title").fill(title);
    await attachForm.getByLabel("Document", { exact: true }).setInputFiles(pdf(`${title}.pdf`));
    // A Board Meeting document defaults to the Board Packet only (D-080).
    const post = attachForm.getByRole("checkbox", { name: "Post to the Owner Area" });
    await expect(post).not.toBeChecked();
    await expect(attachForm.getByRole("checkbox", { name: "Include in the Board Packet" })).toBeChecked();
    if (posted) await post.check();
    await attachForm.getByRole("button", { name: "Attach document" }).click();
    await expect(pool.getByRole("list", { name: `Documents: ${poolTitle}` })).toContainText(title);
  };
  await attach("Pool resurfacing proposal", true);
  await attach("Reserve study excerpt", false);
  const documents = pool.getByRole("list", { name: `Documents: ${poolTitle}` }).getByRole("listitem");
  await expect(documents.nth(0)).toContainText("In the Board Packet. To be posted to the Owner Area by");
  await expect(documents.nth(1)).toContainText("Not posted: it stays out of the Owner Area unless you post it.");
  await expectAxeClean(page);

  // ---- Publish the Notice, then post the first document ----
  const meeting = page.getByRole("region", { name: "Meeting" });
  await meeting.getByLabel("Authorising director").fill("Avery Director");
  await meeting.getByRole("button", { name: "Save meeting details" }).click();
  await expect(meeting.getByRole("status")).toHaveText("Saved.");
  await page.getByRole("region", { name: "Publish" }).getByRole("button", { name: "Publish Notice" }).click();
  await expect(page.getByRole("region", { name: "Publication history" })).toContainText("On time");

  const proposal = documents.nth(0);
  await proposal.locator("summary", { hasText: "Post to the Owner Area" }).click();
  const post = proposal.getByRole("form", { name: "Post to the Owner Area: Pool resurfacing proposal" });
  await post.getByRole("button", { name: "Post to the Owner Area" }).click();
  await expect(post.getByRole("alert")).toContainText("Confirm every item on the (5)(g) checklist");
  for (const box of await post.getByRole("checkbox").all()) await box.check();
  await post.getByRole("button", { name: "Post to the Owner Area" }).click();
  await expect(proposal).toContainText("In the Board Packet. Posted to the Owner Area");
  await expect(documents.nth(1)).toContainText("Not posted");
  await expectAxeClean(page);

  // ---- The Notices Page says only that the item has documents, behind a login ----
  await page.goto(address(subdomain, "/notices"));
  const notice = page.getByRole("article", { name: `Board Meeting: ${meetingWhen(meetingTime)}` });
  const poolEntry = notice.getByRole("listitem").filter({ hasText: poolTitle });
  await expect(poolEntry).toContainText("Documents: sign in to view");
  await expect(notice.getByRole("listitem").filter({ hasText: landscapeTitle })).not.toContainText("Documents:");
  await expect(page.getByRole("main")).not.toContainText(/Pool resurfacing proposal|Reserve study|Avery Director/);
  await expectAxeClean(page);

  // ---- Ada finds the posted document, and only that one, in the Owner Area ----
  const owner = await signedInOwner(await (await browser.newContext()).newPage(), { associationId, subdomain, manager, adaId });
  await owner.getByRole("navigation", { name: "Owner Area" }).getByRole("link", { name: "Meeting documents" }).click();
  await expect(owner).toHaveURL(address(subdomain, "/owner-area/meetings"));
  const meetingDocuments = owner.getByRole("article", { name: `Board Meeting: ${meetingWhen(meetingTime)}` });
  await expect(meetingDocuments.getByRole("heading", { level: 3 })).toHaveText([`Item 2: ${poolTitle}`]);
  const link = meetingDocuments.getByRole("link", { name: "Pool resurfacing proposal" });
  await expect(link).toBeVisible();
  await expect(meetingDocuments).toContainText(/Posted \w+ \d+, \d{4}\./);
  await expect(owner.locator("body")).not.toContainText(/Reserve study|Avery Director|Sam Egret/);
  await expectAxeClean(owner);

  // Fetched from the owner's page, with its session: Node can't resolve *.localhost, the browser can.
  const download = await owner.evaluate(async (path) => {
    const response = await fetch(path);
    return {
      status: response.status,
      contentType: response.headers.get("content-type"),
      cacheControl: response.headers.get("cache-control"),
      bytes: [...new Uint8Array(await response.arrayBuffer())],
    };
  }, (await link.getAttribute("href"))!);
  expect(download.status).toBe(200);
  expect(download.contentType).toBe("application/pdf");
  expect(download.cacheControl).toContain("private");
  expect(Buffer.from(download.bytes).equals(pdf("Pool resurfacing proposal.pdf").buffer)).toBe(true);
});

/** A launched Association with one owner, Ada, whose Manager is signed in on `page`. */
async function liveAssociation(page: Page) {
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
  return { associationId, subdomain, manager, adaId };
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
