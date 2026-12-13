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
 * Ticket #153: a condominium's Manager marks a Board Meeting "held by video
 * conference". The Notice can't be published until it gives the meeting link,
 * a conference telephone number and the physical address (B12, D-272); once it
 * does, the Notices Page shows all three. The server runs on the real clock, so
 * the meeting is set from today.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });
const EASTERN = "America/New_York";
const LINK = "https://meet.example.com/mangrove-board";
const PHONE = "(239) 555-0142, meeting ID 812 5550 0142";

/** A day from today in US Eastern, YYYY-MM-DD. */
const day = (days: number) => localDate(addDays(new Date(), days, EASTERN), EASTERN);

test("a condominium's video-conference Notice is published only with its link, telephone number and address", async ({ page }) => {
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
  const invitation = mailer.linksTo(email).find((url) => url.includes("/invitation/"))!;
  await acceptAndEnrol(page, invitation, "Sam Mangrove");
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));
  const manager = { kind: "manager" as const, id: (await managerId(email))!, name: "Sam Mangrove" };
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Mangrove Point", firmName: "Gulfside Management", firmPhone: "(239) 555-0123", declaredParcelCount: 48 },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: "Avery Director" });

  // ---- Draft a Board Meeting a week out ----
  const nextWeek = { meetingDate: day(7), startTime: "18:30" };
  await page.goto(address("app", `/associations/${associationId}/notices`));
  const start = page.getByRole("region", { name: "New Notice" });
  await start.getByLabel("Date").fill(nextWeek.meetingDate);
  await start.getByLabel("Start time").fill(nextWeek.startTime);
  await start.getByLabel("Place").fill("Mangrove Point Clubhouse, 1 Mangrove Way");
  await start.getByRole("button", { name: "Start a draft" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Board Meeting Notice" })).toBeVisible();

  const agenda = page.getByRole("region", { name: "Agenda" });
  await agenda.getByRole("form", { name: "Add an item" }).getByLabel("Title").fill("Pool deck resurfacing");
  await agenda.getByRole("button", { name: "Add item" }).click();
  await expect(agenda.getByRole("list", { name: "Agenda Items" }).getByRole("listitem")).toHaveCount(1);

  // ---- Held by video conference: the place becomes the physical address ----
  const meeting = page.getByRole("region", { name: "Meeting" });
  await meeting.getByLabel("Held by video conference").check();
  await expect(meeting.getByLabel("Physical address")).toHaveValue("Mangrove Point Clubhouse, 1 Mangrove Way");
  await meeting.getByLabel("Meeting link").fill(LINK);
  await meeting.getByLabel("Authorising director").fill("Avery Director");
  await meeting.getByRole("button", { name: "Save meeting details" }).click();
  await expect(meeting.getByRole("status")).toHaveText("Saved.");
  await expectAxeClean(page);

  // ---- B12: no telephone number, no Publish ----
  const publish = page.getByRole("region", { name: "Publish" });
  await publish.getByRole("button", { name: "Publish Notice" }).click();
  await expect(publish.getByRole("alert")).toContainText("Add the conference telephone number before publishing.");
  await expect(page.getByText("Draft: not on the Public Site")).toBeVisible();

  await meeting.getByLabel("Conference telephone number").fill(PHONE);
  await meeting.getByRole("button", { name: "Save meeting details" }).click();
  await expect(meeting.getByRole("status")).toHaveText("Saved.");
  await publish.getByRole("button", { name: "Publish Notice" }).click();
  await expect(page.getByRole("region", { name: "Publication history" })).toContainText("Sam Mangrove");

  // ---- The Notices Page says so, with all three ----
  await page.goto(address(subdomain, "/notices"));
  const notice = page
    .getByRole("region", { name: "Upcoming" })
    .getByRole("article", { name: `Board Meeting: ${meetingWhen(nextWeek)}` });
  await expect(notice).toContainText("This meeting will be held by video conference.");
  await expect(notice).toContainText("Mangrove Point Clubhouse, 1 Mangrove Way");
  await expect(notice.getByRole("link", { name: LINK })).toHaveAttribute("href", LINK);
  await expect(notice).toContainText(PHONE);
  await expectAxeClean(page);
});

/** The login an address belongs to. */
async function managerId(email: string): Promise<string | undefined> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string }>`select id from people.login_for_email(${email})`.execute(tx);
    return rows[0]?.id;
  });
}
