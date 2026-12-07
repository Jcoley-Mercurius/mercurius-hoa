import { test, type Page } from "@playwright/test";
import { sql } from "kysely";

import { meetingWhen } from "@/lib/meetings";
import { createAssociation, editAssociationRecord, launchSite } from "@/server/associations/commands";
import { addDays, localDate } from "@/server/clock/calendar";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import { inviteManager } from "@/server/people/invitations";
import { STAFF, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 24: Members' Meeting Notices (D-075, D-077, D-079, D-080). The Manager
 * drafts a special Members' Meeting with a governing-document amendment item, sees
 * its two deadlines, is refused Publish until its purposes are stated, publishes
 * it, and uploads the signed affidavit. The Notices Page shows the purposes and
 * never the affidavit. The server runs on the real clock, so the meeting is set
 * from today.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });
const EASTERN = "America/New_York";

/** A day from today in US Eastern, YYYY-MM-DD. */
const day = (days: number) => localDate(addDays(new Date(), days, EASTERN), EASTERN);

const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.4\n% ${name}\n%%EOF\n`) });

const PURPOSES = "To vote on amending the Declaration's parking restrictions.";

test("a Manager publishes a special Members' Meeting with its purposes, and keeps its affidavit", async ({ page }) => {
  const { associationId, subdomain } = await liveAssociation(page);

  // ---- A special meeting three weeks out, its purposes left for later ----
  const meetingTime = { meetingDate: day(21), startTime: "19:00" };
  await page.goto(address("app", `/associations/${associationId}/notices`));
  const start = page.getByRole("region", { name: "New Notice" });
  await start.getByLabel("Meeting", { exact: true }).selectOption("members_meeting");
  await start.getByLabel("Kind of meeting").selectOption("special");
  await expect(start.getByLabel("Purposes of the special meeting")).toBeVisible();
  await start.getByLabel("Date").fill(meetingTime.meetingDate);
  await start.getByLabel("Start time").fill(meetingTime.startTime);
  await start.getByLabel("Place").fill("Egret Point Clubhouse, 12 Egret Point Drive");
  await start.getByRole("button", { name: "Start a draft" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "Members' Meeting Notice" })).toBeVisible();
  await expect(page.getByText(`Special Members' Meeting: ${meetingWhen(meetingTime)}`)).toBeVisible();
  // Two deadlines: the website's 14 days, and the bylaws' delivery period (L-12).
  const deadlines = page.getByRole("region", { name: "Calculated deadlines (working reading)" });
  await expect(deadlines).toContainText("On the website");
  await expect(deadlines).toContainText("14 days before the meeting starts (§ 720.303(4)(b)1.l)");
  await expect(deadlines).toContainText("Delivered to owners");
  await expect(deadlines).toContainText("Publishing here doesn't do that (L-14)");
  // The bylaws are silent by default, so the affidavit is asked for (L-15).
  const affidavit = page.getByRole("region", { name: "Notice affidavit" });
  await expect(affidavit).toContainText("Upload it once it is signed.");
  await expect(affidavit).toContainText("No affidavit uploaded yet.");
  await expectAxeClean(page);

  // ---- A governing-document amendment item, with its full text, posted by default ----
  const agenda = page.getByRole("region", { name: "Agenda" });
  const addItem = agenda.getByRole("form", { name: "Add an item" });
  // A Members' Meeting has no Board Meeting flags.
  await expect(addItem.getByRole("group", { name: "Flags" })).toHaveCount(0);
  await addItem.getByLabel("Kind of item").selectOption("governing_document_amendment");
  const amendmentTitle = "Amend the Declaration's parking restrictions";
  await addItem.getByLabel("Title", { exact: true }).fill(amendmentTitle);
  await addItem.getByLabel("Document title").fill("Full text of the parking amendment");
  await addItem.getByLabel("Document", { exact: true }).setInputFiles(pdf("Parking amendment.pdf"));
  await addItem.getByRole("button", { name: "Add item" }).click();
  const documents = agenda.getByRole("list", { name: `Documents: ${amendmentTitle}` }).getByRole("listitem");
  await expect(documents.first()).toContainText("Full text of the parking amendment");
  await expect(documents.first()).toContainText("To be posted to the Owner Area by");
  await expect(documents.first()).not.toContainText("Board Packet");

  // ---- Publish is refused until the purposes are stated (§ 720.306(4)) ----
  const meeting = page.getByRole("region", { name: "Meeting", exact: true });
  await meeting.getByLabel("Authorising director").fill("Avery Director");
  await meeting.getByRole("button", { name: "Save meeting details" }).click();
  await expect(meeting.getByRole("status")).toHaveText("Saved.");
  const publish = page.getByRole("region", { name: "Publish", exact: true });
  await publish.getByRole("button", { name: "Publish Notice" }).click();
  await expect(publish.getByRole("alert")).toContainText("State the purposes of the special meeting before publishing.");

  await meeting.getByLabel("Purposes of the special meeting").fill(PURPOSES);
  await meeting.getByRole("button", { name: "Save meeting details" }).click();
  await expect(meeting.getByRole("status")).toHaveText("Saved.");
  await publish.getByRole("button", { name: "Publish Notice" }).click();
  await expect(page.getByRole("region", { name: "Publication history" })).toContainText("On time");
  await expect(page.getByRole("region", { name: /^As published/ })).toContainText(PURPOSES);

  // ---- Ticket 28: the notice duties outside the app, set by the notice settings (D-079) ----
  const duties = page.getByRole("region", { name: "Notice duties outside the app" });
  const lines = duties.getByRole("list", { name: "Notice duties" }).getByRole("listitem");
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(0)).toContainText("Give actual notice to owners");
  await expect(lines.nth(0)).toContainText("Not ticked yet");
  await expect(lines.nth(1)).toContainText("Upload the notice affidavit");
  const tick = lines.nth(0).getByRole("form", { name: "Tick done: Give actual notice to owners" });
  await tick.getByRole("button", { name: "Tick done" }).click();
  // Ticked, the line closes: its form goes and it shows the record instead.
  await expect(lines.nth(0).getByText(/^Done on .+, ticked by Sam Egret/)).toBeVisible();
  await expect(tick).toHaveCount(0);

  // The printable Notice and the mailing list download as PDFs.
  for (const path of ["print", "mailing-list"]) {
    const action = (await duties.locator(`form[action$="/${path}"]`).getAttribute("action"))!;
    const response = await page.evaluate(async (url) => {
      const response = await fetch(url, { method: "POST", body: new FormData() });
      return { status: response.status, type: response.headers.get("content-type"), start: (await response.text()).slice(0, 5) };
    }, action);
    expect(response).toEqual({ status: 200, type: "application/pdf", start: "%PDF-" });
  }

  // ---- The signed affidavit, kept in the Workspace ----
  const affidavitForm = affidavit.getByRole("form", { name: "Upload the signed affidavit" });
  await affidavitForm.getByLabel("Signed affidavit").setInputFiles(pdf("Affidavit of mailing.pdf"));
  await affidavitForm.getByRole("button", { name: "Upload affidavit" }).click();
  await expect(affidavitForm.getByRole("status")).toHaveText("Affidavit kept.");
  const kept = affidavit.getByRole("list", { name: "Affidavits" }).getByRole("listitem");
  await expect(kept).toHaveCount(1);
  await expect(kept.first()).toContainText("Affidavit of mailing.pdf (version 1, current): uploaded");
  await expect(kept.first()).toContainText("by Sam Egret");
  await expect(lines.nth(1)).toContainText("Uploaded");
  await expectAxeClean(page);

  // ---- The Notices Page shows the purposes, and nothing of the affidavit ----
  await page.goto(address(subdomain, "/notices"));
  const notice = page.getByRole("article", { name: `Special Members' Meeting: ${meetingWhen(meetingTime)}` });
  await expect(notice.getByRole("heading", { name: "Purposes of the special meeting" })).toBeVisible();
  await expect(notice).toContainText(PURPOSES);
  await expect(page.getByRole("main")).not.toContainText(/Affidavit|Avery Director|Sam Egret/);
  await expectAxeClean(page);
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
  const manager: Actor = { kind: "manager", id: (await loginId(email))!, name: "Sam Egret" };
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Egret Point", firmName: "Gulfside Management", firmPhone: "(239) 555-0123" },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: "Avery Director" });
  return { associationId, subdomain };
}

/** The login an address belongs to. */
async function loginId(email: string): Promise<string | undefined> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string }>`select id from people.login_for_email(${email})`.execute(tx);
    return rows[0]?.id;
  });
}
