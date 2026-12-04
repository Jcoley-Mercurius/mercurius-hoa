import { test, type Page } from "@playwright/test";
import { sql } from "kysely";

import { createAssociation, editAssociationRecord, launchSite } from "@/server/associations/commands";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import { inviteManager } from "@/server/people/invitations";
import { applyRosterUpload } from "@/server/roster/commands";
import { ROSTER_TEMPLATE } from "@/server/roster/roster-csv";
import { STAFF, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 15: a Parcel Owner asks for access on the public form, behind the human
 * check (D-057, D-165); when the check fails, the form points to the Management
 * Firm. The Manager records a paper request with its original, and matches and
 * grants the online one on the matching screen (D-058). The test server's check
 * is the fake every page passes, unless its token is taken out.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });

const FIRM_FALLBACK = "Can't complete this check? Contact Gulfside Management at (239) 555-0123 instead.";

test("an owner asks on the public form, and the Manager matches and grants it", async ({ page, browser }) => {
  const { associationId, subdomain } = await liveAssociation(page);

  // ---- The owner finds the form from the homepage ----
  const owner = await (await browser.newContext()).newPage();
  await owner.goto(address(subdomain, "/"));
  await owner.getByRole("link", { name: "Ask for Owner Area access" }).click();
  await expect(owner).toHaveURL(address(subdomain, "/access-request"));
  await expect(owner.getByRole("heading", { level: 1, name: "Ask for Owner Area access" })).toBeVisible();
  // The fallback is always there, beside the check (D-165).
  await expect(owner.locator("main")).toContainText(FIRM_FALLBACK);
  await expectAxeClean(owner);

  const form = owner.getByRole("form", { name: "Ask for Owner Area access" });
  const email = uniqueEmail("grace", "example.com");
  const fill = async () => {
    await form.getByLabel("Your full name").fill("Grace Hopper");
    await form.getByLabel("The property address of your Parcel").fill("5 Egret Run, Fort Myers");
    await form.getByLabel("E-mail address for your login").fill(email);
  };

  // Not ticked: refused, and what was typed comes back.
  await fill();
  await form.getByRole("button", { name: "Send my request" }).click();
  await expect(form.getByRole("alert")).toHaveText("Tick the statement to confirm that you own the Parcel and request access.");
  await expect(form.getByLabel("Your full name")).toHaveValue("Grace Hopper");
  await expectAxeClean(owner);

  // ---- A check that can't be completed points to the Management Firm, and sends nothing ----
  const statement = form.getByRole("checkbox", {
    name: "I own the Parcel at this property address and request access to the Egret Point Owner Area.",
  });
  await statement.check();
  await owner.locator('input[name="cf-turnstile-response"]').evaluate((input: HTMLInputElement) => {
    input.value = "";
  });
  await form.getByRole("button", { name: "Send my request" }).click();
  await expect(form.getByRole("alert")).toContainText(
    "We couldn't complete the check that you're a person, so your request wasn't sent.",
  );
  await expect(form.getByRole("alert")).toContainText(
    "Can't complete it? Contact Gulfside Management at (239) 555-0123 instead.",
  );
  await expect(form.getByLabel("E-mail address for your login")).toHaveValue(email);
  await expectAxeClean(owner);

  // ---- The check passes: the request is sent ----
  await statement.check();
  await form.getByRole("button", { name: "Send my request" }).click();
  await expect(owner).toHaveURL(address(subdomain, "/access-request?sent=1"));
  await expect(owner.getByRole("heading", { level: 1, name: "Your request has been sent" })).toBeVisible();
  await expectAxeClean(owner);

  // ---- The Manager records a paper request with its original ----
  const list = address("app", `/associations/${associationId}/access-requests`);
  await page.goto(list);
  await expect(page.getByRole("heading", { level: 1, name: "Access Requests" })).toBeVisible();
  const record = page.getByRole("form", { name: "Record a paper or e-mailed Access Request" });
  await record.getByLabel("Requester's full name").fill("Ada Lovelace");
  await record.getByLabel("Property address of their Parcel").fill("1 Egret Run");
  await record.getByLabel("E-mail address for their login").fill(uniqueEmail("ada", "example.com"));
  await record.getByRole("button", { name: "Record the request" }).click();
  await expect(record.getByRole("alert")).toContainText("Attach the original request");
  await record.getByLabel("The original request").setInputFiles({
    name: "ada-letter.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\nA letter asking for Owner Area access.\n%%EOF"),
  });
  await record.getByRole("button", { name: "Record the request" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Access Request from Ada Lovelace" })).toBeVisible();
  await expect(page.getByRole("status").first()).toHaveText("The request was recorded. Match it to the Roster below.");
  await expect(page.getByRole("link", { name: "Open the original request (PDF)" })).toBeVisible();

  // ---- Both wait, oldest first; Grace's is matched and granted on the matching screen ----
  await page.goto(list);
  const waiting = page.getByRole("table", { name: "Access Requests waiting or on hold, oldest first" });
  await expect(waiting.getByRole("row")).toHaveCount(3);
  await expect(waiting).toContainText("matches the Roster on name and address");
  await expectAxeClean(page);

  await waiting.getByRole("link", { name: "Grace Hopper" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Access Request from Grace Hopper" })).toBeVisible();
  await expect(page.locator("main")).toContainText(email);
  await expect(page.locator("main")).toContainText("Name and address match");
  await expectAxeClean(page);
  await page.getByRole("button", { name: "Grant to Grace Hopper" }).click();
  await expect(page.getByRole("status").first()).toHaveText(
    "Granted. A link to set up the login was e-mailed to the requester.",
  );
  await expect(page.locator("main")).toContainText("Granted to Grace Hopper");
  await expect(page.getByRole("button", { name: "Grant to Grace Hopper" })).toHaveCount(0);
  await expectAxeClean(page);

  await page.goto(list);
  await expect(page.getByRole("table", { name: "Access Requests granted or refused, latest first" })).toContainText(
    "Granted to Grace Hopper",
  );
});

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
  const manager = { kind: "manager" as const, id: (await loginId(email))!, name: "Sam Egret" };
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Egret Point", firmName: "Gulfside Management", firmPhone: "(239) 555-0123" },
  });
  const rows = [
    ["99-47-24-01-00200.0010", "1 Egret Run", "Ada Lovelace", "1 Egret Run"],
    ["99-47-24-01-00200.0020", "5 Egret Run", "Grace Hopper", "5 Egret Run"],
  ].map((cells) => [...cells, ...Array(10 - cells.length).fill("")].join(","));
  await run(applyRosterUpload, manager, { associationId, csv: [ROSTER_TEMPLATE.trim(), ...rows].join("\r\n") });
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
