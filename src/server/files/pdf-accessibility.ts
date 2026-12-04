import { inflateSync } from "node:zlib";

/**
 * The upload check on a PDF that can reach owners (D-159), pure: does it have a
 * text layer, and is it tagged? A failure is a warning for the Workspace, never a
 * refusal, and owners never see it.
 *
 * It reads the file's own syntax rather than rendering it, so it is a screen,
 * not a conformance check:
 *
 * - Text layer: a font resource and at least one text-showing operator (Tj, TJ,
 *   ' or ") in the page content. A scanned page with OCR text counts, even when
 *   the text is invisible. A scan with no OCR has neither.
 * - Tagged: the catalogue has a structure tree (/StructTreeRoot) and says it is
 *   marked (/MarkInfo << /Marked true >>).
 *
 * Compressed (Flate) streams, including object streams, are inflated first, each
 * up to a limit; a stream that won't inflate is read as it is. An encrypted PDF
 * can't be read, so it fails both checks.
 */

export interface PdfAccessibility {
  hasTextLayer: boolean;
  tagged: boolean;
}

/** The most any one stream may inflate to; a larger one is skipped. */
const MAX_INFLATED_BYTES = 16 * 1024 * 1024;

export function checkPdfAccessibility(bytes: Uint8Array): PdfAccessibility {
  const syntax = readableSyntax(bytes);
  const hasFont = syntax.some((part) => /\/Font\b/.test(part));
  const showsText = syntax.some((part) => /(?:\)|>|\])\s*(?:Tj|TJ|'|")/.test(part));
  const structureTree = syntax.some((part) => /\/StructTreeRoot\b/.test(part));
  const marked = syntax.some((part) => /\/Marked\s+true\b/.test(part));
  return { hasTextLayer: hasFont && showsText, tagged: structureTree && marked };
}

/** The file as text (Latin-1, one character per byte), then each stream that inflates. */
function readableSyntax(bytes: Uint8Array): string[] {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = buffer.toString("latin1");
  const parts = [text];
  const start = /(?<!end)stream\r?\n/g;
  for (let match = start.exec(text); match; match = start.exec(text)) {
    const from = match.index + match[0].length;
    const to = text.indexOf("endstream", from);
    if (to < 0) break;
    try {
      parts.push(inflateSync(buffer.subarray(from, to), { maxOutputLength: MAX_INFLATED_BYTES }).toString("latin1"));
    } catch {
      // Not Flate, damaged or too large: only its raw bytes, already in the text, are read.
    }
    start.lastIndex = to + "endstream".length;
  }
  return parts;
}

/** What the Workspace says about a failed check; null when both pass. */
export function accessibilityWarning({ hasTextLayer, tagged }: PdfAccessibility): string | null {
  if (!hasTextLayer) {
    return "This PDF has no text layer, so screen readers can't read it and owners can't search it. It may be a scan: if you can, post a copy with text (run OCR on it) and tags.";
  }
  if (!tagged) {
    return "This PDF isn't tagged, so screen readers may read it in the wrong order or miss headings and tables. If you can, export it again as a tagged PDF.";
  }
  return null;
}
