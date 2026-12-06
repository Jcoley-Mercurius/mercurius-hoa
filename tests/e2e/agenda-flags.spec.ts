import { test, type Page } from "@playwright/test";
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
 * Ticket 06: a Manager flags Board Meeting Agenda Items, adds a conflict item with
 * its contract and a closed session, and publishes an emergency meeting (D-076,
 * D-078, L-24). The server runs on the real clock, so meetings are set from today.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });
const EASTERN = "America/New_York";

/** A day from today in US Eastern, YYYY-MM-DD. */
const day = (days: number) => localDate(addDays(new Date(), days, EASTERN), EASTERN);

const PDF = { name: "contract.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF\n") };

test("a Manager flags agenda items, notices a closed session and publishes an emergency meeting", async ({ page }) => {
  const { associationId, subdomain } = await liveAssociation(page);

  // ---- A draft three weeks out ----
  const inThreeWeeks = { meetingDate: day(21), startTime: "18:30" };
  await page.goto(address("app", `/associations/${associationId}/notices`));
  const start = page.getByRole("region", { name: "New Board Meeting Notice" });
  await start.getByLabel("Date").fill(inThreeWeeks.meetingDate);
  await start.getByLabel("Start time").fill(inThreeWeeks.startTime);
  await start.getByLabel("Place").fill("Egret Point Clubhouse, 12 Egret Point Drive");
  await start.getByRole("button", { name: "Start a draft" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Board Meeting Notice" })).toBeVisible();

  const deadline = page.getByRole("region", { name: "Calculated deadline (working reading)" });
  const agenda = page.getByRole("region", { name: "Agenda" });
  const addItem = agenda.getByRole("form", { name: "Add an item" });
  // The agenda's own items, not the document rows nested in them.
  const items = agenda
    .getByRole("list", { name: "Agenda Items" })
    .locator(":scope > li")
    .filter({ has: page.locator("details") });
  await expect(deadline).toContainText("48 hours before the meeting starts");

  // ---- A special assessment: the deadline becomes 14 days ----
  await addItem.getByLabel("Title").fill("Special assessment for the north lake seawall");
  await addItem.getByLabel("Assessment", { exact: true }).selectOption("special");
  await addItem.getByLabel("Nature of the assessment").fill("$1,250 per parcel to repair the north lake seawall.");
  await addItem.getByRole("button", { name: "Add item" }).click();
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText(
    "Assessment: A special assessment will be considered. Nature of the assessment: $1,250 per parcel",
  );
  await expect(deadline).toContainText("14 days before the meeting starts");
  await expect(deadline).toContainText("14 days because the agenda has a special assessment");

  // ---- An owner petition, with its 60-day "place by" date ----
  await addItem.getByLabel("Title").fill("Speed humps on Egret Run");
  await addItem.getByLabel("Owner petition (14 days)").check();
  await addItem.getByLabel("Date the petition was received").fill(day(-10));
  await addItem.getByRole("button", { name: "Add item" }).click();
  await expect(items).toHaveCount(2);
  await expect(items.nth(1)).toContainText("Owner petition: Placed on the agenda by petition of the members.");
  await expect(items.nth(1)).toContainText("Place it on an agenda by");
  await expect(deadline).toContainText("a special assessment and an owner petition");
  await expectAxeClean(page);

  // ---- A Manager conflict item can't be saved without its contract ----
  const conflictTitle = "Pressure-washing contract with Gulf Coast Clean LLC";
  await addItem.getByLabel("Title", { exact: true }).fill(conflictTitle);
  await addItem.getByLabel("Kind of item").selectOption("manager_conflict");
  await addItem
    .getByLabel("Description of the proposed activity")
    .fill("Award the 2027 pressure-washing of the common sidewalks to Gulf Coast Clean LLC for $8,400.");
  await addItem.getByLabel("Conflict of interest disclosure").fill("The Manager's brother-in-law owns Gulf Coast Clean LLC.");
  await addItem.getByLabel("Document title").fill("Proposed pressure-washing contract");
  await addItem.getByRole("button", { name: "Add item" }).click();
  await expect(addItem.getByRole("alert")).toContainText("Attach a copy of every contract and transactional document");
  await expect(items).toHaveCount(2);

  await addItem.getByLabel("Document", { exact: true }).setInputFiles(PDF);
  await addItem.getByRole("button", { name: "Add item" }).click();
  await expect(items).toHaveCount(3);
  const conflict = items.nth(2);
  await expect(conflict).toContainText("Possible conflict of interest: The Manager's brother-in-law owns Gulf Coast Clean LLC.");
  await expect(conflict).toContainText("two-thirds of all directors present");
  await expect(conflict.getByRole("list", { name: `Documents: ${conflictTitle}` })).toContainText(
    "Proposed pressure-washing contract",
  );

  // ---- A closed session, with a privileged document attached ----
  const closedTitle = "Litigation update: Egret Point HOA v. Bayside Paving";
  await addItem.getByLabel("Title", { exact: true }).fill(closedTitle);
  await addItem.getByLabel("Kind of item").selectOption("closed_session");
  await addItem.getByLabel("Closed session for").selectOption("attorney_litigation");
  await addItem.getByRole("button", { name: "Add item" }).click();
  await expect(items).toHaveCount(4);
  const closed = items.nth(3);
  await expect(closed).toContainText(
    "Closed session: A meeting with the Association's attorney about proposed or pending litigation.",
  );
  await closed.getByText("Attach a document").click();
  await closed.getByLabel("Document title").fill("Counsel's privileged memorandum");
  await closed.getByLabel("Document", { exact: true }).setInputFiles(PDF);
  await closed.getByRole("button", { name: "Attach document" }).click();
  await expect(closed.getByRole("list", { name: `Documents: ${closedTitle}` })).toContainText(
    "Counsel's privileged memorandum",
  );
  // A closed-session document goes in the Board Packet only, and can't be posted (L-24).
  await expect(closed).toContainText("In the Board Packet. Never posted: closed session.");
  await expect(closed.locator("summary", { hasText: "Post to the Owner Area" })).toHaveCount(0);
  await expectAxeClean(page);

  // ---- Publish, on time for 14 days ----
  const meeting = page.getByRole("region", { name: "Meeting" });
  await meeting.getByLabel("Authorising director").fill("Avery Director");
  await meeting.getByRole("button", { name: "Save meeting details" }).click();
  await expect(meeting.getByRole("status")).toHaveText("Saved.");
  const publish = page.getByRole("region", { name: "Publish" });
  await expect(publish).not.toContainText(/\blate\b/);
  await publish.getByRole("button", { name: "Publish Notice" }).click();
  await expect(page.getByRole("region", { name: "Publication history" })).toContainText("On time");

  // The Notices Page prints the statements and names the closed session's subject,
  // but carries no documents.
  await page.goto(address(subdomain, "/notices"));
  const flagged = page.getByRole("article", { name: `Board Meeting: ${meetingWhen(inThreeWeeks)}` });
  await expect(flagged).toContainText(
    "Assessment: A special assessment will be considered. Nature of the assessment: $1,250 per parcel to repair the north lake seawall.",
  );
  await expect(flagged).toContainText(
    "Owner petition: Placed on the agenda by petition of the members. Each member may speak on this item for at least 3 minutes",
  );
  await expect(flagged).toContainText("Possible conflict of interest: The Manager's brother-in-law owns Gulf Coast Clean LLC.");
  await expect(flagged).toContainText(closedTitle);
  await expect(flagged).toContainText("Closed session: A meeting with the Association's attorney");
  await expect(page.getByRole("main")).not.toContainText(/memorandum|Proposed pressure-washing contract|two-thirds/);
  await expectAxeClean(page);

  // ---- An emergency meeting tomorrow ----
  const reason = "A burst water main has flooded the clubhouse; the Board must approve emergency repairs.";
  const tomorrow = { meetingDate: day(1), startTime: "10:00" };
  await page.goto(address("app", `/associations/${associationId}/notices`));
  await start.getByLabel("Kind of meeting").selectOption("emergency");
  await start.getByLabel("Date").fill(tomorrow.meetingDate);
  await start.getByLabel("Start time").fill(tomorrow.startTime);
  await start.getByLabel("Place").fill("Egret Point pool deck");
  await start.getByRole("button", { name: "Start a draft" }).click();
  await expect(start.getByRole("alert")).toContainText("Give the reason for meeting in an emergency.");
  await start.getByLabel("Reason for the emergency").fill(reason);
  await start.getByRole("button", { name: "Start a draft" }).click();

  await expect(page.getByRole("list", { name: "Status" })).toContainText("Emergency meeting");
  await expect(deadline).toContainText("No deadline: emergency meeting");
  await expect(deadline).toContainText(reason);
  await addItem.getByLabel("Title").fill("Emergency repairs to the clubhouse water main");
  await addItem.getByRole("button", { name: "Add item" }).click();
  await expect(items).toHaveCount(1);
  await meeting.getByLabel("Authorising director").fill("Avery Director");
  await meeting.getByRole("button", { name: "Save meeting details" }).click();
  await expect(meeting.getByRole("status")).toHaveText("Saved.");
  await expect(publish).not.toContainText(/\blate\b/);
  await publish.getByRole("button", { name: "Publish Notice" }).click();
  await expect(page.getByRole("region", { name: "Publication history" })).toContainText("On time");
  await expectAxeClean(page);

  // Labelled "Emergency meeting" publicly, without the reason.
  await page.goto(address(subdomain, "/notices"));
  await expect(
    page.getByRole("article", { name: `Board Meeting (Emergency meeting): ${meetingWhen(tomorrow)}` }),
  ).toContainText("Emergency repairs to the clubhouse water main");
  await expect(page.getByRole("main")).not.toContainText("burst water main");
  await page.goto(address(subdomain));
  await expect(page.getByRole("region", { name: "Meeting notices" })).toContainText(
    `Next meeting Board Meeting (Emergency meeting): ${meetingWhen(tomorrow)}`,
    { useInnerText: true },
  );
  await expect(page.locator("body")).not.toContainText("burst water main");
});

/** A launched Association whose Manager is signed in on `page`. */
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
  const manager = { kind: "manager" as const, id: (await managerId(email))!, name: "Sam Egret" };
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Egret Point", firmName: "Gulfside Management", firmPhone: "(239) 555-0123" },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: "Avery Director" });
  return { associationId, subdomain };
}

/** The login an address belongs to. */
async function managerId(email: string): Promise<string | undefined> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string }>`select id from people.login_for_email(${email})`.execute(tx);
    return rows[0]?.id;
  });
}
