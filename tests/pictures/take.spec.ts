import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { test, type Browser, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";

import { PAT_ALVAREZ_EMAIL } from "@/seed/heron-reach-roster";
import { PASSWORD } from "../integration/support";
import { address } from "../e2e/addresses";
import { expect, pasteInto } from "../e2e/workspace";
import { totpCode } from "../support/totp";
import { keep, readPlan, type Side } from "./artifact";
import { OWNER_718_EMAIL, STAFF_EMAIL, type World } from "./people";
import { elsewhere, HERON_REACH, MANGROVE_KEY, SCREENS, type Person, type Screen } from "./screens";

/**
 * Takes one side's pictures: every one in the plan, from the app this checkout
 * built (#235). It judges nothing, so it never fails on what a screen shows. A
 * screen that can't be opened is recorded with the reason, and the next is tried.
 */

const { PICTURES_FOLDER: folder, PICTURES_SIDE, PICTURES_WORLD } = process.env;
if (!folder || !PICTURES_SIDE || !PICTURES_WORLD) throw new Error("Run the pictures with tests/pictures/run.ts.");
const side = PICTURES_SIDE as Side;

test("the pictures in the plan", async ({ browser }) => {
  const plan = readPlan(folder);
  const world = JSON.parse(readFileSync(PICTURES_WORLD, "utf8")) as World;
  const people = new Map<Person, Promise<Page>>();
  /** One browser for each person, signed in once. A sign-in that failed fails for each of their screens. */
  const pageFor = (person: Person) => {
    if (!people.has(person)) people.set(person, signedIn[person](browser, world));
    return people.get(person)!;
  };

  for (const screen of SCREENS) {
    const wanted = plan.pictures.filter(({ screenId }) => screenId === screen.id);
    const left = new Set(wanted.map(({ id }) => id));
    if (left.size === 0) continue;
    try {
      const page = await pageFor(screen.person);
      const url = address(screen.host, pathOf(screen, world));
      for (const { id, width } of wanted) {
        // Refused once and then resized: repeated failures would make the next sign-in wait (D-126).
        const showing = screen.refused === true && left.size < wanted.length;
        keep(folder, side, id, width === null ? await pdfPage(page, url, screen) : await windowOf(page, url, screen, width, showing));
        left.delete(id);
      }
    } catch (error) {
      for (const id of left) keep(folder, side, id, error instanceof Error ? error : new Error(String(error)));
    }
  }
});

function pathOf(screen: Screen, { places, problems }: World): string {
  return screen.path.replace(/:(\w+)/g, (_, name: string) => {
    const place = places[name];
    if (!place) throw new Error(`the test data has no ${name}${problems.length > 0 ? ` (${problems.join("; ")})` : ""}`);
    return place;
  });
}

/** The whole page, in a window of one width. Opened again for each, unless it is `showing` already. */
async function windowOf(page: Page, url: string, screen: Screen, width: number, showing: boolean): Promise<Buffer> {
  await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
  if (!showing) {
    await open(page, url, screen.status);
    if (screen.refused) {
      await page.getByLabel("E-mail address").fill("nobody@test.invalid");
      await page.getByLabel("Password").fill(PASSWORD);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
    }
  }
  return page.screenshot({ fullPage: true, animations: "disabled" });
}

async function open(page: Page, url: string, status = 200) {
  const response = await page.goto(url);
  const went = elsewhere(url, page.url());
  if (went) throw new Error(`it went to ${went} instead`);
  if (response?.status() !== status) throw new Error(`it answered ${response?.status()}`);
  await page.waitForLoadState("networkidle");
  await page.evaluate(async () => void (await document.fonts.ready));
}

/** A page of the share link's PDF. Headless Chromium shows no PDFs, so Poppler draws it. */
async function pdfPage(page: Page, url: string, screen: Screen): Promise<Buffer> {
  // Fetched from the share page: Node can't resolve *.localhost, the browser can.
  await open(page, url.replace(/\/pdf$/, ""));
  const { status, from, bytes } = await page.evaluate(async (from) => {
    const response = await fetch(from);
    return { status: response.status, from: response.url, bytes: [...new Uint8Array(await response.arrayBuffer())] };
  }, url);
  const went = elsewhere(url, from);
  if (went) throw new Error(`it went to ${went} instead`);
  if (status !== 200) throw new Error(`it answered ${status}`);
  const pages = (await PDFDocument.load(Uint8Array.from(bytes))).getPages();
  const number = screen.pdfPage === "first" ? 1 : pages.findIndex((at) => at.getWidth() > at.getHeight()) + 1;
  if (number === 0) throw new Error("the PDF has no landscape page");
  const file = join(mkdtempSync(join(tmpdir(), "board-packet-")), "packet");
  writeFileSync(`${file}.pdf`, Uint8Array.from(bytes));
  execFileSync("pdftoppm", ["-png", "-r", "96", "-f", String(number), "-l", String(number), "-singlefile", `${file}.pdf`, file]);
  return readFileSync(`${file}.png`);
}

// ---------------------------------------------------------------------------
// The people
// ---------------------------------------------------------------------------

async function newPage(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext({ reducedMotion: "reduce" })).newPage();
  // Without a limit, one page that never answers would take every picture after it.
  page.setDefaultTimeout(45_000);
  return page;
}

async function signInOwner(page: Page, host: string, email: string) {
  await page.goto(address(host, "/sign-in"));
  await page.getByLabel("E-mail address").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(address(host, "/owner-area"));
}

/** Enrols the authenticator the page asks for. */
async function enrol(page: Page) {
  const setupKey = (await page.getByTestId("setup-key").textContent())!.trim();
  await pasteInto(page, "Authentication code", totpCode(setupKey));
  await page.getByRole("button", { name: "Finish setting up" }).click();
  await expect(page.getByTestId("setup-key")).toHaveCount(0);
}

/**
 * How each person signs in. The end-to-end tests' own helpers check
 * accessibility on the way, and a fault there would lose every picture after it.
 */
const signedIn: Record<Person, (browser: Browser, world: World) => Promise<Page>> = {
  Nobody: newPage,

  async "Pat Alvarez"(browser) {
    const page = await newPage(browser);
    await signInOwner(page, HERON_REACH, PAT_ALVAREZ_EMAIL);
    return page;
  },

  /** Their session's cookie is put on Heron Reach's address too, where it opens "No Owner Area access". */
  async "A Unit Owner at Mangrove Key only"(browser) {
    const page = await newPage(browser);
    await signInOwner(page, MANGROVE_KEY, OWNER_718_EMAIL);
    const own = (await page.context().cookies(address(MANGROVE_KEY))).filter((cookie) => cookie.value !== "");
    await page.context().addCookies(own.map((cookie) => ({ ...cookie, domain: `${HERON_REACH}.localhost` })));
    return page;
  },

  /** A Manager of both Associations, on one login. */
  async "A Manager"(browser, { places }) {
    const page = await newPage(browser);
    if (!places.heronReachInvitation) throw new Error("the test data has no Manager's invitation");
    await page.goto(address("app", `/invitation/${places.heronReachInvitation}`));
    await page.getByLabel("Your name").fill("Avery Manager");
    await page.getByLabel("CAM licence number").fill("CAM 77001");
    await page.getByLabel("Choose a password").fill(PASSWORD);
    await page.getByRole("button", { name: "Accept and continue" }).click();
    await enrol(page);
    if (places.mangroveKeyInvitation) {
      await page.goto(address("app", `/invitation/${places.mangroveKeyInvitation}`));
      const become = page.getByRole("button", { name: /^Become a Manager of / });
      await become.click();
      await expect(become).toHaveCount(0);
    }
    return page;
  },

  async "A staff member"(browser) {
    const page = await newPage(browser);
    await page.goto(address("staff", "/sign-in"));
    await page.getByLabel("Mercurius e-mail address").fill(STAFF_EMAIL);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await enrol(page);
    await expect(page).toHaveURL(address("staff"));
    return page;
  },
};
