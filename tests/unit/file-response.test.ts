import { describe, expect, it } from "vitest";

import { fileResponse, type StoredFile } from "@/server/files/file-store";

/**
 * How a kept file is served (D-123): with its recorded type, never sniffed, and
 * downloaded rather than opened, except PDFs, which open in the browser.
 */

const file = (contentType: string): StoredFile => ({
  id: "4f9a2b9e-7d1c-4c55-9f0e-1f6f0a3b2c11",
  associationId: "1b2c3d4e-0000-4000-8000-000000000001",
  contentType,
  sizeBytes: 4,
  sha256: "a".repeat(64),
  storedAt: new Date("2026-11-16T19:00:00Z"),
});
const BYTES = new Uint8Array([1, 2, 3, 4]);

describe("fileResponse", () => {
  it.each([
    ["a Bid's PDF opens in the browser", "application/pdf", "inline"],
    ["a JPEG is downloaded", "image/jpeg", "attachment"],
    ["a PNG is downloaded", "image/png", "attachment"],
    ["a WebP is downloaded", "image/webp", "attachment"],
  ])("%s", (_case, contentType, disposition) => {
    const response = fileResponse(file(contentType), BYTES, { cache: "private" });
    expect(response.headers.get("Content-Type")).toBe(contentType);
    expect(response.headers.get("Content-Disposition")).toBe(disposition);
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Content-Length")).toBe("4");
  });

  it("never lets a protected file be cached, and rechecks a public one on each use", () => {
    expect(fileResponse(file("application/pdf"), BYTES, { cache: "private" }).headers.get("Cache-Control")).toBe(
      "private, no-store",
    );
    expect(fileResponse(file("image/jpeg"), BYTES, { cache: "public" }).headers.get("Cache-Control")).toBe(
      "public, no-cache",
    );
  });

  it("serves the bytes as kept", async () => {
    const response = fileResponse(file("application/pdf"), BYTES, { cache: "private" });
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(BYTES);
  });
});
