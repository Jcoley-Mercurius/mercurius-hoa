import { describe, expect, it } from "vitest";

import { checkPdfAccessibility } from "@/server/files/pdf-accessibility";
import { writePdf } from "@/server/files/pdf-writer";

/**
 * The PDF writer for documents the app makes, such as retention rules from the
 * app's draft (D-090): a heading and paragraphs on as many pages as they need,
 * tagged so they pass the upload check (D-159).
 */

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");
const shown = (bytes: Uint8Array) => [...text(bytes).matchAll(/\((.*?)\) Tj/g)].map((match) => match[1]).join(" ");

describe("writePdf", () => {
  it("writes a tagged page with a title and language", () => {
    const bytes = writePdf({ title: "Records retention rules", paragraphs: ["One rule."], producer: "Mercurius HOA" });
    expect(text(bytes).startsWith("%PDF-1.7")).toBe(true);
    expect(text(bytes)).toContain("/Title (Records retention rules)");
    expect(text(bytes)).toContain("/Lang (en-US)");
    expect(text(bytes)).toContain("/Count 1");
    expect(checkPdfAccessibility(bytes)).toEqual({ hasTextLayer: true, tagged: true });
    expect(shown(bytes)).toBe("Records retention rules One rule.");
  });

  it("flows long text onto further pages, every word in order, still tagged", () => {
    const paragraphs = Array.from({ length: 40 }, (_, index) => `${index + 1}. ${"word ".repeat(60).trim()}`);
    const bytes = writePdf({ title: "Long rules", paragraphs, producer: "Mercurius HOA" });
    const pages = Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(text(bytes))![1]);
    expect(pages).toBeGreaterThan(2);
    expect(text(bytes)).toContain(`/StructParents ${pages - 1}`);
    expect(text(bytes)).toContain("/Type /MCR"); // a paragraph split across two pages
    expect(checkPdfAccessibility(bytes)).toEqual({ hasTextLayer: true, tagged: true });
    expect(shown(bytes)).toBe(["Long rules", ...paragraphs].join(" "));
  });

  it("escapes brackets and writes typographic quotes in WinAnsi", () => {
    const bytes = writePdf({ title: "T", paragraphs: ["(4)(a) “quoted” – back\\slash"], producer: "Mercurius HOA" });
    expect(text(bytes)).toContain("(\\(4\\)\\(a\\) \\223quoted\\224 \\226 back\\\\slash) Tj");
  });
});
