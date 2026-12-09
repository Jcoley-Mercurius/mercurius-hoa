import { test } from "@playwright/test";
import { sql } from "kysely";

import { createAssociation } from "@/server/associations/commands";
import { openBidRequest } from "@/server/bid-requests/commands";
import { addDays, localDate } from "@/server/clock/calendar";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { enterContract } from "@/server/contracts/commands";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { createNotice } from "@/server/notices/commands";
import { inviteManager } from "@/server/people/invitations";
import { formatCalendarDate } from "@/lib/format";
import { LANDSCAPE_BID_REQUEST } from "@/seed/heron-reach";
import { fictionalPdf } from "@/seed/pdf";
import { STAFF, uniqueEmail, uniqueSubdomain, upload } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 39, the demo run sheet's step 1: Needs attention is the first
 * Workspace screen for an Association. With bidding open past its due date (B1)
 * and a draft Board Meeting Notice due in two days (N1), it lists B1 under
 * Overdue and N1 under Due within 7 days, each linking its record and naming who
 * last acted, and the header counts both. axe runs on it.
 *
 * Ticket 40: a Contract ending in 100 days (B5) shows under Later and on the
 * Contract, and No action needed with a reason clears it (D-135).
 *
 * The server runs on the real clock, so dates are set from today.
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

test("Needs attention lists the overdue bidding and the draft Notice due soon, and links each record", async ({ page }) => {
  const { associationId } = await run(createAssociation, STAFF, {
    legalName: "Egret Point Homeowners' Association, Inc.",
    county: "Lee",
    subdomain: uniqueSubdomain("e2e"),
    demo: false,
  });
  const email = uniqueEmail("e2e");
  await run(inviteManager, STAFF, { associationId, email });
  const link = mailer.linksTo(email).find((url) => url.includes("/invitation/"))!;
  await acceptAndEnrol(page, link, "Sam Egret");
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));
  const manager = { kind: "manager" as const, id: (await managerId(email))!, name: "Sam Egret" };

  const title = "Common-area landscape maintenance, 2027";
  const { bidRequestId } = await run(openBidRequest, manager, {
    associationId,
    title,
    scope: LANDSCAPE_BID_REQUEST.scope,
    scopeLines: [...LANDSCAPE_BID_REQUEST.scopeLines],
    bidDueOn: day(-1),
    competitiveBidsRequired: "yes",
  });
  const { noticeId } = await run(createNotice, manager, {
    associationId,
    meetingType: "board_meeting",
    details: { meetingDate: day(4), startTime: "18:30", place: "Egret Point Clubhouse", authorisingDirector: "Ruth Alvarez" },
  });

  await page.goto(address("app", `/associations/${associationId}`));
  const needsAttention = page.getByRole("region", { name: "Needs attention", exact: true });
  await expect(needsAttention).toContainText("1 overdue, 1 due within 7 days");
  await expect(page.getByRole("banner").getByRole("link", { name: "Needs attention: 1 overdue, 1 due within 7 days" })).toBeVisible();

  const overdue = needsAttention.getByRole("region", { name: "Overdue (1)" });
  await expect(overdue).toContainText("Close bidding: the bid due date has passed.");
  await expect(overdue).toContainText("Last acted on by Sam Egret");
  const dueSoon = needsAttention.getByRole("region", { name: "Due within 7 days (1)" });
  await expect(dueSoon).toContainText("Publish the draft Notice.");
  await expect(needsAttention.getByRole("region", { name: /^Later/ })).toHaveCount(0);
  await expectAxeClean(page);

  await dueSoon.getByRole("link", { name: /^Board Meeting/ }).click();
  await expect(page).toHaveURL(address("app", `/associations/${associationId}/notices/${noticeId}`));
  await expect(page.getByRole("region", { name: "Needs attention" })).toContainText("Publish the draft Notice.");

  await page.goto(address("app", `/associations/${associationId}`));
  await overdue.getByRole("link", { name: title }).click();
  await expect(page).toHaveURL(address("app", `/associations/${associationId}/bid-requests/${bidRequestId}`));
  await expect(page.getByRole("region", { name: "Needs attention" })).toContainText(
    `Close bidding: the bid due date has passed. Due ${formatCalendarDate(day(-1))} (overdue).`,
  );
});

test("No action needed, with a reason, clears a Contract ending", async ({ page }) => {
  const { associationId } = await run(createAssociation, STAFF, {
    legalName: "Egret Point Homeowners' Association, Inc.",
    county: "Lee",
    subdomain: uniqueSubdomain("e2e"),
    demo: false,
  });
  const email = uniqueEmail("e2e");
  await run(inviteManager, STAFF, { associationId, email });
  const link = mailer.linksTo(email).find((url) => url.includes("/invitation/"))!;
  await acceptAndEnrol(page, link, "Sam Egret");
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));
  const manager = { kind: "manager" as const, id: (await managerId(email))!, name: "Sam Egret" };

  const signed = fictionalPdf({ title: "Lake maintenance agreement", paragraphs: ["Estero Aquatic treats the lakes monthly."] });
  const { contractId } = await run(enterContract, manager, {
    associationId,
    party: "Estero Aquatic Management",
    subject: "Lake and wetland maintenance",
    signedOn: day(-280),
    startsOn: day(-265),
    endsOn: day(100),
    firstYearValueCents: 9_600_00,
    thirtyDayCancellation: true,
    signedFile: { uploadId: await upload(files, associationId, signed, "application/pdf"), fileName: "signed.pdf" },
  });
  const title = `Start renewal or re-bid: it ends ${formatCalendarDate(day(100))}.`;

  await page.goto(address("app", `/associations/${associationId}/contracts/${contractId}`));
  await expect(page.getByRole("region", { name: "Needs attention" })).toContainText(`${title} Due ${formatCalendarDate(day(10))}.`);

  await page.goto(address("app", `/associations/${associationId}`));
  const later = page.getByRole("region", { name: "Later (1)" });
  await expect(later).toContainText(title);
  await later.getByText("No action needed", { exact: true }).click();
  const form = later.getByRole("form", { name: /^No action needed: Estero Aquatic Management/ });
  await form.getByRole("button", { name: "Record No action needed" }).click();
  await expect(form.getByRole("alert")).toContainText("Why no action is needed");
  await expectAxeClean(page);

  await form.getByLabel("Why no action is needed").fill("The Board is letting it end and will bring the work in-house.");
  await form.getByRole("button", { name: "Record No action needed" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Recorded No action needed" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Needs attention", exact: true })).toContainText("Nothing needs attention.");
});

async function managerId(email: string): Promise<string | undefined> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string }>`select id from people.login_for_email(${email})`.execute(tx);
    return rows[0]?.id;
  });
}
