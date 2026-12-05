import { writeFile } from "node:fs/promises";

import { test, type Page } from "@playwright/test";
import { sql } from "kysely";

import { createAssociation, editAssociationRecord, launchSite } from "@/server/associations/commands";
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
 * Ticket 17: a Manager uploads an Association document, sees the accessibility
 * warning on its scanned posted copy, and Publishes it after ticking the (5)(g)
 * checklist and typing the authorising director. A Parcel Owner sees every
 * section heading in statutory order, with "Not yet posted" or "None as of", the
 * document under its section and its download, and never the warning, the
 * publisher or the director. axe runs on the upload screens and the owner page.
 *
 * Ticket 18: the Manager adds an amendment under the declaration, replaces the
 * declaration with a restated version and removes the amendment with a reason.
 * The owner sees the amendment under its base, then only the current version,
 * marked "Updated", then no amendment. axe runs on the document screen with its
 * Replace, Add amendment, Remove and version history.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });
const PARCEL = "99-47-24-01-00300.0010";
const SCANNED_MINUTES = fictionalPdf({
  title: "Approved minutes of the annual meeting",
  paragraphs: ["Called to order at 7 pm."],
  text: false,
  tagged: false,
});

test("a Manager uploads and publishes an Association document, and a Parcel Owner finds it in its section", async ({
  page,
  browser,
}, testInfo) => {
  const { associationId, subdomain, manager, adaId } = await launchedAssociation(page);

  // ---- The Association documents screen ----
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Association documents" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Association documents" })).toBeVisible();
  const checklist = page.getByRole("table", { name: "Each required section and its status" });
  await expect(checklist.getByRole("row", { name: /Articles of incorporation/ })).toContainText("Missing");
  await expectAxeClean(page);

  // ---- "None as of" for k ----
  const conflicts = page.getByRole("region", { name: /Conflict-of-interest documents/ });
  await conflicts.getByRole("button", { name: "Confirm none as of today" }).click();
  await expect(conflicts.getByRole("status")).toContainText("Confirmed: none as of");
  await expect(checklist.getByRole("row", { name: /Conflict-of-interest documents/ })).toContainText("None as of");

  // ---- Upload: the posted copy is a scan, so it carries the accessibility warning ----
  const pdfPath = testInfo.outputPath("minutes.pdf");
  await writeFile(pdfPath, SCANNED_MINUTES);
  const upload = page.getByRole("form", { name: "Upload a document" });
  await upload.getByLabel("Section").selectOption({ label: "Other documents" });
  await upload.getByLabel("Title").fill("Approved minutes of the annual meeting");
  await upload.getByLabel("Document date").fill("2026-02-10");
  await upload.getByLabel("Posted copy").setInputFiles(pdfPath);
  await upload.getByRole("button", { name: "Upload document" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "Approved minutes of the annual meeting" })).toBeVisible();
  await expect(page.getByRole("status").first()).toContainText("It isn't in the Owner Area until you publish it");
  await expect(page.getByText("This PDF has no text layer")).toBeVisible();
  await expectAxeClean(page);

  // ---- Publish: every (5)(g) item and the director are required ----
  const publish = page.getByRole("form", { name: "Publish to the Owner Area" });
  await publish.getByLabel("Authorising director").fill("Ruth Alvarez");
  await publish.getByRole("button", { name: "Publish to the Owner Area" }).click();
  await expect(publish.getByRole("alert")).toContainText("Confirm every item on the (5)(g) checklist");
  await expectAxeClean(page);
  for (const box of await publish.getByRole("checkbox").all()) await box.check();
  await publish.getByRole("button", { name: "Publish to the Owner Area" }).click();
  await expect(page.getByText("Published to the Owner Area.", { exact: true })).toBeVisible();
  await expect(page.getByText(/by Sam Egret, authorised by Ruth Alvarez/)).toBeVisible();
  await expect(publish).toHaveCount(0);

  // ---- Ada reads the page ----
  const owner = await signedInOwner(await (await browser.newContext()).newPage(), { associationId, subdomain, manager, adaId });
  await owner.getByRole("navigation", { name: "Owner Area" }).getByRole("link", { name: "Association documents" }).click();
  await expect(owner).toHaveURL(address(subdomain, "/owner-area/documents"));
  // The section headings, not the "Don't share your login" banner a new owner also sees.
  await expect(owner.locator("section[aria-labelledby^='section-'] > h2")).toHaveText([
    /^Articles of incorporation/,
    /^Bylaws/,
    /^Declaration of covenants/,
    /^Rules/,
    /^Contracts and bids/,
    /^Budgets/,
    /^Financial reports/,
    /^Insurance policies/,
    /^Director certifications/,
    /^Director and officer contracts/,
    /^Conflict-of-interest documents/,
    /^Records retention rules/,
    /^Other documents/,
  ]);
  await expect(owner.getByRole("region", { name: /^Bylaws/ })).toContainText("Not yet posted.");
  await expect(owner.getByRole("region", { name: /^Conflict-of-interest documents/ })).toContainText(/None as of .+\./);
  const other = owner.getByRole("region", { name: /^Other documents/ });
  await expect(other.getByRole("link", { name: "Approved minutes of the annual meeting" })).toBeVisible();
  await expect(other).toContainText("Dated February 10, 2026.");
  await expect(owner.locator("body")).not.toContainText(/text layer|Accessibility warning|Ruth Alvarez|Sam Egret/);
  await expectAxeClean(owner);

  // The download is the posted copy.
  const href = (await other.getByRole("link", { name: "Approved minutes of the annual meeting" }).getAttribute("href"))!;
  // Fetched from the owner's page, with its session: Node can't resolve *.localhost, the browser can.
  const download = await owner.evaluate(async (path) => {
    const response = await fetch(path);
    return {
      status: response.status,
      contentType: response.headers.get("content-type"),
      bytes: [...new Uint8Array(await response.arrayBuffer())],
    };
  }, href);
  expect(download.status).toBe(200);
  expect(download.contentType).toBe("application/pdf");
  expect(Buffer.from(download.bytes).equals(Buffer.from(SCANNED_MINUTES))).toBe(true);
});

test("a Manager keeps a document current: adds an amendment, replaces the document and removes the amendment", async ({
  page,
  browser,
}, testInfo) => {
  const { associationId, subdomain, manager, adaId } = await launchedAssociation(page);
  const declarationPath = testInfo.outputPath("declaration.pdf");
  const amendmentPath = testInfo.outputPath("amendment.pdf");
  const restatedPath = testInfo.outputPath("restated.pdf");
  await writeFile(declarationPath, fictionalPdf({ title: "Declaration", paragraphs: ["Article 1. Common areas."] }));
  await writeFile(amendmentPath, fictionalPdf({ title: "First Amendment", paragraphs: ["Article 2 is amended."] }));
  await writeFile(restatedPath, fictionalPdf({ title: "Restated Declaration", paragraphs: ["Article 1, as restated."] }));

  const publishHere = async () => {
    const publish = page.getByRole("form", { name: "Publish to the Owner Area" });
    for (const box of await publish.getByRole("checkbox").all()) await box.check();
    await publish.getByLabel("Authorising director").fill("Ruth Alvarez");
    await publish.getByRole("button", { name: "Publish to the Owner Area" }).click();
    await expect(publish).toHaveCount(0);
  };

  // ---- The declaration, uploaded and published ----
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Association documents" }).click();
  const upload = page.getByRole("form", { name: "Upload a document" });
  await upload.getByLabel("Section").selectOption({ label: "Declaration of covenants (§ 720.303(4)(b)1.c)" });
  await upload.getByLabel("Title").fill("Declaration of Covenants");
  await upload.getByLabel("Document date").fill("2004-04-02");
  await upload.getByLabel("Posted copy").setInputFiles(declarationPath);
  await upload.getByRole("button", { name: "Upload document" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Declaration of Covenants" })).toBeVisible();
  const declarationUrl = page.url();
  await publishHere();

  // ---- Add amendment: its own document, under the declaration ----
  const amend = page.getByRole("form", { name: "Add amendment" });
  await amend.getByLabel("Title").fill("First Amendment to the Declaration");
  await amend.getByLabel("Document date").fill("2009-11-05");
  await amend.getByLabel("Posted copy").setInputFiles(amendmentPath);
  await amend.getByRole("button", { name: "Add amendment" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "First Amendment to the Declaration" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Declaration of Covenants" }).last()).toBeVisible();
  await publishHere();
  const amendmentUrl = page.url();

  // ---- Ada sees the amendment under the declaration ----
  const owner = await signedInOwner(await (await browser.newContext()).newPage(), { associationId, subdomain, manager, adaId });
  await owner.goto(address(subdomain, "/owner-area/documents"));
  const declaration = owner.getByRole("region", { name: /^Declaration of covenants/ });
  await expect(declaration.getByRole("list", { name: "Amendments" }).getByRole("link")).toHaveText([
    "First Amendment to the Declaration",
  ]);
  await expect(declaration).toContainText("Dated April 2, 2004. Posted");

  // ---- Replace: owners keep the current version until the new one is published ----
  await page.goto(declarationUrl);
  const replace = page.getByRole("form", { name: "Replace" });
  await expect(replace.getByLabel("Title")).toHaveValue("Declaration of Covenants");
  await replace.getByLabel("Title").fill("Amended and Restated Declaration of Covenants");
  await replace.getByLabel("Document date").fill("2026-05-18");
  await replace.getByLabel("Posted copy").setInputFiles(restatedPath);
  await replace.getByRole("button", { name: "Upload new version" }).click();
  await expect(page.getByRole("status").first()).toContainText("Version 2 uploaded");
  await expect(page.getByText(/Owners still see version 1 until you publish it/)).toBeVisible();
  await owner.reload();
  await expect(declaration.getByRole("link", { name: "Declaration of Covenants", exact: true })).toBeVisible();
  await publishHere();
  await expect(page.getByText("In the Owner Area, marked “Updated”: version 2.")).toBeVisible();
  await expect(page.getByRole("table", { name: /Every version of/ }).getByRole("row")).toHaveCount(3);
  await expectAxeClean(page);

  await owner.reload();
  await expect(declaration.getByRole("link", { name: "Amended and Restated Declaration of Covenants" })).toBeVisible();
  await expect(declaration.getByRole("link", { name: "Declaration of Covenants", exact: true })).toHaveCount(0);
  await expect(declaration).toContainText("Dated May 18, 2026. Updated");

  // ---- Remove the amendment from the Owner Area: a reason is required ----
  await page.goto(amendmentUrl);
  const remove = page.getByRole("form", { name: "Remove from the Owner Area" });
  await remove.getByRole("button", { name: "Remove from the Owner Area" }).click();
  await expect(remove.getByRole("alert")).toContainText("The reason for removing it is required.");
  await expectAxeClean(page);
  await remove.getByLabel("Reason").fill("Folded into the restated declaration.");
  await remove.getByRole("button", { name: "Remove from the Owner Area" }).click();
  await expect(page.getByText("Removed from the Owner Area.", { exact: true })).toBeVisible();
  await expect(page.getByText(/“Folded into the restated declaration\.”/)).toBeVisible();

  await owner.reload();
  await expect(declaration.getByRole("list", { name: "Amendments" })).toHaveCount(0);
  await expect(owner.locator("body")).not.toContainText(/First Amendment|Folded into/);
  await expectAxeClean(owner);
});

/** A launched Association with Ada on its Roster; its Manager, Sam Egret, is signed in on `page`. */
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
