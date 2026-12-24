import { execFile } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { test, type Browser, type Page } from "@playwright/test";

import { systemClock } from "@/server/clock/clock";
import { createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { inviteManager } from "@/server/people/invitations";
import { STAFF, uniqueEmail } from "../integration/support";
import {
  associationWithRecords,
  everythingKeptFor,
  type AssociationWithRecords,
  type WorkspaceRecordIds,
} from "../integration/workspace-records";
import { address } from "./addresses";
import { acceptAndEnrol, expect } from "./workspace";

/**
 * #233: two Associations with no login in common, a homeowners' association and
 * a condominium. Each one's Manager is refused every Workspace page and download
 * of the other's (D-120, D-122), and the other's records under their own
 * address, and nothing is recorded. Each then opens the same addresses for their
 * own Association, so every refusal is of something really there. Commands are
 * covered in tests/integration/manager-isolation.test.ts, and each page's own
 * guard in tests/unit/workspace-guards.test.ts.
 */

test.describe.configure({ timeout: 600_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const services = { database, files: createFileStore(), clock: systemClock, mailer };
const run = createCommandRunner(services);

/** Downloads asked for with a POST, because each is recorded. Any other route.ts answers a GET. */
const POSTED = [
  "/board-packets/[boardPacketVersionId]/download",
  "/notices/[noticeId]/mailing-list",
  "/notices/[noticeId]/print",
  "/records-export",
  "/roster/export",
];

test("a Manager of one Association is refused another's Workspace pages, downloads and records", async ({ browser }, testInfo) => {
  const makeBoardPacket = (manager: Actor, { associationId, noticeId }: { associationId: string; noticeId: string }) =>
    promisify(execFile)("npx", [
      ...["tsx", "tests/support/render-board-packet.ts", associationId, noticeId],
      ...[manager.id, manager.name, testInfo.outputPath(`${associationId}.pdf`)],
    ]);
  const alder = await associationWithRecords({ ...services, run }, { label: "Alder Point", governingChapter: "720", makeBoardPacket });
  const birch = await associationWithRecords({ ...services, run }, { label: "Birch Landing", governingChapter: "718", makeBoardPacket });
  const managers = [
    { page: await signedInManager(browser, alder), own: alder, other: birch },
    { page: await signedInManager(browser, birch), own: birch, other: alder },
  ];
  const addresses = workspaceAddresses();
  expect(addresses.map(({ pattern }) => pattern)).toEqual(expect.arrayContaining(["/", "/files/[fileId]", ...POSTED]));

  const before = [await everythingKeptFor(database, alder.associationId), await everythingKeptFor(database, birch.associationId)];
  for (const { page, own, other } of managers) {
    for (const { pattern, method, names } of addresses) {
      await test.step(`${own.label}'s Manager is refused ${pattern}`, async () => {
        await expectNotFound(page, method, fill(pattern, other.associationId, other.ids), other);
        // One of the other's records at a time, among the Manager's own.
        for (const name of names) {
          const ids = { ...own.ids, [name]: other.ids[name] };
          await expectNotFound(page, method, fill(pattern, own.associationId, ids), other);
        }
      });
    }
  }
  expect([await everythingKeptFor(database, alder.associationId), await everythingKeptFor(database, birch.associationId)]).toEqual(before);

  for (const { page, own, other } of managers) {
    for (const { pattern, method, isPage } of addresses) {
      await test.step(`${own.label}'s Manager opens ${pattern}`, async () => {
        const answer = await ask(page, method, fill(pattern, own.associationId, own.ids));
        // A condominium has no such page, for its own Manager either.
        if (pattern === "/documents/retention-rules" && own.chapter === "718") return expect(answer.status).toBe(404);
        expect({ status: answer.status, redirected: answer.redirected }).toEqual({ status: 200, redirected: false });
        expect(answer.length).toBeGreaterThan(0);
        if (isPage) expect(answer.text).toContain(own.label);
        expect(answer.text).not.toContain(other.label);
      });
    }
  }
});

interface WorkspaceAddress {
  /** Below the Association's own address, with its folders' names: "/contracts/[contractId]". */
  pattern: string;
  method: "GET" | "POST";
  isPage: boolean;
  /** The records it names. */
  names: (keyof WorkspaceRecordIds)[];
}

/** Every page and download under an Association's address, from the app's own folders, so one added later is covered too. */
function workspaceAddresses(): WorkspaceAddress[] {
  const root = path.resolve("src/app/workspace/associations/[associationId]");
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => /^(page\.tsx|route\.ts)$/.test(path.basename(file)))
    .sort()
    .map((file) => {
      const folder = path.dirname(file);
      const pattern = folder === "." ? "/" : `/${folder.split(path.sep).join("/")}`;
      const isPage = path.basename(file) === "page.tsx";
      return {
        pattern,
        method: POSTED.includes(pattern) ? "POST" : "GET",
        isPage,
        names: [...pattern.matchAll(/\[(\w+)\]/g)].map((match) => match[1] as keyof WorkspaceRecordIds),
      };
    });
}

function fill(pattern: string, associationId: string, ids: WorkspaceRecordIds): string {
  const rest = pattern.replace(/\[(\w+)\]/g, (_, name: string) => {
    const id = ids[name as keyof WorkspaceRecordIds];
    if (!id) throw new Error(`${pattern} names a record this test has none of: add ${name} to associationWithRecords.`);
    return id;
  });
  return `/associations/${associationId}${rest === "/" ? "" : rest}`;
}

async function expectNotFound(page: Page, method: "GET" | "POST", at: string, other: AssociationWithRecords) {
  const answer = await ask(page, method, at);
  // 404, and not the 405 of a route asked the wrong way.
  expect({ at, status: answer.status, redirected: answer.redirected }).toEqual({ at, status: 404, redirected: false });
  expect(answer.text).not.toContain(other.label);
}

/** Asked from the page, with its session: Node can't resolve *.localhost, the browser can. */
async function ask(page: Page, method: "GET" | "POST", at: string) {
  return page.evaluate(
    async ([method, at]) => {
      const response = await fetch(at, method === "POST" ? { method, body: new FormData() } : { method });
      const text = await response.text();
      return { status: response.status, redirected: response.redirected, length: text.length, text };
    },
    [method, at] as const,
  );
}

/** A second Manager of the Association, invited, enrolled and signed in: the Workspace asks for an authenticator. */
async function signedInManager(browser: Browser, { associationId, label }: AssociationWithRecords): Promise<Page> {
  const email = uniqueEmail("e2e");
  await run(inviteManager, STAFF, { associationId, email });
  const link = mailer.linksTo(email).find((url) => url.includes("/invitation/"))!;
  const page = await (await browser.newContext()).newPage();
  await acceptAndEnrol(page, link, `${label} Manager`);
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));
  return page;
}
