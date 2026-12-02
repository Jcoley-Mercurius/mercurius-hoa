import { test, type Page } from "@playwright/test";
import { sql } from "kysely";

import { meetingWhen } from "@/lib/meetings";
import { createAssociation, editAssociationRecord, launchSite } from "@/server/associations/commands";
import { addDays, localDate } from "@/server/clock/calendar";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import { addAgendaItem, createNotice, publishNotice } from "@/server/notices/commands";
import { inviteManager } from "@/server/people/invitations";
import { STAFF, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 05: a Manager corrects a published Notice, links a related one and
 * withdraws one; the Notices Page shows "Corrected", the earlier version, the
 * links both ways and the withdrawal with its reason, never who did any of it
 * (D-011, D-075, D-081). The server runs on the real clock, so meetings are set
 * from today.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });
const EASTERN = "America/New_York";
const CLUBHOUSE = "Egret Point Clubhouse, 12 Egret Point Drive";
const CARD_ROOM = "Egret Point Clubhouse, Card Room, 12 Egret Point Drive";

/** A day from today in US Eastern, YYYY-MM-DD. */
const day = (days: number) => localDate(addDays(new Date(), days, EASTERN), EASTERN);

test("a Manager corrects, links and withdraws Notices", async ({ page }) => {
  // ---- A live Association, its Manager, and two published Notices ----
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
  const manager: Actor = { kind: "manager", id: (await managerId(email))!, name: "Sam Egret" };
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Egret Point", firmName: "Gulfside Management", firmPhone: "(239) 555-0123" },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: "Avery Director" });

  const first = { meetingDate: day(7), startTime: "18:30" };
  const second = { meetingDate: day(14), startTime: "18:30" };
  const firstId = await publishedNotice(manager, associationId, first);
  const secondId = await publishedNotice(manager, associationId, second);

  // ---- Correct the first: the room changes ----
  await page.goto(address("app", `/associations/${associationId}/notices/${firstId}`));
  await expect(page.getByRole("region", { name: "Correct this Notice" })).toContainText("No unpublished changes.");
  const publish = page.getByRole("region", { name: "Publish correction" });
  await expect(publish).toContainText("Change the meeting, agenda or related Notice above to publish a correction.");

  const meeting = page.getByRole("region", { name: "Meeting", exact: true });
  await meeting.getByLabel("Place").fill(CARD_ROOM);
  await meeting.getByRole("button", { name: "Save meeting details" }).click();
  await expect(meeting.getByRole("status")).toHaveText("Saved.");
  await expect(page.getByRole("region", { name: "Correct this Notice" })).toContainText(
    "Unpublished changes to the place. The Notices Page still shows version 1.",
  );
  await expect(page.getByRole("region", { name: "As published (version 1)" })).toContainText(CLUBHOUSE);
  await expectAxeClean(page);

  await expect(publish).toContainText("makes it version 2, changing the place");
  await publish.getByRole("button", { name: "Publish correction" }).click();
  await expect(publish.getByRole("status")).toContainText("Correction published.");
  const history = page.getByRole("region", { name: "Publication history" }).getByRole("row");
  await expect(history).toHaveCount(3);
  await expect(history.nth(1)).toContainText("1 (original)");
  await expect(history.nth(2)).toContainText("2 (correction)");
  await expect(history.nth(2)).toContainText("Sam Egret");
  await expect(page.getByRole("list", { name: "Status" })).toContainText("Corrected");
  await expectAxeClean(page);

  // ---- Link the second to the first, published as a correction ----
  await page.goto(address("app", `/associations/${associationId}/notices/${secondId}`));
  const related = page.getByRole("region", { name: "Related Notice" });
  await related.getByLabel("Related Notice (optional)").selectOption({ label: `Board Meeting: ${meetingWhen(first)}` });
  await related.getByRole("button", { name: "Save related Notice" }).click();
  await expect(related.getByRole("status")).toHaveText("Saved.");
  await page.getByRole("region", { name: "Publish correction" }).getByRole("button", { name: "Publish correction" }).click();
  await expect(page.getByRole("region", { name: "Publication history" }).getByRole("row")).toHaveCount(3);

  // ---- The Notices Page: corrected, with the earlier version, linked both ways ----
  await page.goto(address(subdomain, "/notices"));
  const upcoming = page.getByRole("region", { name: "Upcoming" });
  const firstNotice = upcoming.getByRole("article", { name: `Board Meeting: ${meetingWhen(first)}` });
  const secondNotice = upcoming.getByRole("article", { name: `Board Meeting: ${meetingWhen(second)}` });
  await expect(firstNotice).toContainText("Corrected ");
  await expect(firstNotice).toContainText("First published ");
  await expect(firstNotice).toContainText(CARD_ROOM);
  await firstNotice.getByText("Previous versions").click();
  await expect(firstNotice.getByRole("heading", { name: /^Version 1, published / })).toBeVisible();
  await expect(firstNotice.getByRole("listitem").filter({ hasText: "Version 1" })).toContainText(CLUBHOUSE);
  await expect(firstNotice.getByRole("link", { name: `Board Meeting: ${meetingWhen(second)}` })).toBeVisible();
  await expect(secondNotice.getByRole("link", { name: `Board Meeting: ${meetingWhen(first)}` })).toBeVisible();
  await expectNoPublicationRecord(page);
  await expectAxeClean(page);

  // ---- Withdraw the first: a reason is required ----
  await page.goto(address("app", `/associations/${associationId}/notices/${firstId}`));
  const withdraw = page.getByRole("region", { name: "Withdraw", exact: true });
  await withdraw.getByRole("button", { name: "Withdraw Notice" }).click();
  await expect(withdraw.getByRole("alert")).toHaveText("Give the reason for withdrawing this Notice.");
  await withdraw.getByLabel("Reason").fill("The Board will meet on the later date instead.");
  await withdraw.getByRole("button", { name: "Withdraw Notice" }).click();
  const withdrawn = page.getByRole("region", { name: "Withdrawn", exact: true });
  await expect(withdrawn).toContainText("Sam Egret");
  await expect(withdrawn).toContainText("The Board will meet on the later date instead.");
  // Nothing on a withdrawn Notice can change any more.
  await expect(page.getByRole("region", { name: "Meeting", exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Withdraw", exact: true })).toHaveCount(0);
  await expectAxeClean(page);

  // The Notices Page keeps it, marked withdrawn; the homepage's next meeting moves on.
  await page.goto(address(subdomain, "/notices"));
  await expect(firstNotice).toContainText("Withdrawn ");
  await expect(firstNotice).toContainText("The Board will meet on the later date instead.");
  await expectNoPublicationRecord(page);
  await expectAxeClean(page);
  await page.goto(address(subdomain));
  await expect(page.getByRole("region", { name: "Meeting notices" })).toContainText(
    `Next meeting Board Meeting: ${meetingWhen(second)}`,
    { useInnerText: true },
  );
});

/** A Board Meeting Notice published straight away, as the Manager. */
async function publishedNotice(manager: Actor, associationId: string, when: { meetingDate: string; startTime: string }) {
  const { noticeId } = await run(createNotice, manager, {
    associationId,
    meetingType: "board_meeting",
    details: { ...when, place: CLUBHOUSE, authorisingDirector: "Avery Director" },
  });
  await run(addAgendaItem, manager, { associationId, noticeId, title: "Clubhouse roof repair" });
  await run(publishNotice, manager, { associationId, noticeId });
  return noticeId;
}

/** The Public Site never names who published, authorised or withdrew a Notice (D-010, D-081). */
async function expectNoPublicationRecord(page: Page) {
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
