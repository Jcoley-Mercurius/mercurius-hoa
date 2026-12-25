import { test, type Page } from "@playwright/test";

import { systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import {
  associationWithRecords,
  everythingKeptFor,
  type AssociationWithRecords,
} from "../integration/workspace-records";
import { expect } from "./workspace";
import { ask, boardPacketMaker, fill, signedInManager, workspaceAddresses } from "./workspace-addresses";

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
const app = { database, files: createFileStore(), clock: systemClock, mailer };
const services = { ...app, run: createCommandRunner(app) };

test("a Manager of one Association is refused another's Workspace pages, downloads and records", async ({ browser }, testInfo) => {
  const makeBoardPacket = boardPacketMaker(testInfo);
  const alder = await associationWithRecords(services, { label: "Alder Point", governingChapter: "720", makeBoardPacket });
  const birch = await associationWithRecords(services, { label: "Birch Landing", governingChapter: "718", makeBoardPacket });
  const managers = [
    { page: await signedInManager(browser, services, alder), own: alder, other: birch },
    { page: await signedInManager(browser, services, birch), own: birch, other: alder },
  ];
  const addresses = workspaceAddresses();

  const before = [await everythingKeptFor(database, alder.associationId), await everythingKeptFor(database, birch.associationId)];
  for (const { page, own, other } of managers) {
    for (const { pattern, method, isPage, names } of addresses) {
      await test.step(`${own.label}'s Manager is refused ${pattern}`, async () => {
        await expectNotFound(page, { method, isPage }, fill(pattern, other.associationId, other.ids), other);
        // One of the other's records at a time, among the Manager's own.
        for (const name of names) {
          const ids = { ...own.ids, [name]: other.ids[name] };
          await expectNotFound(page, { method, isPage }, fill(pattern, own.associationId, ids), other);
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

async function expectNotFound(
  page: Page,
  { method, isPage }: { method: "GET" | "POST"; isPage: boolean },
  at: string,
  other: AssociationWithRecords,
) {
  const answer = await ask(page, method, at);
  // 404, and not the 405 of a route asked the wrong way.
  expect({ at, status: answer.status, redirected: answer.redirected }).toEqual({ at, status: 404, redirected: false });
  expect(answer.text).not.toContain(other.label);
  // A file's bytes needn't hold the label as text, so a download's whole answer is checked.
  if (!isPage) expect(answer.text).toBe("Not found");
}
