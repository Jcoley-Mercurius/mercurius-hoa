import { readFile, writeFile } from "node:fs/promises";

import { test, type Locator, type Page } from "@playwright/test";
import { sql } from "kysely";

import { produceBoardPacket } from "@/server/board-packets/commands";
import { addDays, localDate } from "@/server/clock/calendar";
import { FakeClock, systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { listEmailCopies, NOT_SENT_DEMONSTRATION } from "@/server/mail/outbox";
import { MemoryTransport } from "@/server/mail/transport";
import { isFictionalAddress } from "@/server/people/addresses";
import { inviteManager } from "@/server/people/invitations";
import { chromiumRenderer } from "@/server/pdf/renderer";
import { formatCalendarDate } from "@/lib/format";
import { CALOOSA_BID, CALOOSA_INCLUDED, KIT_CONTRACTS, kitContractEndsOn } from "@/seed/demo-kit";
import {
  HERON_REACH_TIME_ZONE,
  HERON_REACH_TIMELINE,
  LANDSCAPE_BID_REQUEST,
  MARJORIE_KEANE,
  seedHeronReach,
} from "@/seed/heron-reach";
import { PAT_ALVAREZ_EMAIL } from "@/seed/heron-reach-roster";
import { invitationToken, PASSWORD, STAFF, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { checkPdfUa1 } from "../support/verapdf";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 47: the demo path of D-005, as the run sheet in the demo kit walks it
 * (D-155, D-156), on a fresh Heron Reach with axe on each page visited. A
 * presenter opens Needs attention, reviews the new Referral, records Caloosa's
 * e-mailed Bid from the kit, reads the Bid Comparison, closes bidding,
 * publishes the Notice, produces and sends the Board Packet, publishes the Bid List, records the Selection with the
 * future-meeting warning and attaches the signed Contract from the kit, ending
 * with the Contract on the executory-contracts list. Pat Alvarez then reads the
 * Bid List and the Contract in the Owner Area, and the outbox shows nothing
 * delivered to a fictional address (D-151). Last, the Board Packet as the app
 * renders it, before the supplied files go in, passes veraPDF (D-160, D-161).
 *
 * The server runs on the real clock, so the walk seeds its own copy of Heron
 * Reach with R as the moment it starts, as a demo reset does (D-229), and
 * leaves the canonical copy, pinned at R, to the other tests. Steps 6 and 7 of
 * D-155 are swapped: a Board Packet is produced only from a Published Notice.
 */

// The whole seed runs first, then the walk, with a Board Packet and veraPDF on the way.
test.describe.configure({ timeout: 600_000 });

const database = createDatabase();
test.afterAll(() => database.close());

/** The Vendor the Board selects in the walk: the referred one, so its Referral Fee is on the way. */
const SELECTED = KIT_CONTRACTS.find((contract) => contract.party === "Palmetto Edge Landscaping Inc.")!;

test("a presenter walks the Heron Reach demo path, and Pat Alvarez reads the result in the Owner Area", async ({
  page,
  browser,
}, testInfo) => {
  // ---- A fresh Heron Reach, R now, and the presenter signed in ----
  const resetMoment = systemClock.now();
  const subdomain = uniqueSubdomain("e2e-walk");
  const { associationId } = await seedHeronReach({
    database,
    clock: new FakeClock(resetMoment),
    resetMoment,
    subdomain,
    patAlvarezPassword: PASSWORD,
  });
  const day = (days: number) =>
    localDate(addDays(resetMoment, days, HERON_REACH_TIME_ZONE), HERON_REACH_TIME_ZONE);
  const title = LANDSCAPE_BID_REQUEST.title(Number(day(HERON_REACH_TIMELINE.landscapeDesiredStart).slice(0, 4)));

  const mailer = new MemoryTransport();
  const run = createCommandRunner({ database, clock: systemClock, mailer });
  const presenterEmail = uniqueEmail("e2e-presenter", "mercuriusmarketplace.com");
  await run(inviteManager, STAFF, { associationId, email: presenterEmail });
  await acceptAndEnrol(page, address("app", `/invitation/${invitationToken(mailer, presenterEmail)}`), "Jordan Presenter");
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));

  // ---- 1. Needs attention ----
  const needsAttention = page.getByRole("region", { name: "Needs attention", exact: true });
  const overdue = needsAttention.getByRole("region", { name: /^Overdue/ });
  const dueSoon = needsAttention.getByRole("region", { name: /^Due within 7 days/ });
  const later = needsAttention.getByRole("region", { name: /^Later/ });
  await expect(overdue).toContainText("Close bidding: the bid due date has passed.");
  await expect(dueSoon).toContainText("Publish the draft Notice.");
  await expect(later).toContainText("Review the new Referral from Mercurius.");
  await expectAxeClean(page);

  // ---- 2. Review the new Referral ----
  await later
    .getByRole("listitem")
    .filter({ hasText: "Review the new Referral from Mercurius" })
    .getByRole("link", { name: title })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page.getByRole("region", { name: "Mercurius referrals" })).toContainText(
    "Mercurius referred 2 Vendors, listed under Candidates as Referred by Mercurius.",
  );
  const candidates = page.getByRole("region", { name: "Candidates" });
  const candidate = (name: string) => candidates.getByRole("listitem").filter({ hasText: name });
  await expect(candidate("Palmetto Edge Landscaping Inc.")).toContainText("Outcome: Bid received");
  await expect(candidate("Sunrise Lawn Pros")).toContainText("Outcome: Declined");
  await expectAxeClean(page);

  // ---- 3. Record Caloosa's e-mailed Bid, from the kit ----
  await candidates.getByRole("link", { name: `Record a Bid from ${CALOOSA_BID.businessName}` }).click();
  await expect(page.getByRole("heading", { level: 1, name: `Bid from ${CALOOSA_BID.businessName}` })).toBeVisible();
  const form = page.getByRole("form", { name: "Record the Bid" });
  await expectAxeClean(page);
  await form.getByLabel("Original file").setInputFiles({
    name: CALOOSA_BID.fileName,
    mimeType: "application/pdf",
    buffer: await readFile(CALOOSA_BID.file),
  });
  await form.getByLabel("Date received").fill(day(CALOOSA_BID.receivedDaysFromR));
  await form.getByRole("group", { name: "How it arrived" }).getByLabel(CALOOSA_BID.channel).check();
  await form.getByLabel("Amount (dollars)").fill(CALOOSA_BID.amount);
  await form.getByRole("group", { name: "Price basis" }).getByLabel(CALOOSA_BID.priceBasis).check();
  await form.getByLabel("Price terms (optional)").fill(CALOOSA_BID.priceTerms);
  await form.getByLabel("Term offered, in months (optional)").fill(String(CALOOSA_BID.termMonths));
  await form.getByRole("group", { name: "May the Board cancel on 30 days' notice?" }).getByLabel(CALOOSA_BID.thirtyDayCancellation).check();
  await form.getByRole("group", { name: "General liability" }).getByLabel(CALOOSA_BID.generalLiability).check();
  await form.getByRole("group", { name: "Workers' compensation" }).getByLabel(CALOOSA_BID.workersComp).check();
  for (const line of CALOOSA_INCLUDED) {
    await form.getByRole("group", { name: new RegExp(`^\\d\\. ${escape(line)}$`) }).getByLabel("Included").check();
  }
  await form.getByRole("button", { name: "Record Bid" }).click();
  const version = page.getByRole("list", { name: "Versions" }).getByRole("listitem").first();
  await expect(version).toContainText("Amount$61,500 per year");
  await expect(version.getByRole("row", { name: new RegExp(CALOOSA_BID.notStated) })).toContainText("Not stated");
  await expectAxeClean(page);

  // ---- 4. The Bid Comparison ----
  await page.getByRole("link", { name: title }).click();
  await page.getByRole("link", { name: "Bid Comparison" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Bid Comparison" })).toBeVisible();
  const table = page.getByRole("table", { name: new RegExp(`Bids for ${escape(title)}`) });
  await expect(table.getByRole("columnheader")).toHaveText([
    /^Caloosa Turf & Tree Co\.Added by the Manager/,
    /^Gulfline Grounds LLCIncumbent/,
    /^Palmetto Edge Landscaping Inc\.Referred by Mercurius/,
  ]);
  await expect(table.getByRole("row", { name: /^Amount and basis/ })).toContainText("$61,500 per year");
  await expect(table.getByRole("row", { name: /Debris removal/ }).getByRole("cell").first()).toHaveText("Not stated");
  const withoutBids = page.getByRole("list", { name: "Candidates without a Bid" }).getByRole("listitem");
  await expect(withoutBids.filter({ hasText: "Big Cypress Grounds" })).toContainText("Awaiting");
  await expect(withoutBids.filter({ hasText: "Sunrise Lawn Pros" })).toContainText("Declined");
  await page.getByLabel("Your overall note").fill("Big Cypress Grounds never sent a Bid.");
  await page.getByRole("button", { name: "Save note overall" }).click();
  await expect(page.getByRole("region", { name: "Overall note" })).toContainText("Note by Jordan Presenter");
  await expectAxeClean(page);

  // ---- 5. Close bidding ----
  await page.getByRole("link", { name: title }).click();
  const bidding = page.getByRole("region", { name: "Bidding", exact: true });
  const close = bidding.getByRole("form", { name: "Close bidding" });
  await expect(close.getByLabel("Close date")).toHaveValue(day(0));
  await close.getByLabel("Authorising director").fill(MARJORIE_KEANE);
  await close.getByRole("button", { name: "Close bidding" }).click();
  await expect(bidding).toContainText(`Bidding closed on ${formatCalendarDate(day(0))}, authorised by ${MARJORIE_KEANE}.`);
  const bidList = page.getByRole("region", { name: "Bid List" });
  await expect(bidList).toContainText("Ready, not yet published.");
  const listed = bidList.getByRole("table").getByRole("row");
  await expect(listed).toHaveCount(4);
  await expect(listed.nth(1)).toContainText(`Caloosa Turf & Tree Co.$61,500 per year${formatCalendarDate(day(-1))}`);
  await expect(listed.nth(2)).toContainText("Gulfline Grounds LLC$58,800 per year");
  await expect(listed.nth(3)).toContainText("Palmetto Edge Landscaping Inc.");
  await expect(listed.nth(3)).toContainText("$54,200 per year");
  await expectAxeClean(page);

  // ---- 6. Publish the Notice, from Needs attention ----
  await page.goto(address("app", `/associations/${associationId}`));
  // Opening the Bid Request reviewed the Referral; closing bidding cleared B1 and raised B2.
  await expect(needsAttention).not.toContainText("Review the new Referral from Mercurius");
  await expect(needsAttention).not.toContainText("Close bidding: the bid due date has passed");
  await expect(needsAttention).toContainText("Publish the Bid List.");
  await dueSoon.getByRole("link", { name: /^Board Meeting/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Board Meeting Notice" })).toBeVisible();
  await expectAxeClean(page);
  const publish = page.getByRole("region", { name: "Publish", exact: true });
  await expect(publish).toContainText(`${MARJORIE_KEANE} as the authorising director`);
  await publish.getByRole("button", { name: "Publish Notice" }).click();
  const publication = page.getByRole("region", { name: "Publication history" });
  await expect(publication).toContainText("Jordan Presenter");
  await expect(publication).toContainText(MARJORIE_KEANE);
  await expectAxeClean(page);

  // ---- 7. Produce and send the Board Packet ----
  const packet = page.getByRole("region", { name: "Board Packet" });
  await packet.getByRole("button", { name: "Produce the Board Packet" }).click();
  await expect(packet.getByRole("status").first()).toHaveText("Board Packet version 1 produced.", { timeout: 120_000 });
  const packetVersion = packet.getByRole("region", { name: "Version 1" });
  await expect(packetVersion).toContainText("by Jordan Presenter, from Notice version 1.");
  await expectAxeClean(page);
  // Downloading the PDF is a send (D-082).
  const downloaded = await download(page, packetVersion);
  expect(downloaded.status).toBe(200);
  expect(downloaded.contentType).toBe("application/pdf");
  const noticeId = new URL(page.url()).pathname.split("/")[4]!;
  await page.reload();
  await expect(packetVersion).toContainText("PDF downloaded by Jordan Presenter");

  // ---- 8. Publish the Bid List ----
  await page.goto(address("app", `/associations/${associationId}`));
  await needsAttention.getByRole("listitem").filter({ hasText: "Publish the Bid List" }).getByRole("link", { name: title }).click();
  const publishList = bidList.getByRole("form", { name: "Publish the Bid List" });
  await publishList.getByLabel("Authorising director").fill(MARJORIE_KEANE);
  await publishList.getByRole("button", { name: "Publish version 1" }).click();
  await expect(bidList).toContainText("Published to the Owner Area.");
  await expect(bidList).toContainText(`by Jordan Presenter, authorised by ${MARJORIE_KEANE}.`);
  await expectAxeClean(page);

  // ---- 9. Record the Selection, for the meeting next week, and attach the signed Contract ----
  const selection = page.getByRole("region", { name: "Selection", exact: true });
  const record = selection.getByRole("form", { name: "Record the Selection" });
  await record.getByRole("group", { name: "Candidate the Board selected" }).getByLabel(SELECTED.selectionLabel).check();
  await record.getByRole("group", { name: "Meeting", exact: true }).getByLabel(/^Board Meeting, /).check();
  await record.getByLabel("First-year Contract value").fill(SELECTED.firstYearValue);
  await expectAxeClean(page);
  await record.getByRole("button", { name: "Record the Selection" }).click();
  await expect(selection).toContainText("This meeting is in the future.");
  await expect(selection).toContainText(formatCalendarDate(day(HERON_REACH_TIMELINE.nextBoardMeeting)));
  await expectAxeClean(page);

  const endsOn = kitContractEndsOn(SELECTED, day(0));
  const attach = selection.getByRole("form", { name: "Attach the signed Contract" });
  await expect(attach.getByLabel("Party")).toHaveValue(SELECTED.party);
  await expect(attach.getByLabel("Subject")).toHaveValue(title);
  await attach.getByLabel("Signed on").fill(day(0));
  // Starting today, it is on the owners' list at once (D-047).
  await attach.getByLabel("Starts on").fill(day(0));
  await attach.getByLabel("Ends on (optional)").fill(endsOn);
  await attach.getByRole("group", { name: "Can the Board cancel on 30 days' notice?" }).getByLabel(SELECTED.thirtyDayCancellation).check();
  await attach.getByLabel("Signed contract").setInputFiles(SELECTED.file);
  await attach.getByRole("button", { name: "Attach the signed Contract" }).click();
  await expect(page.getByText("Contracted", { exact: true }).first()).toBeVisible();
  await expectAxeClean(page);

  // ---- The Contract, its document posted, on the executory-contracts list ----
  await selection.getByRole("link", { name: new RegExp(`^${escape(SELECTED.party)}'s contract`) }).click();
  await expect(page.getByRole("heading", { level: 1, name: `${SELECTED.party}: ${title}` })).toBeVisible();
  await expect(page.getByText("On the Owner Area's list of current contracts.")).toBeVisible();
  const publishDocument = page.getByRole("form", { name: "Publish the document" });
  await publishDocument.getByLabel("Authorising director").fill(MARJORIE_KEANE);
  for (const box of await publishDocument.getByRole("checkbox").all()) await box.check();
  await publishDocument.getByRole("button", { name: "Publish to the Owner Area" }).click();
  await expect(page.getByText(/by Jordan Presenter, authorised by Marjorie Keane, after the \(5\)\(g\) confirmation/)).toBeVisible();
  await expectAxeClean(page);

  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Contracts" }).click();
  await expect(page.getByRole("region", { name: "On the list now" })).toContainText(SELECTED.party);
  await expectAxeClean(page);

  // ---- Pat Alvarez reads the Bid List and the Contract in the Owner Area ----
  const patsBrowser = await browser.newContext();
  const pat = await patsBrowser.newPage();
  await pat.goto(address(subdomain, "/sign-in"));
  await expectAxeClean(pat);
  await pat.getByLabel("E-mail address").fill(PAT_ALVAREZ_EMAIL);
  await pat.getByLabel("Password").fill(PASSWORD);
  await pat.getByRole("button", { name: "Sign in" }).click();
  await expect(pat).toHaveURL(address(subdomain, "/owner-area"));
  await expect(pat.getByText("Signed in as Pat Alvarez")).toBeVisible();
  await expectAxeClean(pat);

  await pat.getByRole("navigation", { name: "Owner Area" }).getByRole("link", { name: "Bid Lists" }).click();
  const posted = pat.getByRole("article", { name: title });
  await expect(posted).toContainText(`Bidding closed ${formatCalendarDate(day(0))}.`);
  const postedRows = posted.getByRole("table").getByRole("row");
  await expect(postedRows).toHaveCount(4);
  await expect(postedRows.nth(1)).toContainText("Caloosa Turf & Tree Co.");
  await expect(pat.locator("main")).not.toContainText(MARJORIE_KEANE);
  await expectAxeClean(pat);

  await pat.getByRole("navigation", { name: "Owner Area" }).getByRole("link", { name: "Current contracts" }).click();
  const contracts = pat.getByRole("table", { name: "Current executory contracts" });
  const selected = contracts.getByRole("row", { name: new RegExp(escape(SELECTED.party)) });
  await expect(selected).toContainText(formatCalendarDate(endsOn));
  await expect(selected.getByRole("link", { name: `Contract with ${SELECTED.party}` })).toBeVisible();
  await expect(pat.locator("main")).not.toContainText(/\$|54,200/);
  await expectAxeClean(pat);
  await patsBrowser.close();

  // ---- Nothing was delivered to a fictional address (D-151) ----
  const copies = await listEmailCopies(database, associationId);
  const toFictional = copies.filter((copy) => copy.recipients.some(isFictionalAddress));
  expect(toFictional.length).toBeGreaterThan(0);
  expect(toFictional.filter((copy) => copy.status !== NOT_SENT_DEMONSTRATION)).toEqual([]);

  // ---- The Board Packet as the app renders it passes veraPDF (D-160) ----
  // The supplied documents and Bids go in after rendering, untagged (D-161), so
  // veraPDF checks the rendered packet. The app's own command prints this walk's
  // packet once more, keeping what its renderer printed.
  const renderer = chromiumRenderer();
  let rendered: Uint8Array | null = null;
  const presenter = { kind: "manager" as const, id: (await managerId(presenterEmail))!, name: "Jordan Presenter" };
  await createCommandRunner({ database, clock: systemClock, mailer, files: createFileStore() })(
    produceBoardPacket({ render: async (html, identity) => (rendered = await renderer.render(html, identity)) }),
    presenter,
    { associationId, noticeId },
  );
  const packetFile = testInfo.outputPath("board-packet.pdf");
  await writeFile(packetFile, rendered!);
  const veraPdf = await checkPdfUa1(packetFile);
  expect(veraPdf.failures).toEqual([]);
  expect(veraPdf.compliant).toBe(true);
});

/** The login an address belongs to. */
async function managerId(email: string): Promise<string | undefined> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string }>`select id from people.login_for_email(${email})`.execute(tx);
    return rows[0]?.id;
  });
}

/** Escapes text for a regular expression. */
function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A Board Packet version's PDF, downloaded as its form posts it, with the page's session. */
async function download(page: Page, version: Locator) {
  const action = (await version.locator('form[action$="/download"]').getAttribute("action"))!;
  const response = await page.evaluate(async (url) => {
    const response = await fetch(url, { method: "POST" });
    return {
      status: response.status,
      contentType: response.headers.get("content-type"),
      bytes: [...new Uint8Array(await response.arrayBuffer())],
    };
  }, action);
  return { ...response, bytes: new Uint8Array(response.bytes) };
}
