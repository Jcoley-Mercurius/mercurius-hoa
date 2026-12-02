import { describe, expect, it } from "vitest";

import { describeTypes, detectFileType, PHOTO_TYPES } from "@/server/files/file-types";

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((part) => (typeof part === "string" ? [...part].map((c) => c.charCodeAt(0)) : part)));

describe("detecting a file's type from its bytes (D-123)", () => {
  it.each([
    ["a JPEG", bytes([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), "jpeg"],
    ["a PNG", bytes([0x89], "PNG", [0x0d, 0x0a, 0x1a, 0x0a, 0, 0]), "png"],
    ["a WebP", bytes("RIFF", [0x24, 0, 0, 0], "WEBPVP8 "), "webp"],
    ["a PDF", bytes("%PDF-1.7\n"), "pdf"],
    ["a RIFF that isn't WebP (WAV)", bytes("RIFF", [0x24, 0, 0, 0], "WAVEfmt "), null],
    ["an SVG, which can carry script", bytes('<svg xmlns="http://www.w3.org/2000/svg">'), null],
    ["HTML", bytes("<!doctype html><html>"), null],
    ["plain text", bytes("hello"), null],
    ["a truncated PNG signature", bytes([0x89], "PNG"), null],
    ["nothing", bytes(), null],
  ])("%s → %s", (_label, content, type) => {
    expect(detectFileType(content)).toBe(type);
  });

  it("names the accepted types for a refusal", () => {
    expect(describeTypes(PHOTO_TYPES)).toBe("a JPEG, PNG or WebP image");
    expect(describeTypes(["pdf"])).toBe("a PDF file");
  });
});
