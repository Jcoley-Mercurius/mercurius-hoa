import { execFile } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import type { Browser, Page, TestInfo } from "@playwright/test";

import type { Actor, RunCommand } from "@/server/commands/command";
import type { MemoryTransport } from "@/server/mail/transport";
import { inviteManager } from "@/server/people/invitations";
import { STAFF, uniqueEmail } from "../integration/support";
import type { AssociationWithRecords, WorkspaceRecordIds } from "../integration/workspace-records";
import { address } from "./addresses";
import { acceptAndEnrol, expect } from "./workspace";

/**
 * Every address under an Association in the Workspace, and asking for one as
 * whoever a page is signed in as: for the tests of who is refused them (#233, #234).
 */

/** Downloads asked for with a POST, because each is recorded. Any other route.ts answers a GET. */
const POSTED = [
  "/board-packets/[boardPacketVersionId]/download",
  "/notices/[noticeId]/mailing-list",
  "/notices/[noticeId]/print",
  "/records-export",
  "/roster/export",
];

interface WorkspaceAddress {
  /** Below the Association's own address, with its folders' names: "/contracts/[contractId]". */
  pattern: string;
  method: "GET" | "POST";
  isPage: boolean;
  /** The records it names. */
  names: (keyof WorkspaceRecordIds)[];
}

/** Every page and download under an Association's address, from the app's own folders, so one added later is covered too. */
export function workspaceAddresses(): WorkspaceAddress[] {
  const root = path.resolve("src/app/workspace/associations/[associationId]");
  const addresses = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => /^(page\.tsx|route\.ts)$/.test(path.basename(file)))
    .sort()
    .map((file): WorkspaceAddress => {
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
  // Finding none, or missing some, would make every refusal pass.
  expect(addresses.map(({ pattern }) => pattern)).toEqual(expect.arrayContaining(["/", "/files/[fileId]", ...POSTED]));
  return addresses;
}

export function fill(pattern: string, associationId: string, ids: WorkspaceRecordIds): string {
  const rest = pattern.replace(/\[(\w+)\]/g, (_, name: string) => {
    const id = ids[name as keyof WorkspaceRecordIds];
    if (!id) throw new Error(`${pattern} names a record this test has none of: add ${name} to associationWithRecords.`);
    return id;
  });
  return `/associations/${associationId}${rest === "/" ? "" : rest}`;
}

/** Asked from the page, with its session: Node can't resolve *.localhost, the browser can. */
export async function ask(page: Page, method: "GET" | "POST", at: string) {
  return page.evaluate(
    async ([method, at]) => {
      const response = await fetch(at, method === "POST" ? { method, body: new FormData() } : { method });
      const text = await response.text();
      return { status: response.status, redirected: response.redirected, url: response.url, length: text.length, text };
    },
    [method, at] as const,
  );
}

/** Renders a Board Packet outside Playwright's own process, which can't. */
export const boardPacketMaker =
  (testInfo: TestInfo) =>
  (manager: Actor, { associationId, noticeId }: { associationId: string; noticeId: string }) =>
    promisify(execFile)("npx", [
      ...["tsx", "tests/support/render-board-packet.ts", associationId, noticeId],
      ...[manager.id, manager.name, testInfo.outputPath(`${associationId}.pdf`)],
    ]);

/** A second Manager of the Association, invited, enrolled and signed in: the Workspace asks for an authenticator. */
export async function signedInManager(
  browser: Browser,
  { run, mailer }: { run: RunCommand; mailer: MemoryTransport },
  { associationId, label }: AssociationWithRecords,
): Promise<Page> {
  const email = uniqueEmail("e2e");
  await run(inviteManager, STAFF, { associationId, email });
  const link = mailer.linksTo(email).find((url) => url.includes("/invitation/"))!;
  const page = await (await browser.newContext()).newPage();
  await acceptAndEnrol(page, link, `${label} Manager`);
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));
  return page;
}
