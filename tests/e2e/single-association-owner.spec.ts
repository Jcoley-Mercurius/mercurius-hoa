import { test, type Page } from "@playwright/test";

import { createAssociation, editAssociationRecord, launchSite } from "@/server/associations/commands";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { inviteOwner } from "@/server/owner-area/invitations";
import { applyRosterUpload } from "@/server/roster/commands";
import { getRoster } from "@/server/roster/queries";
import { ROSTER_TEMPLATE } from "@/server/roster/roster-csv";
import { publishOwnerFiles } from "../integration/owner-files";
import { invitedManager, PASSWORD, STAFF, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { address } from "./addresses";
import { expect } from "./workspace";

/**
 * HOA-LAUNCH-003B: two Associations with no login in common. An Owner of the
 * first reads their own Owner Area and is refused the second's: at its sign-in
 * form, on every Owner Area page and at every file address, even with their
 * session's cookie put on the second's address by hand. The second's own Owner
 * reads the same pages and files, so each refusal is of something really there.
 * The launch's hosted check used the demo Owner, who has access in every demo
 * (D-150), so it couldn't test this (#75, stage 15).
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock: systemClock, mailer, files });

const OWNER_AREA_PAGES = [
  "/owner-area",
  "/owner-area/documents",
  "/owner-area/meetings",
  "/owner-area/contracts",
  "/owner-area/bid-lists",
  "/owner-area/your-details",
  "/owner-area/your-login",
];

test("an Owner of one Association is refused another's Owner Area pages and files", async ({ browser }) => {
  const alder = await associationWithOwner("Alder Point", "Ada Lovelace");
  const birch = await associationWithOwner("Birch Landing", "Grace Hopper");
  const ada = await (await browser.newContext()).newPage();
  const grace = await (await browser.newContext()).newPage();
  await acceptAndSignIn(ada, alder);
  await acceptAndSignIn(grace, birch);

  // ---- Each reads their own: the same pages and files are refused below ----
  for (const [page, own] of [[ada, alder], [grace, birch]] as const) {
    for (const [section, file] of [
      ["/owner-area/documents", own.files.document],
      ["/owner-area/contracts", own.files.contract],
      ["/owner-area/meetings", own.files.meetingDocument],
    ] as const) {
      await page.goto(address(own.subdomain, section));
      await expect(page.locator("main")).toContainText(file.title);
      const fetched = await fetchFrom(page, file.path);
      expect(fetched.status).toBe(200);
      expect(Buffer.from(fetched.bytes).equals(Buffer.from(file.bytes))).toBe(true);
    }
  }

  // ---- Birch's files don't exist at Alder's address, for an Owner signed in there ----
  await ada.goto(address(alder.subdomain, "/owner-area"));
  for (const file of Object.values(birch.files)) await expectNotFound(ada, file.path);

  // ---- Ada's session stays at Alder: Birch asks her to sign in, then refuses her login ----
  await ada.goto(address(birch.subdomain, "/owner-area/documents"));
  await expect(ada).toHaveURL(address(birch.subdomain, "/sign-in?next=%2Fowner-area%2Fdocuments"));
  await ada.getByLabel("E-mail address").fill(alder.email);
  await ada.getByLabel("Password").fill(PASSWORD);
  await ada.getByRole("button", { name: "Sign in" }).click();
  await expect(ada.locator("main").getByRole("alert")).toContainText(
    "This login doesn't have access to the Birch Landing Owner Area.",
  );
  await ada.goto(address(birch.subdomain, "/owner-area"));
  await expect(ada).toHaveURL(address(birch.subdomain, "/sign-in?next=%2Fowner-area"));

  // ---- Her cookie, copied to Birch's address: a session, and still no access ----
  const own = (await ada.context().cookies(address(alder.subdomain))).filter((cookie) => cookie.value !== "");
  expect(own.length).toBeGreaterThan(0);
  await ada.context().addCookies(own.map((cookie) => ({ ...cookie, domain: `${birch.subdomain}.localhost` })));
  for (const path of OWNER_AREA_PAGES) {
    await ada.goto(address(birch.subdomain, path));
    await expect(ada.getByRole("heading", { level: 1, name: "No Owner Area access" })).toBeVisible();
    await expect(ada.locator("body")).not.toContainText(
      new RegExp([...Object.values(birch.files).map((file) => file.title), "Grace Hopper", birch.email].join("|")),
    );
  }
  for (const file of [...Object.values(birch.files), ...Object.values(alder.files)]) await expectNotFound(ada, file.path);

  // ---- Her own Owner Area still works ----
  await ada.goto(address(alder.subdomain, "/owner-area/documents"));
  await expect(ada.getByText("Signed in as Ada Lovelace")).toBeVisible();
  await expect(ada.locator("main")).toContainText(alder.files.document.title);
});

/** A launched Association with one owner invited to its Owner Area, and one file of each kind Published. */
async function associationWithOwner(displayName: string, ownerName: string) {
  const subdomain = uniqueSubdomain("e2e");
  const { associationId } = await run(createAssociation, STAFF, {
    legalName: `${displayName} Homeowners' Association, Inc.`,
    county: "Lee",
    subdomain,
    demo: false,
  });
  const manager = await invitedManager({ run, mailer }, associationId);
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName, firmName: "Gulfside Management", firmPhone: "(239) 555-0123" },
  });
  const parcel = ["99-47-24-01-00900.0010", "1 Egret Run", ownerName, "1 Egret Run", ...Array(6).fill("")].join(",");
  await run(applyRosterUpload, manager, { associationId, csv: [ROSTER_TEMPLATE.trim(), parcel].join("\r\n") });
  await run(launchSite, manager, { associationId, authorisingDirector: "Avery Director" });
  const published = await publishOwnerFiles({ run, files, clock: systemClock }, manager, associationId, displayName);

  const ownerId = (await getRoster(database, associationId)).owners.find((owner) => owner.name === ownerName)!.id;
  const email = uniqueEmail("owner", "example.com");
  await run(inviteOwner, manager, { associationId, person: { ownerId }, email });
  const invitation = mailer.linksTo(email).find((url) => url.includes("/invitation/"))!;
  return { subdomain, email, invitation, files: published };
}

async function acceptAndSignIn(page: Page, { subdomain, email, invitation }: { subdomain: string; email: string; invitation: string }) {
  await page.goto(invitation);
  await page.getByRole("checkbox", { name: /^I own Parcel/ }).check();
  await page.getByLabel("Choose a password").fill(PASSWORD);
  await page.getByRole("button", { name: "Accept and set up my login" }).click();
  await expect(page).toHaveURL(address(subdomain, "/sign-in?accepted=1"));
  await page.getByLabel("E-mail address").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(address(subdomain, "/owner-area"));
}

/** Fetched from the page, with its session: Node can't resolve *.localhost, the browser can. */
async function fetchFrom(page: Page, path: string) {
  return page.evaluate(async (from) => {
    const response = await fetch(from);
    return { status: response.status, redirected: response.redirected, bytes: [...new Uint8Array(await response.arrayBuffer())] };
  }, path);
}

/** A plain "Not found", not a sign-in page: the visitor is signed in, and is told nothing more. */
async function expectNotFound(page: Page, path: string) {
  const { status, redirected, bytes } = await fetchFrom(page, path);
  expect({ status, redirected, body: Buffer.from(bytes).toString() }).toEqual({ status: 404, redirected: false, body: "Not found" });
}
