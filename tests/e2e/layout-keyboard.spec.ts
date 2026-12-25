import { execFileSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";

import { test, type Browser, type Locator, type Page } from "@playwright/test";

import { addAssociationDocument } from "@/server/association-documents/commands";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { addDays, localDate } from "@/server/clock/calendar";
import { FakeClock, systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { addAgendaItem, createNotice, publishNotice, type AgendaItemDetails } from "@/server/notices/commands";
import { inviteManager } from "@/server/people/invitations";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { addStaffLogin } from "@/server/staff-console/logins";
import { moveReferralFee } from "@/server/staff-console/referral-fees";
import { createStaffServices } from "@/server/staff-console/services";
import { HERON_REACH_TIMELINE, LANDSCAPE_BID_REQUEST, MARJORIE_KEANE, seedHeronReach } from "@/seed/heron-reach";
import { PAT_ALVAREZ_EMAIL } from "@/seed/heron-reach-roster";
import { fictionalPdf } from "@/seed/pdf";
import {
  createTestAssociation,
  invitationToken,
  invitedManager,
  PASSWORD,
  STAFF,
  uniqueEmail,
  uniqueSubdomain,
  upload,
} from "../integration/support";
import { fictionalStaff, publishTerms, referralFeeSteps } from "../support/referral-fee";
import { totpCode } from "../support/totp";
import { address } from "./addresses";
import {
  cutOffOutlines,
  dateFieldProblems,
  layoutProblems,
  NOTICE_WIDTHS,
  openEverything,
  pressProblems,
  reachedByTab,
  readResults,
  Results,
  scrollBoxProblems,
  setWidth,
  tabProblems,
  type Width,
  WIDTHS,
  writeTable,
} from "./layout-keyboard";
import { acceptAndEnrol, expect, pasteInto } from "./workspace";

/**
 * #222, parts A and B: evidence for layout and keyboard use, and no change to
 * either. Part A walks the demo path at phone and desktop widths. Part B tabs
 * into every date and time field the app has. Each check is a row in the results
 * table, kept with its pictures as a CI artifact. The last test fails on any
 * failure KNOWN doesn't list, on one it lists that has gone, and on any date
 * field not reached.
 *
 * It measures what Chromium shows. It isn't the keyboard and screen-reader pass
 * a person makes (D-166), and claims no conformance (D-163).
 */

test.describe.configure({ timeout: 900_000 });

/** In an item's Edit form, the Bid Request's state is cut off the end of the closed list (#228). */
const BID_REQUEST = /^<select> bidRequestId “Common-area landscape maintenance, \d{4} \(Bidding c”$/;
/** The end of the longest Kind of item is cut off its closed list (#228). */
const KIND = /^<select> kind “Bid Request: consider Bids and make a Selection”$/;
/** The end of a closed session's subject is cut off its closed list (#228). */
const CLOSED_SESSION = /^<select> closedSessionSubject “Meeting the Association's attorney on proposed or ”$/;
/** Text for screen readers in the table's last column isn't held in its scroll box, so it widens the page. */
const PAGE_WIDENED = /^the page is \d+ px wide in a 390 px window$/;
/** The table runs to the window's edge, which cuts off the right side of the field's outline. */
const RIGHT_OF_OUTLINE = /^the outline shows on 0% of its right side$/;

/**
 * Failures found and not yet fixed, by page, width and check, each with every
 * problem it has. Any other problem there is new. The fix belongs to an issue of
 * its own, which removes the line.
 */
const KNOWN: Record<string, readonly RegExp[]> = {
  "Notice (draft), 1440 px, Nothing cut off": [BID_REQUEST, CLOSED_SESSION],
  "Notice (draft), 768 px, Nothing cut off": [BID_REQUEST, CLOSED_SESSION],
  "Notice (draft), 390 px, Nothing cut off": [BID_REQUEST, KIND, CLOSED_SESSION],
  "Notice (draft), 320 px, Nothing cut off": [BID_REQUEST, KIND, CLOSED_SESSION],
  "Notice (published, with a Board Packet), 1440 px, Nothing cut off": [BID_REQUEST],
  "Notice (published, with a Board Packet), 768 px, Nothing cut off": [BID_REQUEST],
  "Notice (published, with a Board Packet), 390 px, Nothing cut off": [BID_REQUEST, KIND],
  "Notice (published, with a Board Packet), 320 px, Nothing cut off": [BID_REQUEST, KIND],
  "Owner Area contracts (current contracts), 390 px, No sideways scroll": [PAGE_WIDENED],
  "documents/forms.tsx: Done on, without an affidavit (/associations/:id/documents), 390 px, Focus shows on the field": [RIGHT_OF_OUTLINE],
};

const database = createDatabase();
test.afterAll(() => database.close());
const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock: systemClock, mailer, files });
const EASTERN = "America/New_York";
/** A day from today in US Eastern, YYYY-MM-DD. */
const day = (days: number) => localDate(addDays(new Date(), days, EASTERN), EASTERN);

/** Heron Reach as a demo reset leaves it today, apart from the copy other specs use. */
async function freshHeronReach() {
  const resetMoment = systemClock.now();
  const subdomain = uniqueSubdomain("e2e-layout");
  const clock = new FakeClock(resetMoment);
  const { associationId } = await seedHeronReach({ database, clock, resetMoment, subdomain, patAlvarezPassword: PASSWORD });
  return { associationId, subdomain };
}

/** Signs a new Manager of the Association in on `page`. */
async function signInManager(page: Page, associationId: string, name: string): Promise<string> {
  const email = uniqueEmail("e2e-layout");
  await run(inviteManager, STAFF, { associationId, email });
  await acceptAndEnrol(page, address("app", `/invitation/${invitationToken(mailer, email)}`), name);
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));
  return email;
}

// ---------------------------------------------------------------------------
// Part A: the demo path
// ---------------------------------------------------------------------------

/** Checks the page as it stands at each width, first as it loads, then with everything on it open. */
async function checkPage(
  results: Results,
  page: Page,
  name: string,
  state: string,
  { widths = WIDTHS, outlines = false }: { widths?: readonly Width[]; outlines?: boolean } = {},
) {
  await page.waitForLoadState("networkidle");
  for (const width of widths) {
    await setWidth(page, width);
    const add = (check: string, problems: string[]) => results.add({ page: name, state, width, check, problems });
    await page.evaluate(() => {
      for (const details of document.querySelectorAll("details")) details.open = false;
    });
    await page.screenshot({ path: results.picture(`${name} ${state} ${width}`), fullPage: true });
    const closed = await layoutProblems(page);
    await openEverything(page);
    const open = await layoutProblems(page);
    const both = (check: keyof typeof open) => [...new Set([...closed[check], ...open[check]])];
    add("No sideways scroll", both("sideways"));
    add("Nothing cut off", both("cutOff"));
    add("Nothing covered", both("covered"));
    const boxes = await scrollBoxProblems(page);
    if (boxes.boxes > 0) add("Tab reaches wide tables, and arrow keys scroll them", boxes.problems);
    const keyboard = await tabProblems(page);
    expect(keyboard.stops, `${name} has controls to tab to`).toBeGreaterThan(0);
    add("Tab reaches every control in order", keyboard.forwards);
    add("Shift+Tab goes back in order", keyboard.backwards);
    add("Focused control is in view", keyboard.hidden);
    add("Focused control has an outline", keyboard.bare);
    add("Enter and Space click every control", await pressProblems(page));
    if (outlines) add("Nothing cuts off a focus outline", await cutOffOutlines(page));
  }
  await setWidth(page, 1440);
}

/** Shows the Notice page's fields that only a choice brings in: a video conference's, and a closed session's subject. Nothing is saved. */
async function showNoticeFields(page: Page) {
  await page.waitForLoadState("networkidle");
  await openEverything(page);
  await page.locator('input[name="videoConference"]').first().check();
  await expect(page.locator('input[name="meetingLink"]')).toBeVisible();
  // The last is the form that adds an item.
  await page.locator('select[name="kind"]').last().selectOption("closed_session");
  await expect(page.locator('select[name="closedSessionSubject"]')).toBeVisible();
}

test("A: the demo path at phone and desktop widths", async ({ page, browser }) => {
  const results = new Results("a-demo-path");
  const check = (at: Page, name: string, state: string) => checkPage(results, at, name, state);

  await page.goto(address("app", "/sign-in"));
  await check(page, "Workspace sign-in", "signed out");

  const { associationId, subdomain } = await freshHeronReach();
  await signInManager(page, associationId, "Layout Manager");
  const home = address("app", `/associations/${associationId}`);
  const title = LANDSCAPE_BID_REQUEST.title(Number(day(HERON_REACH_TIMELINE.landscapeDesiredStart).slice(0, 4)));
  const needsAttention = page.getByRole("region", { name: "Needs attention", exact: true });
  await expect(needsAttention).toContainText("Close bidding: the bid due date has passed.");
  await check(page, "Needs attention", "after a demo reset");

  await needsAttention.getByRole("link", { name: title }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  const bidRequest = page.url();
  await check(page, "Bid Request", "open, Bids past due");

  await page.goto(bidRequest);
  await page.getByRole("link", { name: "Bid Comparison" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Bid Comparison" })).toBeVisible();
  await check(page, "Bid Comparison", "two Bids");

  await page.goto(bidRequest);
  const close = page.getByRole("form", { name: "Close bidding" });
  await close.getByLabel("Authorising director").fill(MARJORIE_KEANE);
  await close.getByRole("button", { name: "Close bidding" }).press("Enter");
  const bidList = page.getByRole("region", { name: "Bid List" });
  await expect(bidList).toContainText("Ready, not yet published.");
  const publishList = bidList.getByRole("form", { name: "Publish the Bid List" });
  await publishList.getByLabel("Authorising director").fill(MARJORIE_KEANE);
  await publishList.getByRole("button", { name: "Publish version 1" }).press("Enter");
  await expect(bidList).toContainText("Published to the Owner Area.");
  await check(page, "Bid Request", "bidding closed, Bid List published");

  await page.goto(home);
  await needsAttention.getByRole("link", { name: /^Board Meeting/ }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Board Meeting Notice" })).toBeVisible();
  const notice = page.url();
  await showNoticeFields(page);
  await checkPage(results, page, "Notice", "draft", { widths: NOTICE_WIDTHS, outlines: true });

  await page.goto(notice);
  await page.getByRole("region", { name: "Publish", exact: true }).getByRole("button", { name: "Publish Notice" }).press("Enter");
  await expect(page.getByRole("region", { name: "Publication history" })).toContainText("Layout Manager");
  const packet = page.getByRole("region", { name: "Board Packet" });
  await packet.getByRole("button", { name: "Produce the Board Packet" }).press("Enter");
  const version = packet.getByRole("region", { name: "Version 1", exact: true });
  await expect(version).toBeVisible({ timeout: 120_000 });
  await version.getByRole("button", { name: "Create a share link to version 1" }).press("Enter");
  await expect(version.getByRole("table", { name: "Share links to version 1" })).toBeVisible();
  await checkPage(results, page, "Notice", "published, with a Board Packet", { widths: NOTICE_WIDTHS, outlines: true });

  await page.goto(`${home}/contracts`);
  await page.locator(`main a[href*="/contracts/"]:not([href$="/new"])`).first().click();
  await page.waitForURL(/\/contracts\/[0-9a-f-]{36}/);
  await check(page, "Contract", "current");

  // ---- The Public Site and the Owner Area ----
  const owners = await browser.newContext({ reducedMotion: "reduce" });
  const pat = await owners.newPage();
  await pat.goto(address(subdomain, "/notices"));
  await check(pat, "Notices Page", "a Notice published today");
  await pat.goto(address(subdomain, "/sign-in"));
  await check(pat, "Owner Area sign-in", "signed out");
  await pat.getByLabel("E-mail address").fill(PAT_ALVAREZ_EMAIL);
  await pat.getByLabel("Password").fill(PASSWORD);
  await pat.getByRole("button", { name: "Sign in" }).press("Enter");
  await expect(pat).toHaveURL(address(subdomain, "/owner-area"));
  await pat.goto(address(subdomain, "/owner-area/bid-lists"));
  await expect(pat.getByRole("article", { name: title })).toBeVisible();
  await check(pat, "Owner Area Bid Lists", "a Bid List published today");
  await pat.goto(address(subdomain, "/owner-area/contracts"));
  await expect(pat.getByRole("table", { name: "Current executory contracts" })).toBeVisible();
  await check(pat, "Owner Area contracts", "current contracts");
  await owners.close();
});

// ---------------------------------------------------------------------------
// Part B: every date and time field
// ---------------------------------------------------------------------------

interface DateField {
  /** Where it is in the source. */
  file: string;
  name: string | RegExp;
  label: string | RegExp;
  /** Where it shows, when its name and label alone don't say. */
  path?: RegExp;
  /** Only in a condominium, or only outside one. */
  condominium?: boolean;
  /** In a form that takes an affidavit, or not. */
  affidavit?: boolean;
}

const HERE = "src/app/workspace/associations/[associationId]";
const CONSOLE = "src/app/staff-console";

/** Every date and time field in the source, 42 of them. */
const DATE_FIELDS: DateField[] = [
  { file: "src/components/bid-fields.tsx", name: "receivedOn", label: "Date received", path: /\/(bid-requests|referral-requests)\// },
  { file: "src/components/bid-fields.tsx", name: "startOn", label: "Start date offered (optional)" },
  { file: "src/components/bid-fields.tsx", name: "generalLiabilityExpiresOn", label: "General liability expiry (optional)" },
  { file: "src/components/bid-fields.tsx", name: "workersCompExpiresOn", label: "Workers' compensation expiry (optional)" },
  { file: `${CONSOLE}/referral-fee-forms.tsx`, name: "invoicedOn", label: "Invoice date" },
  { file: `${CONSOLE}/referral-fee-forms.tsx`, name: "paidOn", label: "Payment date" },
  { file: `${CONSOLE}/referral-forms.tsx`, name: "licenceExpiresOn", label: "Licence expires" },
  { file: `${CONSOLE}/referral-forms.tsx`, name: "insuranceExpiresOn", label: "Insurance expires" },
  { file: `${CONSOLE}/vendor-forms.tsx`, name: "effectiveOn", label: "Effective date" },
  { file: `${CONSOLE}/vendor-forms.tsx`, name: "acceptedOn", label: "Date accepted" },
  { file: `${HERE}/site-forms.tsx`, name: "doneOn", label: "Retired or redirected on" },
  { file: `${HERE}/record-forms.tsx`, name: "websiteNoticeRuleAdoptedOn", label: "Date the Board adopted it" },
  { file: `${HERE}/access-requests/forms.tsx`, name: "receivedOn", label: "Date received", path: /\/access-requests/ },
  { file: `${HERE}/bid-requests/closing-forms.tsx`, name: "closedOn", label: "Close date" },
  { file: `${HERE}/bid-requests/selection-forms.tsx`, name: "meetingOn", label: "Meeting date" },
  { file: `${HERE}/bid-requests/forms.tsx`, name: "bidDueOn", label: "Bids due" },
  { file: `${HERE}/bid-requests/forms.tsx`, name: "desiredStartOn", label: "Desired start (optional)" },
  { file: `${HERE}/bid-requests/forms.tsx`, name: "incumbentContractEndsOn", label: "Incumbent's contract ends (optional)" },
  { file: `${HERE}/contracts/forms.tsx`, name: "signedOn", label: "Signed on" },
  { file: `${HERE}/contracts/forms.tsx`, name: "startsOn", label: "Starts on" },
  { file: `${HERE}/contracts/forms.tsx`, name: "endsOn", label: "Ends on (optional)" },
  { file: `${HERE}/contracts/forms.tsx`, name: "endsOn", label: "New end date" },
  { file: `${HERE}/contracts/forms.tsx`, name: "signedOn", label: "Renewal signed on" },
  { file: `${HERE}/documents/forms.tsx`, name: /^(adoptedOn|documentDate)$/, label: "Adopted by the Board on" },
  { file: `${HERE}/documents/forms.tsx`, name: "documentDate", label: /^(Document date|Completion date|Date signed)$/ },
  { file: `${HERE}/documents/forms.tsx`, name: "expiresOn", label: /^Expiry date/ },
  { file: `${HERE}/documents/forms.tsx`, name: "biddingClosedOn", label: "Bidding closed on" },
  { file: `${HERE}/documents/forms.tsx`, name: "tookOfficeOn", label: "Date elected or appointed" },
  { file: `${HERE}/documents/forms.tsx`, name: "leftOn", label: "Last day they served" },
  { file: `${HERE}/documents/forms.tsx`, name: "doneOn", label: "Done on", path: /\/documents/, affidavit: false },
  { file: `${HERE}/documents/forms.tsx`, name: "doneOn", label: "Done on", path: /\/documents/, affidavit: true },
  { file: `${HERE}/documents/forms.tsx`, name: "signedOn", label: "Date signed", path: /\/documents/ },
  { file: `${HERE}/notices/forms.tsx`, name: "meetingDate", label: "Date" },
  { file: `${HERE}/notices/forms.tsx`, name: "startTime", label: "Start time" },
  { file: `${HERE}/notices/forms.tsx`, name: "petitionReceivedOn", label: "Date the petition was received", condominium: false },
  { file: `${HERE}/notices/forms.tsx`, name: "petitionReceivedOn", label: "Date the petition was received", condominium: true },
  { file: `${HERE}/notices/forms.tsx`, name: "signedOn", label: "Date signed", path: /\/notices\// },
  { file: `${HERE}/notices/forms.tsx`, name: "firstPostedOn", label: "First posted on the previous website on" },
  { file: `${HERE}/notices/forms.tsx`, name: "firstPostedTime", label: "At" },
  { file: `${HERE}/notices/forms.tsx`, name: "doneOn", label: "Done on", path: /\/notices\// },
  { file: `${HERE}/roster/forms.tsx`, name: "consentedOn", label: "Date of the signed form" },
  { file: `${HERE}/roster/forms.tsx`, name: "revokedOn", label: "Date of the revocation" },
];

/** A field's name in the results table, unlike any other's. */
function fieldTitle(field: DateField): string {
  const label = typeof field.label === "string" ? field.label : String(field.name);
  const only = field.condominium === undefined ? "" : field.condominium ? ", condominium" : ", homeowners' association";
  const form = field.affidavit === undefined ? "" : field.affidavit ? ", with an affidavit" : ", without an affidavit";
  return `${field.file.replace(/^src\/(app\/workspace\/associations\/\[associationId\]|app|components)\//, "")}: ${label}${only}${form}`;
}

const fits = (wanted: string | RegExp, text: string) => (typeof wanted === "string" ? wanted === text : wanted.test(text));

/** The date and time fields showing on the page, each with the source field it is. */
async function dateFieldsOn(page: Page, condominium: boolean) {
  const inputs = page.locator('input[type="date"], input[type="time"]');
  const shown = await inputs.evaluateAll((all) =>
    (all as HTMLInputElement[]).map((input) => ({
      visible: input.checkVisibility({ visibilityProperty: true }),
      name: input.name,
      label: input.labels?.[0]?.textContent?.trim() ?? "",
      affidavit: input.form?.querySelector('input[type="file"][name="affidavitFile"]') != null,
    })),
  );
  const { pathname } = new URL(page.url());
  return shown.flatMap((input, index) => {
    if (!input.visible) return [];
    const matches = DATE_FIELDS.filter(
      (field) =>
        fits(field.name, input.name) &&
        fits(field.label, input.label) &&
        (field.path?.test(pathname) ?? true) &&
        (field.condominium ?? condominium) === condominium &&
        (field.affidavit ?? input.affidavit) === input.affidavit,
    );
    expect(matches.length, `“${input.label}” (${input.name}) on ${pathname} is one field in DATE_FIELDS`).toBe(1);
    return [{ field: matches[0]!, input: inputs.nth(index) }];
  });
}

/** Shows the fields a choice on the page brings in. Nothing is saved. */
async function showChosenFields(page: Page) {
  await page.waitForLoadState("networkidle");
  await openEverything(page);
  for (const [choice, brings] of [
    ['input[name="ownerPetition"]', "petitionReceivedOn"],
    ['input[name="websiteNoticeRuleAdopted"][value="yes"]', "websiteNoticeRuleAdoptedOn"],
    ['input[name="meeting"][value="typed"]', "meetingOn"],
  ] as const) {
    const control = page.locator(choice).first();
    if ((await control.count()) === 0) continue;
    await control.check();
    await expect(page.locator(`input[name="${brings}"]`).first()).toBeVisible();
  }
}

const HANDLERS = globSync("src/app/**/route.ts").map((file) => {
  const path = file.replace(/^src\/app\/(workspace|staff-console|site\/\[subdomain\])?/, "").replace(/\/route\.ts$/, "");
  return new RegExp(`^${path.replace(/\[[^\]]+\]/g, "[^/]+")}$`);
});

/** Opens the surface's pages from `start`, a few of each kind, and checks each date field the first time it shows. */
async function checkDateFields(
  results: Results,
  page: Page,
  tools: Page,
  { starts, within, condominium = false, done }: { starts: string[]; within: string; condominium?: boolean; done: Set<string> },
) {
  const kind = (url: string) => new URL(url).pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ":id");
  const queued = new Set(starts);
  const opened = new Map<string, number>();
  const queue = [...starts];
  while (queue.length > 0) {
    const url = queue.shift()!;
    const response = await page.goto(url);
    expect(response?.ok(), `${url} answered ${response?.status()}`).toBe(true);
    const links = await page.locator("a[href]:not([download])").evaluateAll((all) => all.map((link) => (link as HTMLAnchorElement).href));
    for (const link of links) {
      const next = new URL(link);
      next.hash = "";
      if (!next.href.startsWith(within) || queued.has(next.href) || HANDLERS.some((handler) => handler.test(next.pathname))) continue;
      const count = opened.get(kind(next.href)) ?? 0;
      if (count >= 6) continue;
      opened.set(kind(next.href), count + 1);
      queued.add(next.href);
      queue.push(next.href);
    }

    await showChosenFields(page);
    const fields: { title: string; input: Locator }[] = [];
    for (const { field, input } of await dateFieldsOn(page, condominium)) {
      const title = fieldTitle(field);
      if (done.has(title)) continue;
      done.add(title);
      fields.push({ title, input });
    }
    if (fields.length === 0) continue;
    for (const width of WIDTHS) {
      await setWidth(page, width);
      const reached = await reachedByTab(page, fields.map(({ input }) => input));
      for (const [index, { title, input }] of fields.entries()) {
        const problems = await dateFieldProblems(page, tools, input, (part) => results.picture(`field ${title} ${part} ${width}`));
        const row = { page: title, state: kind(url), width };
        results.add({ ...row, check: "Tab reaches the field", problems: reached[index] ? [] : ["Tab from the top of the page doesn't reach it"] });
        results.add({ ...row, check: "Focus shows on the field", problems: problems.field });
        results.add({ ...row, check: "Focus shows on the picker button", problems: problems.picker });
      }
    }
    await setWidth(page, 1440);
  }
}

const blankPage = async (browser: Browser) => (await browser.newContext()).newPage();

test("B: every date and time field in the Workspace", async ({ page, browser }) => {
  const results = new Results("b-workspace-fields");
  const tools = await blankPage(browser);
  const done = new Set<string>();

  // Heron Reach holds most states. Its own drafts and records are used as they are.
  const { associationId } = await freshHeronReach();
  const email = await signInManager(page, associationId, "Field Manager");
  const open = async (id: string, condominium: boolean) => {
    const within = address("app", `/associations/${id}`);
    await checkDateFields(results, page, tools, { starts: [within], within, condominium, done });
  };
  await open(associationId, false);

  // A budget whose copies haven't gone out: Heron Reach's all have.
  const director = "Ruth Alvarez";
  const year = Number(day(0).slice(0, 4));
  const launched = async (governingChapter: "720" | "718") => {
    const { associationId } = await createTestAssociation(run, { governingChapter });
    const manager = await invitedManager({ run, mailer }, associationId, "Set-up Manager");
    await run(editAssociationRecord, manager, {
      associationId,
      changes: { displayName: "Test Lakes", firmName: "Lakeside Management", firmPhone: "(239) 555-0199", declaredParcelCount: 48 },
    });
    await run(launchSite, manager, {
      associationId,
      authorisingDirector: director,
      previousWebsite: { kind: "address", address: "https://testlakes.example.com" },
    });
    const add = async (section: "budgets" | "financial_reports", title: string, fiscalYear: number) =>
      run(addAssociationDocument, manager, {
        associationId,
        section,
        title,
        fiscalYear,
        documentDate: day(-2),
        postedCopy: {
          uploadId: await upload(files, associationId, fictionalPdf({ title, paragraphs: ["For a test."] }), "application/pdf"),
          fileName: "record.pdf",
        },
      });
    await run(inviteManager, STAFF, { associationId, email });
    await page.goto(mailer.linksTo(email).filter((url) => url.includes("/invitation/")).at(-1)!);
    const become = page.getByRole("button", { name: /^Become a Manager of / });
    await become.click();
    await expect(become).toHaveCount(0);
    return { associationId, manager, add };
  };
  const homeowners = await launched("720");
  await homeowners.add("budgets", "Adopted budget", year);
  await open(homeowners.associationId, false);

  // A condominium: its own petition flag, and the affidavits its notices and financial report need.
  const condominium = await launched("718");
  await condominium.add("financial_reports", "Financial report", year - 1);
  const meeting = async (days: number, item: AgendaItemDetails) => {
    const { noticeId } = await run(createNotice, condominium.manager, {
      associationId: condominium.associationId,
      meetingType: "board_meeting",
      details: {
        meetingKind: "regular",
        meetingDate: day(days),
        startTime: "19:00",
        place: "Clubhouse, 1 Mangrove Way",
        authorisingDirector: director,
      },
    });
    await run(addAgendaItem, condominium.manager, { associationId: condominium.associationId, noticeId, ...item });
    return noticeId;
  };
  const noticeId = await meeting(30, { title: "Garage repair", assessment: "special", assessmentNature: "$1,250 per unit to repair the garage" });
  await run(publishNotice, condominium.manager, { associationId: condominium.associationId, noticeId });
  await meeting(45, { title: "Pool hours" });
  await open(condominium.associationId, true);
  await tools.context().close();
});

test("B: every date and time field in the Staff Console", async ({ page, browser }) => {
  const results = new Results("b-staff-fields");
  const tools = await blankPage(browser);
  const done = new Set<string>();

  const email = uniqueEmail("e2e-layout-staff", "mercuriusmarketplace.com");
  await addStaffLogin({ name: "Layout Staff", email, password: PASSWORD });
  await page.goto(address("staff", "/sign-in"));
  await page.getByLabel("Mercurius e-mail address").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("setup-key")).toBeVisible();
  const setupKey = (await page.getByTestId("setup-key").textContent())!.trim();
  await pasteInto(page, "Authentication code", totpCode(setupKey));
  await page.getByRole("button", { name: "Finish setting up" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Associations" })).toBeVisible();

  // A Referral Fee owed, then invoiced, on a day no other spec's Referral Terms use, as in the axe sweep.
  const minutes = Math.floor((Date.now() - Date.UTC(2026, 0, 1)) / 60_000);
  const clock = new FakeClock(new Date(Date.UTC(2200, 0, 1) + (minutes * 4 + 7) * 86_400_000 + 15 * 3_600_000));
  const staffDatabase = createStaffConsoleDatabase();
  try {
    const services = createStaffServices({ database: staffDatabase, clock, mailer, files });
    const world = { database, files, mailer, clock, run: createCommandRunner({ database, clock, mailer, files }), services };
    const staff = await fictionalStaff(world);
    const termsId = await publishTerms(world, staff);
    const steps = referralFeeSteps(world, { staff: () => staff, termsId: () => termsId });
    const { feeId } = await steps.openReferralFee();
    // A Bid Request still open, so its Referral Request still takes a Referral and a Bid.
    await steps.bidding();
    const within = address("staff");
    const fee = address("staff", `/referral-fees/${feeId}`);
    await checkDateFields(results, page, tools, { starts: [within, fee], within, done });
    await moveReferralFee(services, staff, feeId, { to: "invoiced", invoicedOn: steps.today(), reference: "INV-1042" });
    // The fee's own page again, now that it can be paid.
    await checkDateFields(results, page, tools, { starts: [fee], within: fee, done });
  } finally {
    await staffDatabase.close();
  }
  await tools.context().close();
});

// ---------------------------------------------------------------------------
// The results
// ---------------------------------------------------------------------------

/** The commit under test: a pull request's own head, not the merge GitHub checks out. */
function commit(): string {
  const event = process.env.GITHUB_EVENT_PATH;
  const head = event && (JSON.parse(readFileSync(event, "utf8")) as { pull_request?: { head: { sha: string } } }).pull_request?.head.sha;
  return head || execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
}

test("DATE_FIELDS lists every date and time field in the source", () => {
  const listed = new Map<string, number>();
  for (const { file } of DATE_FIELDS) listed.set(file, (listed.get(file) ?? 0) + 1);
  const found = globSync("src/**/*.tsx").flatMap((file) => {
    const count = readFileSync(file, "utf8").match(/type="(date|time|datetime-local|month|week)"/g)?.length ?? 0;
    return count > 0 ? [[file, count] as const] : [];
  });
  expect([...listed].sort()).toEqual(found.sort());
  expect(new Set(DATE_FIELDS.map(fieldTitle)).size).toBe(DATE_FIELDS.length);
});

test("every result is a pass or a known failure, and every date field has one", ({ browser }) => {
  const rows = readResults();
  writeTable(rows, `Layout and keyboard results (#222, parts A and B). Commit ${commit()}. Chromium ${browser.version()}.`);

  const keyOf = (row: (typeof rows)[number]) => `${row.page} (${row.state}), ${row.width} px, ${row.check}`;
  const failed = new Map(rows.filter((row) => row.problems.length > 0).map((row) => [keyOf(row), row.problems]));
  const reached = new Set(rows.map((row) => `${row.page}, ${row.width} px, ${row.check}`));
  const notVerified = DATE_FIELDS.flatMap((field) =>
    WIDTHS.flatMap((width) =>
      ["Tab reaches the field", "Focus shows on the field", "Focus shows on the picker button"]
        .map((check) => `${fieldTitle(field)}, ${width} px, ${check}`)
        .filter((wanted) => !reached.has(wanted)),
    ),
  );
  expect({
    new: [...failed].flatMap(([key, problems]) =>
      problems.filter((problem) => !KNOWN[key]?.some((known) => known.test(problem))).map((problem) => `${key}: ${problem}`),
    ),
    gone: Object.entries(KNOWN).flatMap(([key, problems]) =>
      problems.filter((known) => !failed.get(key)?.some((problem) => known.test(problem))).map((known) => `${key}: ${known}`),
    ),
    notVerified,
  }).toEqual({ new: [], gone: [], notVerified: [] });
});
