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
 * downloading unchanged. A draft Notice has no packet yet. The server runs on
 * the real clock, so the meeting is set from today.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });
const EASTERN = "America/New_York";

/** A day from today in US Eastern, YYYY-MM-DD. */
const day = (days: number) => localDate(addDays(new Date(), days, EASTERN), EASTERN);

test("a Manager produces a Board Packet and downloads each version unchanged", async ({ page }) => {
  // ---- A live Association, its Manager, and a draft Board Meeting Notice ----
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

  // ---- A draft has no packet yet ----
  const notice = address("app", `/associations/${associationId}/notices/${noticeId}`);
  await page.goto(notice);
  const packet = page.getByRole("region", { name: "Board Packet" });
  await expect(packet).toContainText("Publish the Notice first: the Board Packet prints the agenda as published.");
  await expect(packet).toContainText("never posted to the Owner Area or the Notices Page");
  await expect(packet.getByRole("button")).toHaveCount(0);

  // ---- Published: produce version 1 ----
  await run(publishNotice, manager, { associationId, noticeId });
  await page.reload();
  await packet.getByRole("button", { name: "Produce the Board Packet" }).click();
  await expect(packet.getByRole("status")).toHaveText("Board Packet version 1 produced.", { timeout: 60_000 });
  const rows = packet.getByRole("row");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText("Sam Egret");
  await expect(rows.nth(1)).toContainText("Notice version 1");
  await expectAxeClean(page);

  const first = await download(page, packet.getByRole("link", { name: "Download version 1" }));
  expect(first.status).toBe(200);
  expect(first.contentType).toBe("application/pdf");
  const pdf = await PDFDocument.load(first.bytes);
  expect(pdf.getTitle()).toMatch(/^Board Packet: Egret Point Homeowners' Association, Inc\., Board Meeting, /);

  // ---- Version 2 is new; version 1 downloads unchanged ----
  await packet.getByRole("button", { name: "Produce version 2" }).click();
  await expect(packet.getByRole("status")).toHaveText("Board Packet version 2 produced.", { timeout: 60_000 });
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1).getByRole("rowheader")).toHaveText("2");
  const again = await download(page, packet.getByRole("link", { name: "Download version 1" }));
  expect(sha256(again.bytes)).toBe(sha256(first.bytes));
  await expectAxeClean(page);
});

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Fetched from the page, with its session: Node can't resolve *.localhost, the browser can. */
async function download(page: Page, link: Locator) {
  const href = (await link.getAttribute("href"))!;
  const response = await page.evaluate(async (path) => {
    const response = await fetch(path);
    return {
      status: response.status,
      contentType: response.headers.get("content-type"),
      bytes: [...new Uint8Array(await response.arrayBuffer())],
    };
  }, href);
  return { ...response, bytes: new Uint8Array(response.bytes) };
}

/** The login an address belongs to. */
async function managerId(email: string): Promise<string | undefined> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string }>`select id from people.login_for_email(${email})`.execute(tx);
    return rows[0]?.id;
  });
}
