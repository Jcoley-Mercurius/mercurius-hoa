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
 * Ticket 09, the demo run sheet's step 4: the Manager opens the Bid Comparison
 * while bidding is Open, sees the Vendors alphabetically with the open stamp and
 * the Candidates without a Bid below, and writes a note on a Bid and an overall
 * note, each labelled with their name. axe runs on the comparison. The server
 * runs on the real clock, so dates are set from today.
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

test("a Manager reads the Bid Comparison while Open and writes notes labelled with their name", async ({ page }) => {
  const { associationId, bidRequestId } = await landscapeWithBids(page);
  await page.goto(address("app", `/associations/${associationId}/bid-requests/${bidRequestId}`));
  await page.getByRole("link", { name: "Bid Comparison" }).click();

  // ---- Stamped open as of today, Vendors alphabetical, without-Bid Candidates below ----
  await expect(page.getByRole("heading", { level: 1, name: "Bid Comparison" })).toBeVisible();
  await expect(page.getByTestId("comparison-stamp")).toHaveText(`Bidding open as of ${formatCalendarDate(day(0))}`);
  await expect(page.getByText("This comparison does not rank, score or recommend a Vendor.")).toBeVisible();
  const table = page.getByRole("table", { name: /Bids for Common-area landscape maintenance, 2027/ });
  // Gulfline was added first and is the Incumbent; Caloosa still comes first.
  await expect(table.getByRole("columnheader")).toHaveText([
    /^Caloosa Turf & Tree Co\.Added by the Manager$/,
    /^Gulfline Grounds LLCIncumbent$/,
  ]);
  await expect(table.getByRole("row", { name: /^Amount and basis/ })).toContainText(
    "$4,550 per monthAnnual equivalent $54,600",
  );
  await expect(table.getByRole("row", { name: /^Amount and basis/ })).toContainText("$58,800 per year");
  await expect(table.getByRole("row", { name: /Irrigation repairs/ })).toContainText("Extra cost$65/hr");
  // A line neither Bid marked reads as not stated, never excluded.
  await expect(table.getByRole("row", { name: /Annual mulch/ }).getByRole("cell")).toHaveText(["Not stated", "Not stated"]);
  await expect(page.getByRole("list", { name: "Candidates without a Bid" }).getByRole("listitem")).toHaveText([
    "Big Cypress Grounds (Added by the Manager): Awaiting",
    "Sunrise Lawn Care (Added by the Manager): Declined",
  ]);
  await expect(page.getByText("No overall note.")).toBeVisible();
  await expectAxeClean(page);

  // ---- A note on Gulfline's Bid, labelled with the Manager's name ----
  const gulflineNote = page.getByLabel("Your note on Gulfline Grounds LLC's Bid");
  await gulflineNote.fill("Incumbent since 2023, with few owner complaints this year.");
  await page.getByRole("button", { name: "Save note on Gulfline Grounds LLC's Bid" }).click();
  const notes = table.getByRole("row", { name: /^Manager's note/ }).getByRole("cell");
  await expect(notes).toHaveText([
    "No note",
    "Incumbent since 2023, with few owner complaints this year.Note by Sam Egret",
  ]);
  await expect(gulflineNote).toHaveValue("Incumbent since 2023, with few owner complaints this year.");

  // ---- The overall note ----
  await page.getByLabel("Your overall note").fill("Big Cypress says its Bid is on the way.");
  await page.getByRole("button", { name: "Save note overall" }).click();
  const overall = page.getByRole("region", { name: "Overall note" });
  await expect(overall).toContainText("Big Cypress says its Bid is on the way.");
  await expect(overall).toContainText("Note by Sam Egret");
  await expectAxeClean(page);

  // ---- The same note on Gulfline's Bid page; writing it made no new version ----
  await page.goto(address("app", `/associations/${associationId}/bid-requests/${bidRequestId}`));
  await page.getByRole("link", { name: "Bid from Gulfline Grounds LLC: versions and revisions" }).click();
  await expect(page.getByRole("region", { name: "Your note on this Bid" })).toContainText("Note by Sam Egret");
  await expect(page.getByLabel("Your note on Gulfline Grounds LLC's Bid")).toHaveValue(
    "Incumbent since 2023, with few owner complaints this year.",
  );
  await expect(page.getByRole("list", { name: "Versions" }).getByRole("listitem")).toHaveCount(1);
  await expectAxeClean(page);
});

/**
 * A new Association with the landscape Bid Request, its Manager signed in:
 * Gulfline (Incumbent) and Caloosa have Bids, Sunrise declined, Big Cypress is awaiting.
 */
async function landscapeWithBids(page: Page) {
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
    bidDueOn: day(14),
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

  // Each Bid marks every line but Annual mulch: included, with irrigation repairs at extra cost.
  const marks = LANDSCAPE_BID_REQUEST.scopeLines.flatMap((line, index) =>
    line === "Annual mulch"
      ? []
      : [
          line === "Irrigation repairs"
            ? { scopeLineId: scopeLineIds[index]!, mark: "extra_cost" as const, note: "$65/hr" }
            : { scopeLineId: scopeLineIds[index]!, mark: "included" as const },
        ],
  );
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
      termMonths: 12,
      thirtyDayCancellation: "yes",
      generalLiability: "on_file",
      workersComp: "on_file",
      scopeLines: marks,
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
