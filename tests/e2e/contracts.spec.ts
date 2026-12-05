import { writeFile } from "node:fs/promises";

import { test, type Locator, type Page } from "@playwright/test";
import { sql } from "kysely";

import { formatCalendarDate } from "@/lib/format";
import { createAssociation, editAssociationRecord, launchSite } from "@/server/associations/commands";
import { addDays, localDate } from "@/server/clock/calendar";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import { inviteOwner } from "@/server/owner-area/invitations";
import { inviteManager } from "@/server/people/invitations";
import { applyRosterUpload } from "@/server/roster/commands";
import { getRoster } from "@/server/roster/queries";
import { ROSTER_TEMPLATE } from "@/server/roster/roster-csv";
import { fictionalPdf } from "@/seed/pdf";
import { PASSWORD, STAFF, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 22: the Manager enters the management agreement with Save and add
 * another, then a landscape Contract with its value, and Publishes its document
 * after the (5)(g) confirmation. She renews it without a 30-day cancellation
 * right, which is recorded with its warning, and re-bids it as a new Bid Request
 * with the scope copied and Gulfline marked Incumbent. A Parcel Owner sees the
 * list of current contracts: party, subject, dates, 30-day cancellation and the
 * document link, never a value. axe runs on the Contracts screen, a Contract,
 * the re-bid form and the owner list.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });
const PARCEL = "99-47-24-01-00300.0010";
const EASTERN = "America/New_York";
const SIGNED = fictionalPdf({ title: "Landscape maintenance agreement", paragraphs: ["Gulfline maintains the common areas."] });

test("a Manager enters, publishes, renews and re-bids a Contract, and a Parcel Owner sees the list without values", async ({
  page,
  browser,
}, testInfo) => {
  const { associationId, subdomain, manager, adaId } = await launchedAssociation(page);
  const signedPath = testInfo.outputPath("signed.pdf");
  await writeFile(signedPath, SIGNED);

  // ---- The Contracts screen ----
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Contracts" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Contracts" })).toBeVisible();
  await expect(page.getByRole("region", { name: "On the list now" })).toContainText("No current Contracts.");
  await expectAxeClean(page);

  // ---- Save and add another (D-143): the management agreement, no end date, no value ----
  const enter = page.getByRole("form", { name: "Enter a Contract" });
  await fillDetails(enter, {
    party: "Bayline Community Management",
    subject: "Management agreement",
    signedOn: day(-1100),
    startsOn: day(-1090),
    thirtyDay: "No",
  });
  await enter.getByLabel("Signed contract").setInputFiles(signedPath);
  await enter.getByRole("button", { name: "Save and add another" }).click();
  await expect(enter.getByRole("status")).toContainText("Saved Bayline Community Management's contract. Enter the next one.");
  await expect(enter.getByLabel("Party")).toHaveValue("");
  await expect(page.getByRole("region", { name: "On the list now" })).toContainText("Bayline Community Management");

  // ---- Then Gulfline, with a value: Save opens it ----
  await fillDetails(enter, {
    party: "Gulfline Grounds LLC",
    subject: "Common-area landscape maintenance",
    signedOn: day(-320),
    startsOn: day(-304),
    endsOn: day(60),
    value: "58,800",
    thirtyDay: "Yes",
  });
  await enter.getByLabel("Signed contract").setInputFiles(signedPath);
  await enter.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Gulfline Grounds LLC: Common-area landscape maintenance" })).toBeVisible();
  await expect(page.getByText("On the Owner Area's list of current contracts.")).toBeVisible();
  await expect(page.getByText("$58,800 (never shown to owners)")).toBeVisible();
  await expectAxeClean(page);

  // ---- Publish its document after the (5)(g) confirmation (D-047, D-088) ----
  const publish = page.getByRole("form", { name: "Publish the document" });
  await publish.getByLabel("Authorising director").fill("Ruth Alvarez");
  await publish.getByRole("button", { name: "Publish to the Owner Area" }).click();
  await expect(publish.getByRole("alert")).toContainText("Confirm every item on the (5)(g) checklist");
  await expectAxeClean(page);
  for (const box of await publish.getByRole("checkbox").all()) await box.check();
  await publish.getByRole("button", { name: "Publish to the Owner Area" }).click();
  await expect(page.getByText(/by Sam Egret, authorised by Ruth Alvarez, after the \(5\)\(g\) confirmation/)).toBeVisible();

  // ---- Renew without a 30-day cancellation right: recorded, with its warning (D-049) ----
  const renew = page.getByRole("form", { name: "Record a renewal" });
  await renew.getByLabel("New end date").fill(day(425));
  await renew.getByLabel("Renewal signed on").fill(day(0));
  await renew.getByRole("group", { name: "Can the Board cancel on 30 days' notice?" }).getByLabel("No").check();
  await renew.getByLabel("Authorising director").fill("Ruth Alvarez");
  await renew.getByLabel("Signed renewal").setInputFiles(signedPath);
  await renew.getByRole("button", { name: "Record renewal" }).click();
  await expect(renew.getByRole("status")).toContainText("Renewal recorded. This renewal doesn't let the Board cancel");
  await expect(page.getByRole("region", { name: "History" })).toContainText(
    "Warning recorded: This renewal doesn't let the Board cancel on 30 days' notice",
  );
  await expect(page.getByText("Owners see an earlier document.")).toBeVisible();
  await expectAxeClean(page);

  // ---- Re-bid (D-049, D-051) ----
  await page.getByRole("link", { name: "Re-bid this Contract" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Re-bid Gulfline Grounds LLC's contract" })).toBeVisible();
  await expect(page.getByLabel("Scope", { exact: true })).toHaveValue("Common-area landscape maintenance");
  await expect(page.getByLabel("Incumbent's contract ends (optional)")).toHaveValue(day(425));
  await expectAxeClean(page);
  await page.getByLabel("Title").fill("Common-area landscape maintenance, re-bid");
  await page.getByLabel("Bids due").fill(day(20));
  await page.getByRole("group", { name: "Competitive Bids required?" }).getByLabel("Yes").check();
  await page.getByLabel("Scope Lines").fill("Mowing, edging, blowing\nAnnual mulch");
  await page.getByLabel("Contact name").fill("Terry Okafor");
  await page.getByRole("button", { name: "Open the re-bid" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "Common-area landscape maintenance, re-bid" })).toBeVisible();
  await expect(page.getByText("Re-bid of Gulfline Grounds LLC's contract (Common-area landscape maintenance)")).toBeVisible();
  await expect(page.getByRole("list", { name: "Scope Lines" }).getByRole("listitem")).toHaveCount(2);
  await expect(page.getByRole("list", { name: "Candidates" })).toContainText("Gulfline Grounds LLC");
  await expect(page.getByRole("list", { name: "Candidates" })).toContainText("Incumbent");

  // ---- Ada reads the list of current contracts (D-086; L-4) ----
  const owner = await signedInOwner(await (await browser.newContext()).newPage(), { associationId, subdomain, manager, adaId });
  await owner.getByRole("navigation", { name: "Owner Area" }).getByRole("link", { name: "Current contracts" }).click();
  await expect(owner).toHaveURL(address(subdomain, "/owner-area/contracts"));
  const list = owner.getByRole("table", { name: "Current executory contracts" });
  await expect(list.getByRole("row", { name: /Bayline Community Management/ })).toContainText("No fixed end date");
  await expect(list.getByRole("row", { name: /Bayline Community Management/ })).toContainText("Not posted");
  const gulfline = list.getByRole("row", { name: /Gulfline Grounds LLC/ });
  await expect(gulfline).toContainText(formatCalendarDate(day(425)));
  await expect(gulfline.getByRole("link", { name: "Contract with Gulfline Grounds LLC" })).toBeVisible();
  await expect(owner.locator("main")).not.toContainText(/\$|58,800|value|Ruth Alvarez|Sam Egret/i);
  await expectAxeClean(owner);
});

async function fillDetails(
  form: Locator,
  details: {
    party: string;
    subject: string;
    signedOn: string;
    startsOn: string;
    endsOn?: string;
    value?: string;
    thirtyDay: "Yes" | "No";
  },
) {
  await form.getByLabel("Party").fill(details.party);
  await form.getByLabel("Subject").fill(details.subject);
  await form.getByLabel("Signed on").fill(details.signedOn);
  await form.getByLabel("Starts on").fill(details.startsOn);
  if (details.endsOn) await form.getByLabel("Ends on (optional)").fill(details.endsOn);
  if (details.value) await form.getByLabel("First-year value (optional)").fill(details.value);
  await form.getByRole("group", { name: "Can the Board cancel on 30 days' notice?" }).getByLabel(details.thirtyDay).check();
}

/** A calendar date in Eastern time, days from today. */
function day(days: number): string {
  return localDate(addDays(new Date(), days, EASTERN), EASTERN);
}

async function launchedAssociation(page: Page) {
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
  const roster = [ROSTER_TEMPLATE.trim(), [PARCEL, "1 Egret Run", "Ada Lovelace", "1 Egret Run", ...Array(6).fill("")].join(",")];
  await run(applyRosterUpload, manager, { associationId, csv: roster.join("\r\n") });
  await run(launchSite, manager, { associationId, authorisingDirector: "Avery Director" });
  const adaId = (await getRoster(database, associationId)).owners.find((o) => o.name === "Ada Lovelace")!.id;
  return { associationId, subdomain, manager, adaId };
}

/** Ada, invited by the Manager, accepts in her own browser and signs in on the Association's address. */
async function signedInOwner(
  owner: Page,
  { associationId, subdomain, manager, adaId }: { associationId: string; subdomain: string; manager: Actor; adaId: string },
): Promise<Page> {
  const email = uniqueEmail("ada", "example.com");
  await run(inviteOwner, manager, { associationId, person: { ownerId: adaId }, email });
  await owner.goto(mailer.linksTo(email).find((url) => url.includes("/invitation/"))!);
  await owner.getByRole("checkbox", { name: /^I own Parcel/ }).check();
  await owner.getByLabel("Choose a password").fill(PASSWORD);
  await owner.getByRole("button", { name: "Accept and set up my login" }).click();
  await expect(owner).toHaveURL(address(subdomain, "/sign-in?accepted=1"));
  await owner.getByLabel("E-mail address").fill(email);
  await owner.getByLabel("Password").fill(PASSWORD);
  await owner.getByRole("button", { name: "Sign in" }).click();
  await expect(owner).toHaveURL(address(subdomain, "/owner-area"));
  return owner;
}

/** The login an address belongs to. */
async function loginId(email: string): Promise<string | undefined> {
  return database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ id: string }>`select id from people.login_for_email(${email})`.execute(tx);
    return rows[0]?.id;
  });
}
