import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFStream } from "pdf-lib";

/**
 * Finishes a tagged PDF that headless Chromium printed so it meets PDF/UA-1
 * (D-160). Chromium already tags the page content from the HTML, embeds its
 * fonts, and writes a title, a language and the bookmark outline. It leaves
 * five things for here:
 *
 * - Its page margin boxes (the footer on every page) are drawn as text that is
 *   neither tagged nor marked as an artifact. That text always sits outside any
 *   marked content, so each text object at the top level of a page is marked as
 *   an artifact: a running footer is pagination, not content (ISO 14289-1, 7.8).
 * - The catalogue needs an XMP metadata stream with the title and the PDF/UA
 *   identification (7.1).
 * - A viewer should show the title, not the file name (DisplayDocTitle, 7.1).
 * - Chromium tags some inline elements with types PDF 1.7 doesn't define, such
 *   as Strong. Each is mapped to a standard type in the role map (7.1).
 * - It puts a list item's content straight in its LI, which may hold only a
 *   label and a body (7.2). That content is moved into an LBody, and the parent
 *   tree follows it.
 *
 * Text inside marked content is left as it is, so real content is never
 * untagged. veraPDF checks the result in CI.
 */

export interface PdfIdentity {
  title: string;
  /** A BCP 47 tag, such as "en-US". */
  language: string;
  /** Recorded as the file's producer and creator. */
  producer: string;
}

export async function finishTaggedPdf(bytes: Uint8Array, { title, language, producer }: PdfIdentity): Promise<Uint8Array> {
  const document = await PDFDocument.load(bytes, { updateMetadata: false });
  for (const page of document.getPages()) {
    const contents = page.node.Contents();
    if (!contents) continue;
    const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => document.context.lookup(ref)) : [contents];
    const source = streams.map((stream) => latin1(streamBytes(stream))).join("\n");
    page.node.set(
      PDFName.of("Contents"),
      document.context.register(document.context.flateStream(fromLatin1(markUntaggedText(source)))),
    );
  }

  mapNonStandardTypes(document);
  wrapListItemBodies(document);
  document.setTitle(title, { showInWindowTitleBar: true });
  document.setLanguage(language);
  document.setProducer(producer);
  document.setCreator(producer);
  const metadata = document.context.stream(new TextEncoder().encode(xmp(title, language, producer)), {
    Type: "Metadata",
    Subtype: "XML",
  });
  document.catalog.set(PDFName.of("Metadata"), document.context.register(metadata));
  return document.save({ useObjectStreams: false });
}

/** The structure types ISO 32000-1:2008, 14.8.4 defines. */
const STANDARD_TYPES = new Set(
  (
    "Document Part Art Sect Div BlockQuote Caption TOC TOCI Index NonStruct Private H H1 H2 H3 H4 H5 H6 P L LI Lbl " +
    "LBody Table TR TH TD THead TBody TFoot Span Quote Note Reference BibEntry Code Link Annot Ruby RB RT RP Warichu " +
    "WT WP Figure Formula Form"
  ).split(" "),
);
/** Inline emphasis and the like read as a Span; any other unknown type is a grouping with no meaning of its own. */
const INLINE_TYPES = new Set(["Strong", "Em", "B", "I", "U", "S", "Sub", "Sup", "Mark", "Small", "Abbr", "Cite", "Time"]);

/** Adds a role map entry for each structure type in the tree that isn't standard and isn't mapped already. */
function mapNonStandardTypes(document: PDFDocument) {
  const root = document.catalog.lookupMaybe(PDFName.of("StructTreeRoot"), PDFDict);
  if (!root) return;
  const roleMap = root.lookupMaybe(PDFName.of("RoleMap"), PDFDict) ?? document.context.obj({});
  const seen = new Set<PDFDict>();
  const visit = (node: unknown) => {
    const value = node instanceof PDFRef ? document.context.lookup(node) : node;
    if (value instanceof PDFArray) return value.asArray().forEach(visit);
    if (!(value instanceof PDFDict) || seen.has(value)) return;
    seen.add(value);
    const type = value.get(PDFName.of("S"));
    if (type instanceof PDFName) {
      const name = type.decodeText();
      if (!STANDARD_TYPES.has(name) && !roleMap.has(type)) {
        roleMap.set(type, PDFName.of(INLINE_TYPES.has(name) ? "Span" : "NonStruct"));
      }
    }
    visit(value.get(PDFName.of("K")));
  };
  visit(root.get(PDFName.of("K")));
  root.set(PDFName.of("RoleMap"), roleMap);
}

/**
 * Gives each LI whose content isn't already a label and a body one LBody holding
 * all of it. Content marked on a page moves with it: each parent-tree entry for
 * the LI now names the LBody.
 */
function wrapListItemBodies(document: PDFDocument) {
  const { context } = document;
  const root = document.catalog.lookupMaybe(PDFName.of("StructTreeRoot"), PDFDict);
  if (!root) return;
  const moved = new Map<string, PDFRef>();
  const typeOf = (node: unknown) => {
    const value = node instanceof PDFRef ? context.lookup(node) : node;
    const type = value instanceof PDFDict ? value.get(PDFName.of("S")) : undefined;
    return type instanceof PDFName ? type.decodeText() : null;
  };
  const kidsOf = (dict: PDFDict): unknown[] => {
    const kids = dict.get(PDFName.of("K"));
    const value = kids instanceof PDFRef ? context.lookup(kids) : kids;
    if (value === undefined) return [];
    return value instanceof PDFArray ? value.asArray() : [kids];
  };
  const seen = new Set<PDFDict>();
  const visit = (ref: PDFRef) => {
    const dict = context.lookup(ref);
    if (!(dict instanceof PDFDict) || seen.has(dict)) return;
    seen.add(dict);
    const kids = kidsOf(dict);
    if (typeOf(dict) === "LI" && kids.length > 0 && !kids.every((kid) => ["Lbl", "LBody"].includes(typeOf(kid) ?? ""))) {
      const body = context.nextRef();
      const lbody = context.obj({ Type: "StructElem", S: "LBody", P: ref });
      lbody.set(PDFName.of("K"), dict.get(PDFName.of("K"))!);
      const page = dict.get(PDFName.of("Pg"));
      if (page) lbody.set(PDFName.of("Pg"), page);
      context.assign(body, lbody);
      for (const kid of kids) {
        if (kid instanceof PDFRef && typeOf(kid) !== null) context.lookup(kid, PDFDict).set(PDFName.of("P"), body);
      }
      dict.set(PDFName.of("K"), body);
      moved.set(ref.toString(), body);
    }
    for (const kid of kidsOf(dict)) if (kid instanceof PDFRef) visit(kid);
  };
  for (const kid of kidsOf(root)) if (kid instanceof PDFRef) visit(kid);
  if (moved.size === 0) return;

  const renamed = (value: unknown) => (value instanceof PDFRef ? moved.get(value.toString()) : undefined);
  const relink = (node: unknown) => {
    const tree = node instanceof PDFRef ? context.lookup(node) : node;
    if (!(tree instanceof PDFDict)) return;
    const nums = tree.lookupMaybe(PDFName.of("Nums"), PDFArray);
    for (let index = 1; nums && index < nums.size(); index += 2) {
      const entry = nums.get(index);
      const replacement = renamed(entry);
      if (replacement) {
        nums.set(index, replacement);
        continue;
      }
      const parents = entry instanceof PDFRef ? context.lookup(entry) : entry;
      if (parents instanceof PDFArray) {
        parents.asArray().forEach((parent, at) => {
          const swapped = renamed(parent);
          if (swapped) parents.set(at, swapped);
        });
      }
    }
    tree.lookupMaybe(PDFName.of("Kids"), PDFArray)?.asArray().forEach(relink);
  };
  relink(root.get(PDFName.of("ParentTree")));
}

function streamBytes(stream: unknown): Uint8Array {
  if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode();
  if (stream instanceof PDFStream) return stream.getContents();
  throw new Error("A page's content isn't a stream.");
}

/** One byte to one character, so a content stream's binary strings survive the round trip. */
function latin1(bytes: Uint8Array): string {
  let text = "";
  for (let start = 0; start < bytes.length; start += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return text;
}

function fromLatin1(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index++) bytes[index] = text.charCodeAt(index);
  return bytes;
}

/**
 * Wraps each text object (BT … ET) that sits outside all marked content in
 * `/Artifact BMC … EMC`. Pure; everything else is kept byte for byte.
 */
export function markUntaggedText(content: string): string {
  let depth = 0;
  let open = false;
  let output = "";
  let copied = 0;
  for (const operator of operators(content)) {
    switch (operator.name) {
      case "BDC":
      case "BMC":
        depth++;
        break;
      case "EMC":
        depth = Math.max(0, depth - 1);
        break;
      case "BT":
        if (depth === 0) {
          output += content.slice(copied, operator.start) + "/Artifact BMC\n";
          copied = operator.start;
          open = true;
        }
        break;
      case "ET":
        if (open) {
          output += content.slice(copied, operator.end) + "\nEMC";
          copied = operator.end;
          open = false;
        }
        break;
    }
  }
  return output + content.slice(copied);
}

const WHITESPACE = new Set([" ", "\n", "\r", "\t", "\f", "\0"]);
const DELIMITERS = new Set(["(", ")", "<", ">", "[", "]", "{", "}", "/", "%"]);
const OPERAND = /^(?:[+-]?(?:\d+\.?\d*|\.\d+)|true|false|null)$/;

/**
 * The operators in a content stream, with where each starts and ends. Operands
 * are skipped: strings (with their escapes and nesting), hex strings, names,
 * numbers, arrays and dictionaries, and an inline image's data.
 */
function* operators(content: string): Generator<{ name: string; start: number; end: number }> {
  let at = 0;
  const length = content.length;
  while (at < length) {
    const character = content[at]!;
    if (WHITESPACE.has(character)) {
      at++;
    } else if (character === "%") {
      while (at < length && content[at] !== "\n" && content[at] !== "\r") at++;
    } else if (character === "(") {
      let nesting = 0;
      for (; at < length; at++) {
        const inside = content[at];
        if (inside === "\\") at++;
        else if (inside === "(") nesting++;
        else if (inside === ")" && --nesting === 0) {
          at++;
          break;
        }
      }
    } else if (content.startsWith("<<", at) || content.startsWith(">>", at)) {
      at += 2;
    } else if (character === "<") {
      const close = content.indexOf(">", at);
      at = close === -1 ? length : close + 1;
    } else if (character === "/") {
      at++;
      while (at < length && !WHITESPACE.has(content[at]!) && !DELIMITERS.has(content[at]!)) at++;
    } else if (DELIMITERS.has(character)) {
      at++;
    } else {
      const start = at;
      while (at < length && !WHITESPACE.has(content[at]!) && !DELIMITERS.has(content[at]!)) at++;
      const word = content.slice(start, at);
      if (OPERAND.test(word)) continue;
      yield { name: word, start, end: at };
      if (word === "ID") {
        // An inline image's data runs to the EI that follows whitespace.
        const end = /\sEI(?=\s|$)/g;
        end.lastIndex = at;
        const found = end.exec(content);
        at = found ? found.index + 3 : length;
      }
    }
  }
}

/** The XMP packet: title, language, producer and the PDF/UA-1 identification. */
function xmp(title: string, language: string, producer: string): string {
  return [
    `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>`,
    `<x:xmpmeta xmlns:x="adobe:ns:meta/">`,
    `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">`,
    `<rdf:Description rdf:about=""`,
    ` xmlns:dc="http://purl.org/dc/elements/1.1/"`,
    ` xmlns:pdf="http://ns.adobe.com/pdf/1.3/"`,
    ` xmlns:pdfuaid="http://www.aiim.org/pdfua/ns/id/">`,
    `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(title)}</rdf:li></rdf:Alt></dc:title>`,
    `<dc:language><rdf:Bag><rdf:li>${escapeXml(language)}</rdf:li></rdf:Bag></dc:language>`,
    `<pdf:Producer>${escapeXml(producer)}</pdf:Producer>`,
    `<pdfuaid:part>1</pdfuaid:part>`,
    `</rdf:Description>`,
    `</rdf:RDF>`,
    `</x:xmpmeta>`,
    `<?xpacket end="w"?>`,
  ].join("\n");
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
