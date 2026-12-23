import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, type PDFPage } from "pdf-lib";

/**
 * The lines of text on each page of a PDF Chromium printed, top to bottom as
 * laid out, without the running footer. Enough for tests to see where a page or
 * a line breaks: it reads only what Chromium writes (text shown as glyph ids in
 * a tagged span, with a map back to characters), not any PDF.
 */
export async function printedLines(pdf: Uint8Array): Promise<string[][]> {
  const document = await PDFDocument.load(pdf);
  const maps = new Map<unknown, Map<string, string>>();
  return document.getPages().map((page) => linesOf(page, maps));
}

const decoded = (stream: PDFRawStream) => Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1");

function linesOf(page: PDFPage, maps: Map<unknown, Map<string, string>>): string[] {
  const { context } = page.doc;
  const fonts = page.node.Resources()?.lookupMaybe(PDFName.of("Font"), PDFDict);
  const fontMap = (name: string) => {
    const font = fonts!.lookup(PDFName.of(name), PDFDict);
    if (!maps.has(font)) maps.set(font, characterMap(decoded(font.lookup(PDFName.of("ToUnicode")) as PDFRawStream)));
    return maps.get(font)!;
  };
  const contents = page.node.get(PDFName.of("Contents"));
  const streams = contents instanceof PDFArray ? contents.asArray() : [contents];
  const content = streams.map((ref) => decoded(context.lookup(ref) as PDFRawStream)).join("\n");

  const lines: { y: number; text: string }[] = [];
  // Marked-content depth: the footer is an artifact, outside every tagged span.
  const spans: boolean[] = [];
  let map = new Map<string, string>();
  let y = 0;
  const tokens = /\/\S+ <<[^>]*\/MCID \d+[^>]*>>\s*BDC|\/\S+(?: <<[^>]*>>)?\s+B[DM]C|\bEMC\b|\/(\S+) [\d.]+ Tf|(?:[-\d.]+ ){5}([-\d.]+) Tm|[-\d.]+ ([-\d.]+) Td|<([0-9A-Fa-f]*)> Tj/g;
  for (const [token, font, tm, td, glyphs] of content.matchAll(tokens)) {
    if (/B[DM]C$/.test(token)) spans.push(token.includes("/MCID"));
    else if (token === "EMC") spans.pop();
    else if (font) map = fontMap(font);
    else if (tm) y = Number(tm);
    else if (td) y += Number(td);
    else if (glyphs && spans.includes(true)) {
      const text = glyphs.match(/.{4}/g)!.map((glyph) => map.get(glyph.toUpperCase()) ?? "\uFFFD").join("");
      const last = lines.at(-1);
      if (last && Math.abs(last.y - y) < 1) last.text += text;
      else lines.push({ y, text });
    }
  }
  return lines.map((line) => line.text);
}

/** A font's glyph ids (four hex digits) to the characters they stand for, from its ToUnicode map. */
function characterMap(cmap: string): Map<string, string> {
  const map = new Map<string, string>();
  const characters = (hex: string) => String.fromCharCode(...hex.match(/.{4}/g)!.map((unit) => parseInt(unit, 16)));
  for (const [, body] of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const [, glyph, to] of body!.matchAll(/<(\w+)>\s*<(\w+)>/g)) map.set(glyph!.toUpperCase(), characters(to!));
  }
  for (const [, body] of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const [, from, until, to] of body!.matchAll(/<(\w+)>\s*<(\w+)>\s*<(\w+)>/g)) {
      const start = parseInt(from!, 16);
      for (let glyph = start; glyph <= parseInt(until!, 16); glyph++) {
        map.set(glyph.toString(16).toUpperCase().padStart(4, "0"), String.fromCharCode(parseInt(to!, 16) + glyph - start));
      }
    }
  }
  return map;
}
