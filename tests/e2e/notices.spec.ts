import { test } from "@playwright/test";
import { sql } from "kysely";

import { meetingWhen } from "@/lib/meetings";
import { createAssociation, editAssociationRecord, launchSite } from "@/server/associations/commands";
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
 * Ticket 04: a Manager drafts a Board Meeting Notice and publishes it; it shows
 * under Upcoming on the Notices Page and as the homepage's next meeting (D-075,
 * D-077, D-081). The server runs on the real clock, so meetings are set from today.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });
const EASTERN = "America/New_York";

/** A day from today in US Eastern, YYYY-MM-DD. */
const day = (days: number) => localDate(addDays(new Date(), days, EASTERN), EASTERN);

test("a Manager drafts and publishes Board Meeting Notices, on time and late", async ({ page }) => {
  // ---- A live Association and its Manager ----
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
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Egret Point", firmName: "Gulfside Management", firmPhone: "(239) 555-0123" },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: "Avery Director" });

  // The Notices Page before anything is published, read once so its data is cached.
  await page.goto(address(subdomain, "/notices"));
  await expect(page.getByRole("region", { name: "Upcoming" })).toContainText("No upcoming meetings have been noticed.");

  // ---- Draft a Notice a week out ----
  const nextWeek = { meetingDate: day(7), startTime: "18:30" };
  await page.goto(address("app", `/associations/${associationId}`));
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Notices" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Notices" })).toBeVisible();
  await expect(page.getByText("No Notices yet.")).toBeVisible();
  await expectAxeClean(page);

  const start = page.getByRole("region", { name: "New Board Meeting Notice" });
  await start.getByLabel("Date").fill(nextWeek.meetingDate);
  await start.getByLabel("Start time").fill(nextWeek.startTime);
  await start.getByLabel("Place").fill("Egret Point Clubhouse, 12 Egret Point Drive");
  await start.getByRole("button", { name: "Start a draft" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "Board Meeting Notice" })).toBeVisible();
  await expect(page.getByText("Draft: not on the Public Site")).toBeVisible();
  const deadline = page.getByRole("region", { name: "Calculated deadline (working reading)" });
  await expect(deadline).toContainText("48 hours before the meeting starts");
  await expect(deadline).toContainText("confirm it against your bylaws");
  await expect(deadline).not.toContainText("would be late");

  const agenda = page.getByRole("region", { name: "Agenda" });
  const addItem = agenda.getByRole("form", { name: "Add an item" });
  const items = agenda.getByRole("list", { name: "Agenda Items" }).getByRole("listitem");
  const added = [
    ["Call to order", ""],
    ["Adjournment", ""],
    ["Pool resurfacing contract", "Review of the two quotes received."],
  ] as const;
  for (const [index, [title, description]] of added.entries()) {
    await addItem.getByLabel("Title").fill(title);
    await addItem.getByLabel("Description (optional)").fill(description);
    await addItem.getByRole("button", { name: "Add item" }).click();
    await expect(items).toHaveCount(index + 1);
    await expect(items.nth(index)).toContainText(`${index + 1}. ${title}`);
  }
  await agenda.getByRole("button", { name: "Move up: Pool resurfacing contract", exact: true }).click();
  await expect(items.nth(1)).toContainText("2. Pool resurfacing contract");
  await expect(items.nth(2)).toContainText("3. Adjournment");

  const meeting = page.getByRole("region", { name: "Meeting" });
  await meeting.getByLabel("Remote-joining details (optional)").fill("Telephone (239) 555-0188, code 4410");
  await meeting.getByLabel("Authorising director").fill("Avery Director");
  await meeting.getByRole("button", { name: "Save meeting details" }).click();
  await expect(meeting.getByRole("status")).toHaveText("Saved.");
  await expectAxeClean(page);

  // ---- Publish on time ----
  const publish = page.getByRole("region", { name: "Publish" });
  await expect(publish).toContainText("Avery Director as the authorising director");
  await publish.getByRole("button", { name: "Publish Notice" }).click();
  const publication = page.getByRole("region", { name: "Publication history" });
  await expect(publication).toContainText("Sam Egret");
  await expect(publication).toContainText("Avery Director");
  await expect(page.getByText("Published late.")).toHaveCount(0);
  await expectAxeClean(page);

  // The Notices Page shows it at once: Publish purged the cached list.
  await page.goto(address(subdomain, "/notices"));
  const upcoming = page.getByRole("region", { name: "Upcoming" });
  const weekNotice = upcoming.getByRole("article", { name: `Board Meeting: ${meetingWhen(nextWeek)}` });
  await expect(weekNotice).toContainText("Egret Point Clubhouse, 12 Egret Point Drive");
  await expect(weekNotice).toContainText("Telephone (239) 555-0188, code 4410");
  await expect(weekNotice.getByRole("listitem")).toHaveText([
    "Call to order",
    "Pool resurfacing contractReview of the two quotes received.",
    "Adjournment",
  ]);
  await expectNoPublicationRecord(page);
  await expectAxeClean(page);

  await page.goto(address(subdomain));
  const notices = page.getByRole("region", { name: "Meeting notices" });
  await expect(notices).toContainText(`Next meeting Board Meeting: ${meetingWhen(nextWeek)}`, { useInnerText: true });
  await expectAxeClean(page);

  // ---- A late Notice: tomorrow evening is inside 48 hours ----
  const tomorrow = { meetingDate: day(1), startTime: "18:30" };
  await page.goto(address("app", `/associations/${associationId}/notices`));
  await start.getByLabel("Date").fill(tomorrow.meetingDate);
  await start.getByLabel("Start time").fill(tomorrow.startTime);
  await start.getByLabel("Place").fill("Egret Point Clubhouse, 12 Egret Point Drive");
  await start.getByRole("button", { name: "Start a draft" }).click();
  await expect(page.getByText("Publishing now would be late.")).toBeVisible();
  await addItem.getByLabel("Title").fill("Clubhouse roof repair");
  await addItem.getByRole("button", { name: "Add item" }).click();
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText("1. Clubhouse roof repair");
  await meeting.getByLabel("Authorising director").fill("Avery Director");
  await meeting.getByRole("button", { name: "Save meeting details" }).click();
  await expect(meeting.getByRole("status")).toHaveText("Saved.");

  await expect(publish).toContainText("This Notice is late.");
  await publish.getByRole("button", { name: "Publish Notice" }).click();
  await expect(publish.getByRole("alert")).toContainText("Acknowledge the late warning to publish it.");
  await publish.getByLabel("I understand this Notice is late, and I want to publish it").check();
  await publish.getByRole("button", { name: "Publish Notice" }).click();
  await expect(page.getByText("Published late.")).toBeVisible();
  await expectAxeClean(page);

  // The list marks it; the Notices Page never shows the warning.
  await page.goto(address("app", `/associations/${associationId}/notices`));
  await expect(page.getByRole("table")).toContainText("Published late");
  await page.goto(address(subdomain, "/notices"));
  await expect(upcoming.getByRole("article")).toHaveCount(2);
  await expect(upcoming.getByRole("article").first()).toHaveAccessibleName(`Board Meeting: ${meetingWhen(tomorrow)}`);
  await expect(page.getByRole("main")).not.toContainText(/\blate\b|deadline/i);
  await expectNoPublicationRecord(page);
  await page.goto(address(subdomain));
  await expect(notices).toContainText(`Next meeting Board Meeting: ${meetingWhen(tomorrow)}`, { useInnerText: true });
});

/** The Public Site never names who published a Notice or who authorised it (D-010, D-081). */
async function expectNoPublicationRecord(page: import("@playwright/test").Page) {
  const text = await page.locator("body").innerText();
  expect(text).not.toContain("Sam Egret");
  expect(text).not.toContain("Avery Director");
}

/** The login an address belongs to. */
async function managerId(email: string): Promise<string | undefined> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string }>`select id from people.login_for_email(${email})`.execute(tx);
    return rows[0]?.id;
  });
}
