import { writeFile } from "node:fs/promises";

import { test, type Page } from "@playwright/test";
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
 *
 * Ticket 19: the Manager uploads this fiscal year's budget and ticks its
 * copy-or-notice duty, uploads next year's proposed budget (no duty), and adds
 * a director whose entry shows the 90-day date, then her education
 * certificate. The owner sees "Fiscal year" and "Proposed" budgets and the
 * certificate with its completion date. axe runs on the duty, director and documents screens.
 *
 * Ticket 20: the Manager starts the records retention rules from the app's
 * draft, edits and saves it, and records the Board's adoption with its date and
 * a director; the app makes the rules, which show their earliest disposal date
 * and are published. The owner sees them with the day the Board adopted them.
 * axe runs on the draft screen and the rules' document screen.
 *
 * Ticket 21: the Manager uploads three files at once into Unsorted, sorts one
 * as the declaration, one as an amendment under it and one as Other documents,
 * then publishes the declaration and its amendment together with one (5)(g)
 * confirmation, leaving the third unticked. The owner sees the two published
 * documents and not the third. axe runs on the tray, the sort screen and the
 * batch Publish screen.
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });
const PARCEL = "99-47-24-01-00300.0010";
const EASTERN = "America/New_York";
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

test("a Manager posts this year's budget and next year's proposed one, ticks the copy-or-notice duty, and adds a director's certificate", async ({
  page,
  browser,
}, testInfo) => {
  const { associationId, subdomain, manager, adaId } = await launchedAssociation(page);
  const year = Number(day(0).slice(0, 4)); // a calendar fiscal year, the default
  const budgetPath = testInfo.outputPath("budget.pdf");
  const proposedPath = testInfo.outputPath("proposed.pdf");
  const certificatePath = testInfo.outputPath("certificate.pdf");
  await writeFile(budgetPath, fictionalPdf({ title: `${year} Budget`, paragraphs: ["Grounds: $40,000."] }));
  await writeFile(proposedPath, fictionalPdf({ title: `Proposed ${year + 1} Budget`, paragraphs: ["Grounds: $42,000."] }));
  await writeFile(certificatePath, fictionalPdf({ title: "Certificate", paragraphs: ["Director education, 4 hours."] }));

  const publishHere = async () => {
    const publish = page.getByRole("form", { name: "Publish to the Owner Area" });
    for (const box of await publish.getByRole("checkbox").all()) await box.check();
    await publish.getByLabel("Authorising director").fill("Ruth Alvarez");
    await publish.getByRole("button", { name: "Publish to the Owner Area" }).click();
    await expect(publish).toHaveCount(0);
  };
  const uploadBudget = async (fiscalYear: number, title: string, path: string, proposed: boolean) => {
    await page.goto(address("app", `/associations/${associationId}/documents`));
    const upload = page.getByRole("form", { name: "Upload a document" });
    await upload.getByLabel("Section").selectOption({ label: "Budgets (§ 720.303(4)(b)1.f)" });
    await upload.getByLabel("Fiscal year").selectOption(String(fiscalYear));
    if (proposed) await upload.getByLabel("Proposed budget, not yet adopted").check();
    await upload.getByLabel("Title").fill(title);
    await upload.getByLabel("Document date").fill(day(-3));
    await upload.getByLabel("Posted copy").setInputFiles(path);
    await upload.getByRole("button", { name: "Upload document" }).click();
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  };

  // ---- This year's budget: its copy-or-notice duty is ticked from the document ----
  await uploadBudget(year, `${year} Budget`, budgetPath, false);
  await publishHere();
  const duty = page.getByRole("region", { name: "Copies or notice to members" });
  await expect(duty).toContainText("Posting it in the Owner Area doesn't count");
  await expectAxeClean(page);
  const tick = page.getByRole("form", { name: `Tick done: ${year} Budget` });
  await tick.getByLabel("Done on").fill(day(1));
  await tick.getByRole("button", { name: "Tick done" }).click();
  await expect(tick.getByRole("alert")).toContainText(/today/);
  await tick.getByLabel("Done on").fill(day(0));
  await tick.getByRole("button", { name: "Tick done" }).click();
  await expect(page.getByText(/^Done on .+, ticked by Sam Egret/)).toBeVisible();

  // ---- Next year's proposed budget: no duty until it is adopted ----
  await uploadBudget(year + 1, `Proposed ${year + 1} Budget`, proposedPath, true);
  await publishHere();
  await expect(page.getByRole("region", { name: "Copies or notice to members" })).toHaveCount(0);

  // ---- A director, appointed 10 days ago: pending, with the 90-day date ----
  await page.goto(address("app", `/associations/${associationId}/documents`));
  await expect(
    page.getByRole("table", { name: /Copies or notice to members/ }).getByRole("row", { name: new RegExp(`${year} Budget`) }),
  ).toContainText("Done on");
  const addDirector = page.getByRole("form", { name: "Add a director" });
  await addDirector.getByLabel("Director's name").fill("Tasha Brooks");
  await addDirector.getByRole("radio", { name: "Appointed" }).check();
  await addDirector.getByLabel("Date elected or appointed").fill(day(-10));
  await addDirector.getByRole("button", { name: "Add director" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Tasha Brooks" })).toBeVisible();
  await expect(page.getByText(`Pending: certificate due ${formatCalendarDate(day(80))}`)).toBeVisible();
  await expectAxeClean(page);

  // ---- Her education certificate, published ----
  const certificate = page.getByRole("form", { name: "Add certificate" });
  await expect(certificate.getByLabel("Title")).toHaveValue("Tasha Brooks: director education certificate");
  await certificate.getByLabel("Completion date").fill(day(-2));
  await certificate.getByLabel("Posted copy").setInputFiles(certificatePath);
  await certificate.getByRole("button", { name: "Add certificate" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Tasha Brooks: director education certificate" })).toBeVisible();
  await publishHere();
  await page.goto(address("app", `/associations/${associationId}/documents`));
  await expect(page.getByRole("table", { name: "Each director's entry and certification" })).toContainText(
    /Certified .+\. Renewal due/,
  );
  await expectAxeClean(page);

  // ---- Ada sees the year's budget, the proposed one and the certificate ----
  const owner = await signedInOwner(await (await browser.newContext()).newPage(), { associationId, subdomain, manager, adaId });
  await owner.goto(address(subdomain, "/owner-area/documents"));
  const budgets = owner.getByRole("region", { name: /^Budgets/ });
  await expect(budgets).toContainText(`Proposed ${year + 1}`);
  await expect(budgets).toContainText(`Fiscal year ${year}`);
  await expect(budgets.getByRole("link", { name: `${year} Budget`, exact: true })).toBeVisible();
  await expect(budgets.getByRole("link", { name: `Proposed ${year + 1} Budget` })).toBeVisible();
  // With nothing posted, a section says so like every other; years appear once one is posted.
  await expect(owner.getByRole("region", { name: /^Financial reports/ })).toContainText("Not yet posted.");
  const certifications = owner.getByRole("region", { name: /^Director certifications/ });
  await expect(certifications).toContainText("Tasha Brooks");
  await expect(certifications.getByRole("link", { name: "Tasha Brooks: director education certificate" })).toBeVisible();
  await expect(certifications).toContainText(`Completed ${formatCalendarDate(day(-2))}`);
  await expect(owner.locator("body")).not.toContainText(/Copies or notice|Ruth Alvarez|Sam Egret/);
  await expectAxeClean(owner);
});

test("a Manager drafts the records retention rules from the app's draft, records the Board's adoption and publishes them", async ({
  page,
  browser,
}) => {
  const { associationId, subdomain, manager, adaId } = await launchedAssociation(page);

  // ---- The app's draft, a starting point ----
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Association documents" }).click();
  const section = page.getByRole("region", { name: /^Records retention rules/ });
  await section.getByRole("link", { name: "Start from the app's draft" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Records retention rules" })).toBeVisible();
  await expect(page.getByText("A starting point, not legal advice")).toBeVisible();
  const adoption = page.getByRole("region", { name: "Record the Board's adoption" });
  await expect(adoption).toContainText("Save the draft first.");
  const draft = page.getByRole("form", { name: "Draft" });
  await expect(draft.getByLabel("Draft rules")).toHaveValue(/for at least 7 years after it stops being current/);
  await expectAxeClean(page);

  // ---- Edited and saved ----
  const edited = `${await draft.getByLabel("Draft rules").inputValue()}\n\n8. Pool records. Pool inspection reports are kept for 10 years.`;
  await draft.getByLabel("Draft rules").fill(edited);
  await draft.getByRole("button", { name: "Save draft" }).click();
  await expect(draft.getByRole("status")).toContainText("Draft saved.");
  await expect(page.getByText(/^Saved .+ by Sam Egret\./)).toBeVisible();

  // ---- The Board's adoption: its date and a director are required ----
  const adopt = page.getByRole("form", { name: "Record the Board's adoption" });
  await adopt.getByLabel("Adopted by the Board on").fill(day(-1));
  await adopt.getByRole("button", { name: "Record the adoption" }).click();
  await expect(adopt.getByRole("alert")).toContainText("The director confirming the Board adopted them is required.");
  await adopt.getByLabel("Director confirming the adoption").fill("Ruth Alvarez");
  await adopt.getByRole("button", { name: "Record the adoption" }).click();

  // ---- The rules, made by the app, with their disposal date ----
  await expect(page.getByRole("heading", { level: 1, name: "Records retention rules" })).toBeVisible();
  await expect(page.getByRole("status").first()).toContainText("It isn't in the Owner Area until you publish it");
  await expect(page.getByText("Ruth Alvarez. The app made the posted copy from the saved draft.")).toBeVisible();
  await expect(page.getByText("7 years after it stops being current. For information only: nothing is deleted.")).toBeVisible();
  await expect(page.getByText(/accessibility warning/i)).toHaveCount(0);
  await expectAxeClean(page);
  const publish = page.getByRole("form", { name: "Publish to the Owner Area" });
  for (const box of await publish.getByRole("checkbox").all()) await box.check();
  await publish.getByLabel("Authorising director").fill("Ruth Alvarez");
  await publish.getByRole("button", { name: "Publish to the Owner Area" }).click();
  await expect(publish).toHaveCount(0);

  await page.goto(address("app", `/associations/${associationId}/documents`));
  await expect(
    page.getByRole("table", { name: "Each required section and its status" }).getByRole("row", { name: /Records retention rules/ }),
  ).toContainText("Posted");

  // ---- Ada sees the rules, adopted by the Board ----
  const owner = await signedInOwner(await (await browser.newContext()).newPage(), { associationId, subdomain, manager, adaId });
  await owner.goto(address(subdomain, "/owner-area/documents"));
  const rules = owner.getByRole("region", { name: /^Records retention rules/ });
  await expect(rules.getByRole("link", { name: "Records retention rules" })).toBeVisible();
  await expect(rules).toContainText(`Adopted by the Board ${formatCalendarDate(day(-1))}.`);
  await expect(owner.locator("body")).not.toContainText(/Ruth Alvarez|Sam Egret|disposal/);
  await expectAxeClean(owner);
});

/** A date this many days from today, in the Association's calendar (YYYY-MM-DD). */
function day(days: number): string {
  return localDate(addDays(new Date(), days, EASTERN), EASTERN);
}

/** A launched Association with Ada on its Roster; its Manager, Sam Egret, is signed in on `page`. */
test("a Manager uploads several files to Unsorted, sorts each into its section, and publishes the ticked ones together", async ({
  page,
  browser,
}, testInfo) => {
  const { associationId, subdomain, manager, adaId } = await launchedAssociation(page);
  const paths = {
    declaration: testInfo.outputPath("scan_0001.pdf"),
    amendment: testInfo.outputPath("scan_0002.pdf"),
    newsletter: testInfo.outputPath("scan_0003.pdf"),
  };
  await writeFile(paths.declaration, fictionalPdf({ title: "Declaration", paragraphs: ["Article 1. Common areas."] }));
  await writeFile(paths.amendment, fictionalPdf({ title: "First Amendment", paragraphs: ["Article 2 is amended."] }));
  await writeFile(paths.newsletter, fictionalPdf({ title: "Newsletter", paragraphs: ["Pool hours change in May."] }));

  // ---- Upload several: every file goes into Unsorted ----
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Association documents" }).click();
  const several = page.getByRole("form", { name: "Upload several" });
  await several.getByLabel("Files").setInputFiles([paths.declaration, paths.amendment, paths.newsletter]);
  await several.getByRole("button", { name: "Upload to Unsorted" }).click();
  await expect(several.getByRole("status")).toContainText("3 files added to Unsorted.");
  const tray = page.getByRole("table", { name: "Unsorted files, oldest first" });
  await expect(tray.getByRole("row")).toHaveCount(4);
  await expectAxeClean(page);

  // ---- Sort each: the declaration, its amendment, and the newsletter ----
  const sortFile = async (fileName: string, choose: (form: ReturnType<Page["getByRole"]>) => Promise<void>, title: string, date: string) => {
    await page.goto(address("app", `/associations/${associationId}/documents`));
    await page.getByRole("link", { name: `Sort ${fileName}` }).click();
    await expect(page.getByRole("heading", { level: 1, name: `Sort ${fileName}` })).toBeVisible();
    const form = page.getByRole("form", { name: "Sort into a section" });
    await choose(form);
    await form.getByLabel("Title").fill(title);
    await form.getByLabel("Document date").fill(date);
    await form.getByRole("button", { name: "Sort into this section" }).click();
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(page.getByRole("status").first()).toContainText("Sorted from Unsorted.");
  };
  await sortFile(
    "scan_0001.pdf",
    async (form) => {
      await expectAxeClean(page);
      await form.getByLabel("Section").selectOption({ label: "Declaration of covenants (§ 720.303(4)(b)1.c)" });
      await form.getByRole("radio", { name: "The declaration of covenants itself" }).check();
    },
    "Declaration of Covenants",
    "2004-04-02",
  );
  await sortFile(
    "scan_0002.pdf",
    async (form) => {
      await form.getByLabel("Section").selectOption({ label: "Declaration of covenants (§ 720.303(4)(b)1.c)" });
      await form.getByRole("radio", { name: "An amendment to it" }).check();
      await expect(form.getByLabel("Amends")).toHaveValue(/.+/);
    },
    "First Amendment to the Declaration",
    "2009-11-05",
  );
  await sortFile(
    "scan_0003.pdf",
    async (form) => {
      await form.getByLabel("Section").selectOption({ label: "Other documents" });
    },
    "Spring newsletter",
    "2026-04-01",
  );
  await page.goto(address("app", `/associations/${associationId}/documents`));
  await expect(page.getByText("Nothing unsorted.")).toBeVisible();

  // ---- Publish several: one confirmation, the newsletter left unticked ----
  await page.getByRole("link", { name: "publish several at once" }).click();
  const batch = page.getByRole("form", { name: "Publish several documents" });
  await expect(batch.getByRole("checkbox", { name: /^Declaration of Covenants/ })).toBeChecked();
  await expect(batch.getByText("Declaration of covenants (§ 720.303(4)(b)1.c): amendment to Declaration of Covenants")).toBeVisible();
  await batch.getByRole("checkbox", { name: /Spring newsletter/ }).uncheck();
  await batch.getByLabel("Authorising director").fill("Ruth Alvarez");
  await batch.getByRole("button", { name: "Publish the ticked documents" }).click();
  await expect(batch.getByRole("alert")).toContainText("Confirm every item on the (5)(g) checklist");
  await expect(batch.getByRole("checkbox", { name: /Spring newsletter/ })).not.toBeChecked();
  await expectAxeClean(page);
  for (const item of await batch.getByRole("group", { name: "The (5)(g) checklist" }).getByRole("checkbox").all()) await item.check();
  await batch.getByRole("button", { name: "Publish the ticked documents" }).click();
  await expect(page.getByText("Published 2 documents to the Owner Area.")).toBeVisible();
  await expect(batch.getByRole("checkbox", { name: /Spring newsletter/ })).toBeVisible();
  await expect(batch.getByRole("checkbox", { name: /^Declaration of Covenants/ })).toHaveCount(0);

  // ---- Ada sees the declaration and its amendment, and not the newsletter ----
  const owner = await signedInOwner(await (await browser.newContext()).newPage(), { associationId, subdomain, manager, adaId });
  await owner.goto(address(subdomain, "/owner-area/documents"));
  const declaration = owner.getByRole("region", { name: /^Declaration of covenants/ });
  await expect(declaration.getByRole("link", { name: "Declaration of Covenants", exact: true })).toBeVisible();
  await expect(declaration.getByRole("list", { name: "Amendments" }).getByRole("link")).toHaveText([
    "First Amendment to the Declaration",
  ]);
  await expect(owner.locator("body")).not.toContainText(/Spring newsletter|scan_000/);
});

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
