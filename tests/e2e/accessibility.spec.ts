import { globSync } from "node:fs";
import { randomBytes } from "node:crypto";

import { test, type Page } from "@playwright/test";

import { createCommandRunner } from "@/server/commands/command";
import { FakeClock, systemClock } from "@/server/clock/clock";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { inviteManager } from "@/server/people/invitations";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { addStaffLogin } from "@/server/staff-console/logins";
import { createStaffServices } from "@/server/staff-console/services";
import { HERON_REACH_SUBDOMAIN } from "@/seed/heron-reach";
import { PAT_ALVAREZ_EMAIL } from "@/seed/heron-reach-roster";
import { PASSWORD, STAFF, uniqueEmail } from "../integration/support";
import { fictionalStaff, publishTerms, referralFeeSteps } from "../support/referral-fee";
import { totpCode } from "../support/totp";
import { address, NOT_LAUNCHED } from "./addresses";
import { expect, expectAxeClean, pasteInto } from "./workspace";

/**
 * Ticket 45: the axe sweep (D-158, D-166). axe scans one page of each type on
 * every surface: the Public Site, the Owner Area, the Workspace with the Board
 * Packet share-link viewer, the Staff Console, and the page an address with no
 * website shows. Each surface is crawled from its start through its own links,
 * on the seeded Heron Reach demo, scanning the first page of each route it
 * reaches; pages nothing links to are opened directly. The seed opens no
 * Referral Fee, so the sweep opens one of its own to scan its page. Every
 * scanned page but "No website here" has the Accessibility link in its footer
 * (D-162). The last test fails if any page route in src/app went unscanned,
 * so a new one joins the sweep or is listed below with a reason.
 */

test.describe.configure({ mode: "serial", timeout: 600_000 });

const database = createDatabase();
test.afterAll(() => database.close());
const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });

// ---------------------------------------------------------------------------
// Page routes, from the files that define them
// ---------------------------------------------------------------------------

type SurfaceDir = "site" | "workspace" | "staff-console" | "no-site";

interface Route {
  /** A page, or a route handler that serves a file or a download. */
  kind: "page" | "handler";
  /** The surface's route folder under src/app. */
  surface: SurfaceDir;
  /** The path on the surface's address, as the file system names it. */
  path: string;
  pattern: RegExp;
  /** Dynamic segments: of two routes matching a path, the one with fewer wins. */
  dynamic: number;
}

const SURFACE_PREFIX: Record<SurfaceDir, string> = {
  site: "site/[subdomain]",
  workspace: "workspace",
  "staff-console": "staff-console",
  "no-site": "no-site",
};

function routeFor(file: string): Route | null {
  const kind = file.endsWith("page.tsx") ? "page" : "handler";
  const dir = file.replace(/^src\/app\//, "").replace(/\/?(page\.tsx|route\.ts)$/, "");
  const surface = (Object.keys(SURFACE_PREFIX) as SurfaceDir[]).find(
    (s) => dir === SURFACE_PREFIX[s] || dir.startsWith(`${SURFACE_PREFIX[s]}/`),
  );
  // Scheduled jobs (api/cron) answer outside every surface.
  if (!surface) {
    if (kind === "page") throw new Error(`${file} is on no known surface.`);
    return null;
  }
  const path = `/${dir.slice(SURFACE_PREFIX[surface].length + 1)}`;
  let dynamic = 0;
  const source = path
    .split("/")
    .slice(1)
    .map((segment) => {
      if (/^\[\[\.\.\..+\]\]$/.test(segment)) {
        dynamic += 1;
        return "(?:/.*)?";
      }
      if (/^\[.+\]$/.test(segment)) {
        dynamic += 1;
        return "/[^/]+";
      }
      return `/${segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`;
    })
    .join("");
  return { kind, surface, path, pattern: new RegExp(`^${source || "/"}$`), dynamic };
}

const ROUTES = globSync("src/app/**/{page.tsx,route.ts}").flatMap((file) => routeFor(file) ?? []);
const PAGES = ROUTES.filter((route) => route.kind === "page");
const key = (route: Route) => `${route.surface} ${route.path}`;

const HOST_SURFACE: Record<string, SurfaceDir> = {
  [`${HERON_REACH_SUBDOMAIN}.localhost`]: "site",
  "app.localhost": "workspace",
  "staff.localhost": "staff-console",
  "nobody-here.localhost": "no-site",
};

/** The page route a URL opens, or null for a file, a download or another host. */
function routeOf(url: string): Route | null {
  const { hostname, pathname } = new URL(url);
  const surface = HOST_SURFACE[hostname];
  if (!surface) return null;
  const path = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
  // As Next does, a static segment beats a dynamic one: /referral-fees/export is a download, not a fee.
  const best = ROUTES.filter((route) => route.surface === surface && route.pattern.test(path)).sort(
    (a, b) => a.dynamic - b.dynamic,
  )[0];
  return best?.kind === "page" ? best : null;
}

/**
 * Pages the sweep can't open as they are shown. Each is still a page type the
 * sweep would otherwise miss, so the reason says where axe covers it, or why not.
 */
const NOT_SWEPT: Record<string, string> = {};

/**
 * A real Referral Fee entry, owed, so its page shows the moves staff can make.
 * The seed opens none (#128), so it opens here as any does (D-201), on an
 * Association of the sweep's own. Referral Terms are Mercurius-wide, so this
 * works on a clock far ahead, as the Referral integration tests do, on a day none
 * of theirs uses in practice: its terms are never in effect today, and no other
 * spec meets them.
 */
async function openReferralFee(): Promise<string> {
  const minutes = Math.floor((Date.now() - Date.UTC(2026, 0, 1)) / 60_000);
  const clock = new FakeClock(new Date(Date.UTC(2200, 0, 1) + (minutes * 4 + 5) * 86_400_000 + 15 * 3_600_000));
  const files = createFileStore();
  const staffDatabase = createStaffConsoleDatabase();
  try {
    const world = {
      database,
      files,
      mailer,
      clock,
      run: createCommandRunner({ database, clock, mailer, files }),
      services: createStaffServices({ database: staffDatabase, clock, mailer, files }),
    };
    const staff = await fictionalStaff(world);
    const termsId = await publishTerms(world, staff);
    const { feeId } = await referralFeeSteps(world, { staff: () => staff, termsId: () => termsId }).openReferralFee();
    return feeId;
  } finally {
    await staffDatabase.close();
  }
}

// ---------------------------------------------------------------------------
// Scanning and crawling
// ---------------------------------------------------------------------------

const scanned = new Map<string, string>();

/** Runs axe on the page as it stands, checks its footer link, and records its route. */
async function scan(page: Page) {
  const route = routeOf(page.url());
  if (!route) throw new Error(`${page.url()} is no page route of a known surface.`);
  await expectAxeClean(page);
  if (route.surface !== "no-site") {
    // The Staff Console links to the one Mercurius-wide page on the Workspace's address.
    const href = route.surface === "staff-console" ? address("app", "/accessibility") : "/accessibility";
    await expect(page.getByRole("contentinfo").getByRole("link", { name: "Accessibility" })).toHaveAttribute("href", href);
  }
  if (!scanned.has(key(route))) scanned.set(key(route), page.url());
}

/** Opens `url` and scans it. */
async function visit(page: Page, url: string) {
  const response = await page.goto(url);
  expect(response?.ok(), `${url} answered ${response?.status()}`).toBe(true);
  await scan(page);
}

/**
 * Follows the surface's own links from `start`, scanning the first page of each
 * route not yet scanned. Links are only followed, never forms submitted, so the
 * crawl changes nothing.
 */
async function crawl(page: Page, start: string) {
  const { origin } = new URL(start);
  const queued = new Set<string>();
  const queue = [start];
  while (queue.length > 0) {
    const url = queue.shift()!;
    const route = routeOf(url);
    if (route && scanned.has(key(route)) && url !== start) continue;
    await visit(page, url);
    const hrefs = await page
      .locator("a[href]:not([download])")
      .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href));
    for (const href of hrefs) {
      const next = new URL(href);
      next.hash = "";
      if (next.origin !== origin) continue;
      const linked = routeOf(next.href);
      if (!linked || scanned.has(key(linked)) || queued.has(key(linked))) continue;
      queued.add(key(linked));
      queue.push(next.href);
    }
  }
}

/** A token of the right shape that opens nothing: a token page's "not valid" state. */
const unknownToken = () => randomBytes(32).toString("base64url");

/** The copy makes no conformance claim (D-163). */
async function expectNoConformanceClaim(page: Page) {
  const main = page.getByRole("main");
  await expect(main).toContainText("aims to meet WCAG 2.2 AA");
  expect(await main.innerText()).not.toMatch(/conform|complian|certif|fully accessible|meets WCAG|is accessible/i);
}

// ---------------------------------------------------------------------------
// The surfaces
// ---------------------------------------------------------------------------

test("the Public Site, and an address with no website", async ({ page }) => {
  await crawl(page, address(HERON_REACH_SUBDOMAIN));

  await page.goto(address(HERON_REACH_SUBDOMAIN));
  await page.getByRole("contentinfo").getByRole("link", { name: "Accessibility" }).click();
  await expect(page).toHaveURL(address(HERON_REACH_SUBDOMAIN, "/accessibility"));
  await expect(page.getByRole("heading", { level: 1, name: "Accessibility" })).toBeVisible();
  await expectNoConformanceClaim(page);
  // Requests for another format go to the Management Firm, with its details (L-29).
  const formats = page.getByRole("region", { name: "Asking for a document in another format" });
  await expect(formats).toContainText("Bayline Community Management");
  await expect(formats.getByRole("link", { name: "office@bayline.example.com" })).toBeVisible();
  // No form and nothing recorded (D-162).
  await expect(page.locator("main form")).toHaveCount(0);

  for (const path of ["/sign-in/code", `/invitation/${unknownToken()}`, `/confirm-email/${unknownToken()}`]) {
    await visit(page, address(HERON_REACH_SUBDOMAIN, path));
  }

  const none = await page.goto(address("nobody-here"));
  expect(none?.status()).toBe(404);
  await scan(page);
});

test("the Owner Area, as Pat Alvarez", async ({ page }) => {
  await page.goto(address(HERON_REACH_SUBDOMAIN, "/sign-in"));
  await page.getByLabel("E-mail address").fill(PAT_ALVAREZ_EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(address(HERON_REACH_SUBDOMAIN, "/owner-area"));

  await crawl(page, address(HERON_REACH_SUBDOMAIN, "/owner-area"));
});

test("the Workspace and the Board Packet share-link viewer, as a Manager of Heron Reach", async ({ page }) => {
  // Signed out: sign-in, its second step, password reset, a share link, and the Accessibility page.
  await visit(page, address("app", "/sign-in"));
  for (const path of [
    "/sign-in/code",
    "/forgot-password",
    `/reset-password/${unknownToken()}`,
    `/p/${unknownToken()}`,
  ]) {
    await visit(page, address("app", path));
  }
  await expect(page.getByRole("heading", { level: 1, name: "This link isn't valid" })).toBeVisible();
  await page.getByRole("contentinfo").getByRole("link", { name: "Accessibility" }).click();
  await expect(page).toHaveURL(address("app", "/accessibility"));
  await scan(page);
  await expectNoConformanceClaim(page);
  await expect(page.getByRole("region", { name: "Problems with Mercurius HOA" }).getByRole("link")).toHaveText(
    "help@mercurius-hoa.localhost",
  );

  // A Manager joins Heron Reach as any Manager does, and enrols.
  const associationId = (await database.associationIdForSubdomain(HERON_REACH_SUBDOMAIN))!;
  const email = uniqueEmail("e2e-sweep");
  await run(inviteManager, STAFF, { associationId, email });
  const link = mailer.linksTo(email).find((url) => url.includes("/invitation/"))!;
  await visit(page, link);
  await page.getByLabel("Your name").fill("Sweep Manager");
  await page.getByLabel("CAM licence number").fill("CAM 77002");
  await page.getByLabel("Choose a password").fill(PASSWORD);
  await page.getByRole("button", { name: "Accept and continue" }).click();
  await expect(page.getByRole("heading", { name: "Set up your authenticator app" })).toBeVisible();
  // The invitation page shows enrolment in place; the set-up page is where a sign-in without one goes.
  await visit(page, address("app", "/two-factor/set-up"));
  // The set-up page asks for the password again before it starts enrolment.
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByTestId("setup-key")).toBeVisible();
  await scan(page);
  const setupKey = (await page.getByTestId("setup-key").textContent())!.trim();
  await pasteInto(page, "Authentication code", totpCode(setupKey));
  await page.getByRole("button", { name: "Finish setting up" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();

  // A second Association on the same login, so the Workspace's start is the picker (D-068).
  const secondId = (await database.associationIdForSubdomain(NOT_LAUNCHED))!;
  await run(inviteManager, STAFF, { associationId: secondId, email });
  await page.goto(mailer.linksTo(email).filter((url) => url.includes("/invitation/")).at(-1)!);
  await page.getByRole("button", { name: /^Become a Manager of / }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await visit(page, address("app"));
  await expect(page.getByRole("heading", { level: 1, name: "Choose an Association" })).toBeVisible();

  // Crawled from Heron Reach, whose seeded records reach every Workspace screen.
  await crawl(page, address("app", `/associations/${associationId}`));
  // The documents page links to batch Publish only while something waits, and every Heron Reach document is published.
  await visit(page, address("app", `/associations/${associationId}/documents/publish`));
});

test("the Staff Console", async ({ page }) => {
  for (const path of [
    "/sign-in/code",
    "/forgot-password",
    `/reset-password/${unknownToken()}`,
    `/invitation/${unknownToken()}`,
  ]) {
    await visit(page, address("staff", path));
  }

  const email = uniqueEmail("e2e-sweep-staff", "mercuriusmarketplace.com");
  await addStaffLogin({ name: "Sweep Staff", email, password: PASSWORD });
  await visit(page, address("staff", "/sign-in"));
  await page.getByLabel("Mercurius e-mail address").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Set up your authenticator app" })).toBeVisible();
  await visit(page, address("staff", "/two-factor/set-up"));
  // The set-up page asks for the password again before it starts enrolment.
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByTestId("setup-key")).toBeVisible();
  await scan(page);
  const setupKey = (await page.getByTestId("setup-key").textContent())!.trim();
  await pasteInto(page, "Authentication code", totpCode(setupKey));
  await page.getByRole("button", { name: "Finish setting up" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Associations" })).toBeVisible();

  const feeId = await openReferralFee();
  await crawl(page, address("staff"));
  // The ledger links to it, but it is opened directly so the sweep doesn't rest on that.
  await visit(page, address("staff", `/referral-fees/${feeId}`));
  await expect(page.getByRole("heading", { name: "Move this fee" })).toBeVisible();

  // Demo Vendors are never listed (D-152); a real one is scanned as staff first see it, just added.
  const suffix = randomBytes(3).toString("hex");
  await visit(page, address("staff", "/vendors/new"));
  await page.getByLabel("Marketplace ID").fill(`MP-SWEEP-${suffix}`);
  await page.getByLabel("Business name").fill(`Sweep Grounds ${suffix}`);
  await page.getByLabel("Contact's name").fill("Jo Sweep");
  await page.getByLabel("E-mail address").fill(`jo-${suffix}@sweep.example.com`);
  await page.getByLabel("Telephone").fill("(239) 555-0198");
  await page.getByLabel("Services").fill("Landscape maintenance");
  await page.getByRole("button", { name: "Add the Vendor" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `Sweep Grounds ${suffix}` })).toBeVisible();
  await scan(page);
});

test("every page route was scanned, or is listed with a reason", () => {
  const all = PAGES.map(key);
  for (const listed of Object.keys(NOT_SWEPT)) expect(all, `${listed} is no longer a page route`).toContain(listed);
  const missed = all.filter((route) => !scanned.has(route) && !(route in NOT_SWEPT));
  expect(missed).toEqual([]);
});
