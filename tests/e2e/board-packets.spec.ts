import { createHash } from "node:crypto";

import { test, type Locator, type Page } from "@playwright/test";
import { sql } from "kysely";
import { PDFDocument } from "pdf-lib";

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
 * Ticket 25: a Manager produces a Board Packet from a Board Meeting's Notice
 * and downloads it (D-054, D-055, D-129); a second version leaves the first
 * downloading unchanged. A draft Notice has no packet yet. Ticket 27: each
 * download is a send, and a share link opens one version for the directors
 * with no login, uncached and unindexed, counts its opens, and stops when
 * turned off; an agenda correction marks the version sent (D-082, D-127).
 * The server runs on the real clock, so the meeting is set from today.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });
const EASTERN = "America/New_York";

/** A day from today in US Eastern, YYYY-MM-DD. */
const day = (days: number) => localDate(addDays(new Date(), days, EASTERN), EASTERN);

/** A live Association, its signed-in Manager, and a draft Board Meeting Notice 10 days from now. */
async function draftBoardMeeting(page: Page) {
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
  const { noticeId } = await run(createNotice, manager, {
    associationId,
    meetingType: "board_meeting",
    details: { meetingDate: day(10), startTime: "18:30", place: "Clubhouse", authorisingDirector: "Avery Director" },
  });
  await run(addAgendaItem, manager, { associationId, noticeId, title: "Clubhouse roof repair" });
  const notice = address("app", `/associations/${associationId}/notices/${noticeId}`);
  return { associationId, manager, noticeId, notice };
}

test("a Manager produces a Board Packet and downloads each version unchanged", async ({ page }) => {
  const { associationId, manager, noticeId, notice } = await draftBoardMeeting(page);

  // ---- A draft has no packet yet ----
  await page.goto(notice);
  const packet = page.getByRole("region", { name: "Board Packet" });
  await expect(packet).toContainText("Publish the Notice first: the Board Packet prints the agenda as published.");
  await expect(packet).toContainText("never posted to the Owner Area or the Notices Page");
  await expect(packet.getByRole("button")).toHaveCount(0);

  // ---- Published: produce version 1 ----
  await run(publishNotice, manager, { associationId, noticeId });
  await page.reload();
  await packet.getByRole("button", { name: "Produce the Board Packet" }).click();
  // The produce form's status comes first; each version's share-link form has its own.
  await expect(packet.getByRole("status").first()).toHaveText("Board Packet version 1 produced.", { timeout: 60_000 });
  const versions = packet.getByRole("heading", { level: 3 });
  await expect(versions).toHaveText(["Version 1"]);
  const first = packet.getByRole("region", { name: "Version 1", exact: true });
  await expect(first).toContainText("by Sam Egret, from Notice version 1.");
  await expect(first).toContainText("Not sent yet.");
  await expectAxeClean(page);

  const original = await download(page, first);
  expect(original.status).toBe(200);
  expect(original.contentType).toBe("application/pdf");
  expect(original.disposition).toMatch(/^attachment/);
  const pdf = await PDFDocument.load(original.bytes);
  expect(pdf.getTitle()).toMatch(/^Board Packet: Egret Point Homeowners' Association, Inc\., Board Meeting, /);

  // ---- The download is a send ----
  await page.reload();
  await expect(first).toContainText("PDF downloaded by Sam Egret");

  // ---- Version 2 is new; version 1 downloads unchanged ----
  await packet.getByRole("button", { name: "Produce version 2" }).click();
  await expect(packet.getByRole("status").first()).toHaveText("Board Packet version 2 produced.", { timeout: 60_000 });
  await expect(versions).toHaveText(["Version 2", "Version 1"]);
  const again = await download(page, first);
  expect(sha256(again.bytes)).toBe(sha256(original.bytes));
  await expectAxeClean(page);
});

test("a share link opens the version for the directors until the Manager turns it off", async ({ page, browser }) => {
  const { associationId, manager, noticeId, notice } = await draftBoardMeeting(page);
  await run(publishNotice, manager, { associationId, noticeId });
  await page.goto(notice);
  const packet = page.getByRole("region", { name: "Board Packet" });
  await packet.getByRole("button", { name: "Produce the Board Packet" }).click();
  await expect(packet.getByRole("status").first()).toHaveText("Board Packet version 1 produced.", { timeout: 60_000 });
  const version = packet.getByRole("region", { name: "Version 1", exact: true });

  // ---- Created with the default expiry, and shown this once ----
  await expect(version.getByRole("radio", { name: "7 days after the meeting" })).toBeChecked();
  await version.getByRole("button", { name: "Create a share link to version 1" }).click();
  await expect(version.getByRole("status")).toHaveText(`Share link created. It works until the end of ${longDate(day(17))}.`);
  const field = version.getByRole("textbox", { name: "Share link to version 1" });
  const link = await field.inputValue();
  expect(link).toMatch(new RegExp(`^${address("app", "/p/").replace(/[.]/g, "\\.")}[A-Za-z0-9_-]{22}$`));
  await expectAxeClean(page);

  // ---- A director opens it with no login: never cached, never indexed ----
  const director = await browser.newContext();
  const viewer = await director.newPage();
  const opened = await viewer.goto(link);
  expect(opened?.status()).toBe(200);
  expect(opened?.headers()["cache-control"]).toContain("no-store");
  expect(opened?.headers()["x-robots-tag"]).toContain("noindex");
  expect(opened?.headers()["referrer-policy"]).toBe("no-referrer");
  await expect(viewer.getByRole("heading", { level: 1, name: "Board Packet" })).toBeVisible();
  await expect(viewer.getByRole("main")).toContainText("Egret Point Homeowners' Association, Inc.");
  await expect(viewer.getByRole("main")).toContainText("Contains Official Records: for directors, not for posting.");
  await expect(viewer.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expectAxeClean(viewer);

  // Its PDF is the frozen version, to view or to save.
  const shared = await fetchFrom(viewer, (await viewer.getByRole("link", { name: "Download the Board Packet" }).getAttribute("href"))!);
  expect(shared.status).toBe(200);
  expect(shared.cacheControl).toContain("no-store");
  expect(shared.robots).toContain("noindex");
  expect(shared.disposition).toMatch(/^attachment/);
  const frozen = await download(page, version);
  expect(sha256(shared.bytes)).toBe(sha256(frozen.bytes));
  const inline = await fetchFrom(viewer, (await viewer.getByRole("link", { name: "Open the Board Packet" }).getAttribute("href"))!);
  expect(inline.disposition).toMatch(/^inline/);

  // ---- The Manager sees the open count, with nothing about who ----
  await viewer.reload();
  await page.reload();
  const links = version.getByRole("table", { name: "Share links to version 1" });
  await expect(links.getByRole("row")).toHaveCount(2);
  await expect(links.getByRole("row").nth(1).getByRole("cell").nth(1)).toHaveText("2");
  await expect(links.getByRole("row").nth(1)).toContainText("Working");
  await expect(version).toContainText("Share link created by Sam Egret");

  // ---- A correction to the agenda marks the version as sent with the old agenda ----
  await run(addAgendaItem, manager, { associationId, noticeId, title: "Pool resurfacing" });
  await run(publishNotice, manager, { associationId, noticeId });
  await page.reload();
  await expect(version).toContainText("Agenda changed since sent");
  await expect(packet).toContainText("Agenda changed since version 1 was sent. Produce version 2");
  await expect(packet.getByRole("button", { name: "Produce version 2" })).toBeVisible();

  // ---- Turned off, it stops at once ----
  await links.getByRole("button", { name: "Turn off" }).click();
  await expect(links.getByRole("row").nth(1)).toContainText("Turned off");
  await expect(links.getByRole("button", { name: "Turn off" })).toHaveCount(0);
  await viewer.reload();
  await expect(viewer.getByRole("heading", { level: 1, name: "This link has been turned off" })).toBeVisible();
  await expect(viewer.getByRole("main")).not.toContainText("Egret Point");
  await expectAxeClean(viewer);
  expect((await fetchFrom(viewer, shared.path)).status).toBe(404);
  await director.close();
});

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** A version's PDF, downloaded as its form posts it, with the page's session: Node can't resolve *.localhost, the browser can. */
async function download(page: Page, version: Locator) {
  const action = (await version.locator('form[action$="/download"]').getAttribute("action"))!;
  return fetchFrom(page, action, "POST");
}

/** A response fetched from within a page, as its browser would. */
async function fetchFrom(page: Page, path: string, method = "GET") {
  const response = await page.evaluate(
    async ([url, verb]) => {
      const response = await fetch(url!, { method: verb });
      return {
        status: response.status,
        contentType: response.headers.get("content-type"),
        disposition: response.headers.get("content-disposition"),
        cacheControl: response.headers.get("cache-control"),
        robots: response.headers.get("x-robots-tag"),
        bytes: [...new Uint8Array(await response.arrayBuffer())],
      };
    },
    [path, method],
  );
  return { ...response, path, bytes: new Uint8Array(response.bytes) };
}

/** A YYYY-MM-DD date as the app writes it: "December 14, 2026". */
const longDate = (date: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "long" }).format(new Date(`${date}T00:00:00Z`));

/** The login an address belongs to. */
async function managerId(email: string): Promise<string | undefined> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string }>`select id from people.login_for_email(${email})`.execute(tx);
    return rows[0]?.id;
  });
}
