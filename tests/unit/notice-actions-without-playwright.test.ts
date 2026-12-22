import { describe, expect, it, vi } from "vitest";

/**
 * #75: on staging, Playwright couldn't load because its browsers.json wasn't
 * shipped with the function. Every Notice action shares a module with the Board
 * Packet's, which loaded Playwright with the module, so Publish Notice failed
 * with a 500 before it ran. Here Playwright can't be loaded at all: a Notice
 * still publishes, and only printing a PDF fails.
 */

const PLAYWRIGHT_MISSING = vi.hoisted(() => "Cannot find module '/var/task/node_modules/playwright-core/browsers.json'");

const run = vi.hoisted(() => vi.fn(async () => ({ version: 1 })));

vi.mock("playwright-core", () => {
  throw new Error(PLAYWRIGHT_MISSING);
});
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ refresh: vi.fn(), updateTag: vi.fn() }));
vi.mock("@/server/people/runtime", () => ({ peopleServices: () => ({ run }) }));
vi.mock("@/app/workspace/associations/[associationId]/act", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/workspace/associations/[associationId]/act")>()),
  managerActor: async () => ({ kind: "manager", id: "manager-1", name: "Dana Whitfield" }),
}));

describe("a Notice when Playwright can't be loaded", () => {
  it("publishes", async () => {
    const { publishNoticeAction } = await import("@/app/workspace/associations/[associationId]/notices/actions");
    const { publishNotice } = await import("@/server/notices/commands");

    const state = await publishNoticeAction("association-1", "notice-1", { problem: null }, new FormData());

    expect(state).toEqual({ problem: null, saved: "Published. The Notice is on the Notices Page." });
    expect(run).toHaveBeenCalledWith(
      publishNotice,
      { kind: "manager", id: "manager-1", name: "Dana Whitfield" },
      { associationId: "association-1", noticeId: "notice-1", acknowledgeLate: false },
    );
  }, 60_000);

  it("fails only when a PDF is printed, with Playwright's own error", async () => {
    const { getPdfRenderer } = await import("@/server/pdf/runtime");
    const renderer = getPdfRenderer();

    const printing = renderer.render("<p>Board Packet</p>", {
      title: "Board Packet",
      language: "en-US",
      producer: "Mercurius HOA",
    });

    // Vitest wraps the module's own error: the cause is what Playwright threw.
    const error = await printing.then(() => null, (thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(Error);
    expect(String((error as Error).cause ?? error)).toContain(PLAYWRIGHT_MISSING);
  });
});
