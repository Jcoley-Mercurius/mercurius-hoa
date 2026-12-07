import { writeFile } from "node:fs/promises";

import { test, type Page } from "@playwright/test";
import { sql } from "kysely";

import { formatCalendarDate } from "@/lib/format";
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
import { fictionalPdf } from "@/seed/pdf";
import { LANDSCAPE_BID_REQUEST } from "@/seed/heron-reach";
import { STAFF, uniqueEmail, uniqueSubdomain, upload } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 29, the demo run sheet's step 9: on a Bid Request still Open, the
 * Manager records the Board's Selection for a meeting next week, closing bidding
 * in the same step, and sees the "This meeting is in the future" warning. The
 * Selection is undone with a reason and recorded again; attaching the signed
 * Contract makes the Bid Request Contracted and links its Contract. axe runs on
 * each state. The server runs on the real clock, so dates are set from today.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock: systemClock, mailer, files });
const EASTERN = "America/New_York";
const SIGNED = fictionalPdf({ title: "Landscape maintenance agreement", paragraphs: ["Caloosa maintains the common areas."] });

/** A day from today in US Eastern, YYYY-MM-DD. */
const day = (days: number) => localDate(addDays(new Date(), days, EASTERN), EASTERN);
const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

test("a Manager records the Selection with the future-meeting warning, undoes it, and attaches the signed Contract", async ({
  page,
}, testInfo) => {
  const signedPath = testInfo.outputPath("signed.pdf");
  await writeFile(signedPath, SIGNED);
  const { associationId, bidRequestId } = await landscape(page);
  await page.goto(address("app", `/associations/${associationId}/bid-requests/${bidRequestId}`));

  // ---- Recording from Open offers to close bidding (D-045) ----
  const selection = page.getByRole("region", { name: "Selection", exact: true });
  await selection.locator("summary", { hasText: "Record the Board's Selection" }).click();
  const record = selection.getByRole("form", { name: "Record the Selection" });
  const candidates = record.getByRole("group", { name: "Candidate the Board selected" });
  await expect(candidates.getByRole("radio")).toHaveCount(2);
  await candidates.getByLabel("Caloosa Turf & Tree Co.: $61,500 per year").check();
  await expect(record.getByLabel("Meeting date", { exact: true })).toBeVisible();
  await record.getByLabel("Meeting date", { exact: true }).fill(day(7));
  await record.getByLabel("First-year Contract value").fill("60,000");
  await expectAxeClean(page);
  await record.getByRole("button", { name: "Record the Selection" }).click();
  await expect(record.getByRole("alert")).toContainText("Bidding is still open. A Selection needs bidding closed");

  await record.getByLabel("Close bidding as of the meeting date").check();
  await record.getByLabel("Authorising director").fill("Ruth Alvarez");
  await record.getByRole("button", { name: "Record the Selection" }).click();

  // ---- Selected, with the future-meeting warning (D-149); bidding closed as of today ----
  await expect(page.getByText("Selected", { exact: true }).first()).toBeVisible();
  await expect(selection).toContainText("This meeting is in the future.");
  await expect(selection).toContainText("Caloosa Turf & Tree Co.");
  await expect(selection).toContainText("$60,000");
  await expect(selection).toContainText(formatCalendarDate(day(7)));
  await expect(page.getByRole("region", { name: "Bidding", exact: true })).toContainText(
    `Bidding closed on ${formatCalendarDate(day(0))}, authorised by Ruth Alvarez.`,
  );
  await expectAxeClean(page);

  // ---- Undo, with a reason: back to Bidding closed, kept in the history ----
  await selection.locator("summary", { hasText: "Undo the Selection" }).click();
  const undo = selection.getByRole("form", { name: "Undo the Selection" });
  await undo.getByLabel("Reason for undoing the Selection").fill("Caloosa wouldn't sign at $60,000");
  await undo.getByRole("button", { name: "Undo the Selection" }).click();
  const history = selection.getByRole("list", { name: "Selection history" }).getByRole("listitem");
  await expect(history).toHaveCount(1);
  await expect(history.first()).toContainText("Undone");
  await expect(history.first()).toContainText("Caloosa wouldn't sign at $60,000");

  // ---- Recorded again, then the signed Contract attached (D-047) ----
  const again = selection.getByRole("form", { name: "Record the Selection" });
  await again.getByRole("group", { name: "Candidate the Board selected" }).getByLabel("Caloosa Turf & Tree Co.: $61,500 per year").check();
  await again.getByLabel("Meeting date", { exact: true }).fill(day(7));
  await again.getByLabel("First-year Contract value").fill("61,500");
  await again.getByRole("button", { name: "Record the Selection" }).click();

  const attach = selection.getByRole("form", { name: "Attach the signed Contract" });
  await expect(attach.getByLabel("Party")).toHaveValue("Caloosa Turf & Tree Co.");
  await expect(attach.getByLabel("Subject")).toHaveValue("Common-area landscape maintenance, 2027");
  await expect(attach.getByLabel("First-year value")).toHaveValue("$61,500");
  await attach.getByLabel("Signed on").fill(day(0));
  await attach.getByLabel("Starts on").fill(day(0));
  await attach.getByLabel("Ends on (optional)").fill(day(364));
  await attach.getByRole("group", { name: "Can the Board cancel on 30 days' notice?" }).getByLabel("Yes").check();
  await attach.getByLabel("Signed contract").setInputFiles(signedPath);
  await expectAxeClean(page);
  await attach.getByRole("button", { name: "Attach the signed Contract" }).click();

  // ---- Contracted, with a link to its Contract ----
  await expect(page.getByText("Contracted", { exact: true }).first()).toBeVisible();
  await expect(selection.getByRole("form")).toHaveCount(0);
  await expect(page.getByText("Cancel this Bid Request")).toHaveCount(0);
  await expectAxeClean(page);
  await selection.getByRole("link", { name: /Caloosa Turf & Tree Co.'s contract/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Caloosa Turf & Tree Co.: Common-area landscape maintenance, 2027" })).toBeVisible();
  await expect(page.getByText("Signed after the Board's Selection on")).toBeVisible();
});

async function landscape(page: Page) {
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
  for (const businessName of ["Gulfline Grounds LLC", "Caloosa Turf & Tree Co.", "Sunrise Lawn Care"]) {
    ({ candidateId: ids[businessName] } = await run(addCandidate, manager, {
      associationId,
      bidRequestId,
      source: "manager",
      businessName,
    }));
  }
  await run(setCandidateOutcome, manager, { associationId, bidRequestId, candidateId: ids["Sunrise Lawn Care"]!, outcome: "declined" });
  for (const [businessName, amountCents] of [
    ["Gulfline Grounds LLC", 58_800_00],
    ["Caloosa Turf & Tree Co.", 61_500_00],
  ] as const) {
    await run(recordBid, manager, {
      associationId,
      bidRequestId,
      candidateId: ids[businessName]!,
      uploadId: await upload(files, associationId, pdf(businessName), "application/pdf"),
      receivedOn: day(0),
      channel: "email",
      amountCents,
      priceBasis: "per_year",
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
