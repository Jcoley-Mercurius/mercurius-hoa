import { afterEach, describe, expect, it, vi } from "vitest";

import { reportingInterruption } from "../../scripts/interruption";

afterEach(() => vi.restoreAllMocks());

describe("stopping the script while the change is being saved", () => {
  it.each(["SIGINT", "SIGTERM", "SIGHUP"] as const)("says the outcome is unknown and exits 4 on %s", async (signal) => {
    const said = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const exit = vi.fn();
    const before = process.listenerCount(signal);
    let finish = () => {};
    const work = reportingInterruption(() => new Promise<void>((resolve) => (finish = resolve)), exit);

    process.emit(signal, signal);
    expect(exit).toHaveBeenCalledExactlyOnceWith(4);
    expect(said.mock.calls.join("\n")).toMatch(/UNKNOWN: .*may or may not have been saved/);

    finish();
    await work;
    expect(process.listenerCount(signal)).toBe(before);
  });

  it("stops listening when the change fails too, and passes the failure on", async () => {
    const before = process.listenerCount("SIGINT");
    await expect(reportingInterruption(() => Promise.reject(new Error("failed")), vi.fn())).rejects.toThrow("failed");
    expect(process.listenerCount("SIGINT")).toBe(before);
  });
});
