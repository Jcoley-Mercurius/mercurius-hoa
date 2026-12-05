import { deflateSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { accessibilityWarning, checkPdfAccessibility } from "@/server/files/pdf-accessibility";
import { fictionalPdf } from "@/seed/pdf";

/**
 * Ticket 17: the upload check on PDFs that can reach owners (D-159): a text layer
 * and tags. A screen on the file's own syntax, not a conformance check.
 */

const letter = { title: "Rules and Regulations", paragraphs: ["1. Quiet hours are 10 pm to 7 am."] };

describe("checkPdfAccessibility", () => {
  it("passes a tagged PDF with text", () => {
    expect(checkPdfAccessibility(fictionalPdf(letter))).toEqual({ hasTextLayer: true, tagged: true });
  });

  it("finds text but no tags in an untagged PDF", () => {
    expect(checkPdfAccessibility(fictionalPdf({ ...letter, tagged: false }))).toEqual({ hasTextLayer: true, tagged: false });
  });

  it("finds no text layer in a scan-like page of shapes", () => {
    expect(checkPdfAccessibility(fictionalPdf({ ...letter, text: false, tagged: false }))).toEqual({
      hasTextLayer: false,
      tagged: false,
    });
  });

  it("reads Flate-compressed content and object streams", () => {
    const content = deflateSync("BT /F1 11 Tf 72 700 Td (Compressed words) Tj ET");
    const catalog = deflateSync("<< /Type /Catalog /MarkInfo << /Marked true >> /StructTreeRoot 9 0 R >>");
    const file = Buffer.concat([
      Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /ObjStm /Filter /FlateDecode >>\nstream\n"),
      catalog,
      Buffer.from("\nendstream\nendobj\n2 0 obj\n<< /Resources << /Font << /F1 3 0 R >> >> >>\nendobj\n"),
      Buffer.from("4 0 obj\n<< /Filter /FlateDecode >>\nstream\r\n"),
      content,
      Buffer.from("\nendstream\nendobj\n%%EOF\n"),
    ]);
    expect(checkPdfAccessibility(new Uint8Array(file))).toEqual({ hasTextLayer: true, tagged: true });
  });

  it("finds nothing in a PDF that is only a header", () => {
    expect(checkPdfAccessibility(new TextEncoder().encode("%PDF-1.4\n%%EOF\n"))).toEqual({ hasTextLayer: false, tagged: false });
  });
});

describe("accessibilityWarning", () => {
  it("says nothing when both pass", () => {
    expect(accessibilityWarning({ hasTextLayer: true, tagged: true })).toBeNull();
  });

  it("warns about the missing text layer first", () => {
    expect(accessibilityWarning({ hasTextLayer: false, tagged: false })).toMatch(/^This PDF has no text layer/);
  });

  it("warns about missing tags", () => {
    expect(accessibilityWarning({ hasTextLayer: true, tagged: false })).toMatch(/^This PDF isn’t tagged|^This PDF isn't tagged/);
  });
});
