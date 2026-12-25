import { test, type BrowserContext, type Page } from "@playwright/test";

import { listBoardPacketVersions } from "@/server/board-packets/queries";
import { createShareLink } from "@/server/board-packets/sending";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { addAgendaItem, publishNotice } from "@/server/notices/commands";
import { inviteOwner } from "@/server/owner-area/invitations";
import { addStaffLogin } from "@/server/staff-console/logins";
import { PASSWORD, uniqueEmail } from "../integration/support";
import { associationWithRecords, everythingKeptFor, type AssociationWithRecords } from "../integration/workspace-records";
import { totpCode } from "../support/totp";
import { address } from "./addresses";
import { acceptAndSignIn } from "./owners";
import { firstStaffSignIn } from "./staff";
import { expect, pasteInto } from "./workspace";
import { ask, boardPacketMaker, fill, signedInManager, workspaceAddresses } from "./workspace-addresses";

/**
 * #234: people who aren't Managers reach no Workspace page or download, by the
 * address or with their own session's value put in the Workspace's cookie: a
 * director with a Board Packet share link (D-127), Mercurius Staff (D-126) and
 * an Owner (D-119, D-122). Nothing is recorded for the Association. Each reaches
 * what is theirs, and its Manager opens every address the others are refused.
 * Managers of another Association are covered in manager-isolation.spec.ts.
 */

test.describe.configure({ timeout: 600_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const app = { database, files: createFileStore(), clock: systemClock, mailer };
const run = createCommandRunner(app);
const services = { ...app, run };

const WORKSPACE_COOKIE = "hoa-workspace-session";

/** Where a Workspace page sends someone, or null for "Not found". A download is always "Not found". */
type SentTo = "/sign-in" | "/two-factor/set-up" | null;

test("a share link, Mercurius Staff and an Owner reach nothing in the Workspace", async ({ browser }, testInfo) => {
  const makeBoardPacket = boardPacketMaker(testInfo);
  const alder = await associationWithRecords(services, { label: "Alder Point", governingChapter: "720", makeBoardPacket });
  const { associationId, ids } = alder;

  // ---- A second Board Packet version, with a corrected agenda, and a share link to each ----
  await run(addAgendaItem, alder.manager, { associationId, noticeId: ids.noticeId, title: "Pool resurfacing" });
  await run(publishNotice, alder.manager, { associationId, noticeId: ids.noticeId });
  await makeBoardPacket(alder.manager, { associationId, noticeId: ids.noticeId });
  const packets = await listBoardPacketVersions(database, associationId, ids.noticeId, systemClock.now());
  expect(packets.map(({ version }) => version).sort()).toEqual([1, 2]);
  const shared = [];
  for (const { id, version } of packets) {
    const { url } = await run(createShareLink, alder.manager, { associationId, boardPacketVersionId: id, expiry: "seven_days_after" });
    shared.push({ id, version, url });
  }

  // ---- Everyone signed in, each where they belong ----
  const manager = await signedInManager(browser, services, alder);
  const director = await (await browser.newContext()).newPage();
  const staff = await (await browser.newContext()).newPage();
  const owner = await (await browser.newContext()).newPage();

  const staffEmail = uniqueEmail("e2e-staff", "mercuriusmarketplace.com");
  await addStaffLogin({ name: "Test Staff", email: staffEmail, password: PASSWORD });
  await firstStaffSignIn(staff, staffEmail);
  const ownerEmail = uniqueEmail("owner", "example.com");
  await run(inviteOwner, alder.manager, { associationId, person: { ownerId: ids.ownerId }, email: ownerEmail });
  const invitation = mailer.linksTo(ownerEmail).find((url) => url.includes("/invitation/"))!;
  await acceptAndSignIn(owner, { subdomain: alder.subdomain, email: ownerEmail, invitation });

  // ---- Each share link opens its own version, as the Manager downloads it, and sets no cookie ----
  const opened = [];
  for (const { id, version, url } of shared) {
    await director.goto(url);
    await expect(director.getByRole("heading", { level: 1, name: "Board Packet" })).toBeVisible();
    await expect(director.getByRole("main")).toContainText(`${version}, produced`);
    const pdf = await bytesFrom(director, "GET", `${new URL(url).pathname}/pdf`);
    const downloaded = await bytesFrom(manager, "POST", `/associations/${associationId}/board-packets/${id}/download`);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.equals(downloaded)).toBe(true);
    opened.push(pdf);
  }
  expect(opened[0]!.equals(opened[1]!)).toBe(false);
  expect(await director.context().cookies()).toEqual([]);

  // ---- Refused by the address ----
  const before = await everythingKeptFor(database, associationId);
  await expectRefused("the director", director, alder, "/sign-in");
  for (const [who, page] of [["staff", staff], ["the Owner", owner]] as const) {
    await page.goto(address("app", "/sign-in"));
    await expectRefused(who, page, alder, "/sign-in");
  }

  // ---- Refused with the value of their own key or session in the Workspace's cookie ----
  await putInWorkspaceCookie(director.context(), new URL(shared[0]!.url).pathname.split("/").at(-1)!);
  await expectRefused("the director, with the link's key as a session", director, alder, "/sign-in");
  await putInWorkspaceCookie(staff.context(), await sessionValue(staff.context(), "hoa-staff-session"));
  await expectRefused("staff, with their session", staff, alder, "/sign-in");

  // People have one login for both surfaces, so an Owner's session is known here. It must still open nothing.
  await putInWorkspaceCookie(owner.context(), await sessionValue(owner.context(), "hoa-site-session"));
  await expectRefused("the Owner, with their session", owner, alder, "/two-factor/set-up");
  // It is still theirs at the Owner Area.
  await owner.goto(address(alder.subdomain, "/owner-area"));
  await expect(owner.getByText("Signed in as Alder Point Owner")).toBeVisible();
  // Nor may adding an authenticator, which the Workspace offers them.
  await enrolAuthenticator(owner);
  await expect(owner.getByRole("main")).toContainText("you aren't a Manager of any Association yet");
  await expectRefused("the Owner, with an authenticator", owner, alder, null);
  expect(await everythingKeptFor(database, associationId)).toEqual(before);

  // ---- The director and staff still reach what is theirs ----
  await director.goto(shared[0]!.url);
  await expect(director.getByRole("main")).toContainText(`${shared[0]!.version}, produced`);
  await staff.goto(address("staff", `/associations/${associationId}`));
  await expect(staff.getByRole("heading", { level: 1, name: alder.label, exact: true })).toBeVisible();

  // ---- And the Manager opens every address the others were refused ----
  for (const { pattern, method, isPage } of workspaceAddresses()) {
    await test.step(`the Manager opens ${pattern}`, async () => {
      const answer = await ask(manager, method, fill(pattern, associationId, ids));
      expect({ status: answer.status, redirected: answer.redirected }).toEqual({ status: 200, redirected: false });
      expect(answer.length).toBeGreaterThan(0);
      if (isPage) expect(answer.text).toContain(alder.label);
    });
  }
});

async function expectRefused(who: string, page: Page, { associationId, ids, label }: AssociationWithRecords, sentTo: SentTo) {
  // The Association picker, above every Association's own addresses, names none of it either.
  const picker = await ask(page, "GET", "/");
  expect(new URL(picker.url).pathname).toBe(sentTo ?? "/");
  expect(withoutOwnName(picker.text, label)).not.toContain(label);
  for (const { pattern, method, isPage } of workspaceAddresses()) {
    await test.step(`${who}: refused ${pattern}`, async () => {
      const at = fill(pattern, associationId, ids);
      const { status, redirected, url, text } = await ask(page, method, at);
      const path = new URL(url).pathname;
      expect({ status, redirected, path }).toEqual(
        isPage && sentTo ? { status: 200, redirected: true, path: sentTo } : { status: 404, redirected: false, path: at },
      );
      expect(withoutOwnName(text, label)).not.toContain(label);
      // A file's bytes needn't hold the label as text, so a download's whole answer is checked.
      if (!isPage) expect(text).toBe("Not found");
    });
  }
}

/** The Owner is greeted by their own name, which carries the Association's label as all its records do. */
const withoutOwnName = (text: string, label: string) => text.replaceAll(`${label} Owner`, "");

/** The value of the session cookie someone was given at their own address. */
async function sessionValue(context: BrowserContext, name: string): Promise<string> {
  const cookie = (await context.cookies()).find((cookie) => cookie.name === name && cookie.value !== "");
  if (!cookie) throw new Error(`There is no ${name} cookie to copy.`);
  return cookie.value;
}

async function putInWorkspaceCookie(context: BrowserContext, value: string) {
  await context.addCookies([
    { name: WORKSPACE_COOKIE, value, domain: "app.localhost", path: "/", httpOnly: true, sameSite: "Lax" },
  ]);
}

async function enrolAuthenticator(page: Page) {
  await page.goto(address("app", "/two-factor/set-up"));
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  const setupKey = (await page.getByTestId("setup-key").textContent())!.trim();
  await pasteInto(page, "Authentication code", totpCode(setupKey));
  await page.getByRole("button", { name: "Finish setting up" }).click();
  await expect(page).toHaveURL(address("app", "/"));
}

async function bytesFrom(page: Page, method: "GET" | "POST", at: string): Promise<Buffer> {
  const { status, bytes } = await page.evaluate(
    async ([method, at]) => {
      const response = await fetch(at, { method });
      return { status: response.status, bytes: [...new Uint8Array(await response.arrayBuffer())] };
    },
    [method, at] as const,
  );
  expect({ at, status }).toEqual({ at, status: 200 });
  return Buffer.from(bytes);
}
