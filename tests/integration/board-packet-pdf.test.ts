import { mkdir, writeFile } from "node:fs/promises";

import { decodePDFRawStream, PDFArray, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFString, type PDFPage } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";

import { boardPacketHtml } from "@/server/board-packets/document";
import { boardPacket, DOCUMENTS_HEADING, PACKET_FOOTER } from "@/server/board-packets/packet";
import { checkPdfAccessibility } from "@/server/files/pdf-accessibility";
import { writePdf } from "@/server/files/pdf-writer";
import { chromiumRenderer } from "@/server/pdf/renderer";
import { canInclude, flattenOutline, insertAfterSection } from "@/server/pdf/supplied-pdfs";
import { packetInput } from "../support/board-packet";
import { checkPdfUa1 } from "../support/verapdf";

/**
 * Ticket 25's smoke test in real Chromium (D-129, D-160): the Board Packet
 * prints to a tagged PDF with a title, a language and bookmarks, portrait and
 * landscape pages, and passes veraPDF's PDF/UA-1 check before any supplied file
 * is put in (D-161). Then the documents for the Board go in after their list,
 * each with a bookmark. Needs Playwright's Chromium and Docker, as CI has.
 */

const OUT = "test-results/pdf";
const packet = boardPacket(packetInput());
const identity = { title: packet.title, language: packet.language, producer: "Mercurius HOA" };
let rendered: Uint8Array;

beforeAll(async () => {
  rendered = await chromiumRenderer().render(await boardPacketHtml(packet), identity);
  await mkdir(OUT, { recursive: true });
  await writeFile(`${OUT}/board-packet.pdf`, rendered);
}, 60_000);

describe("the rendered Board Packet", () => {
  it("is a tagged PDF with the packet's title and language", async () => {
    expect(new TextDecoder().decode(rendered.slice(0, 5))).toBe("%PDF-");
    expect(checkPdfAccessibility(rendered)).toEqual({ hasTextLayer: true, tagged: true });
    const document = await PDFDocument.load(rendered);
    expect(document.getTitle()).toBe(packet.title);
    expect(document.catalog.lookup(PDFName.of("Lang"), PDFString).decodeText()).toBe("en-US");
  });

  it("prints portrait pages and the Bid Comparison's two landscape pages", async () => {
    const document = await PDFDocument.load(rendered);
    const orientations = document.getPages().map((page) => (page.getWidth() > page.getHeight() ? "landscape" : "portrait"));
    expect(orientations.filter((orientation) => orientation === "landscape")).toHaveLength(2);
    expect(orientations[0]).toBe("portrait");
    expect(document.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
  });

  it("has a bookmark for each part", async () => {
    const titles = flattenOutline(await PDFDocument.load(rendered)).map((item) => item.title);
    expect(titles).toEqual(
      expect.arrayContaining([
        "Board Packet",
        "Agenda",
        DOCUMENTS_HEADING,
        "Section 1: Common-area landscape maintenance, 2027",
        "Bid Comparison: Common-area landscape maintenance, 2027, Vendors 5 to 6 of 6",
      ]),
    );
  });

  it("passes veraPDF's PDF/UA-1 check", async () => {
    const result = await checkPdfUa1(`${OUT}/board-packet.pdf`);
    expect(result.failures).toEqual([]);
    expect(result.compliant).toBe(true);
  }, 180_000);
});

describe("the documents for the Board, put in after their list (D-054, D-161)", () => {
  const minutes = writePdf({ title: "Draft minutes", paragraphs: ["Minutes.", "More minutes."], producer: "Test" });
  const memo = writePdf({ title: "Counsel's memo", paragraphs: ["Privileged."], producer: "Test" });

  it("goes straight after the documents list, before the first Bid Request section, each with a bookmark", async () => {
    const before = await PDFDocument.load(rendered);


    const merged = await insertAfterSection(
      rendered,
      DOCUMENTS_HEADING,
      [
        { title: "Document 1: Draft minutes", bytes: minutes },
        { title: "Document 2: Counsel's memo", bytes: memo },
      ],
      { footer: PACKET_FOOTER },
    );
    const after = await PDFDocument.load(merged);
    expect(after.getPageCount()).toBe(before.getPageCount() + 2);

    const outline = flattenOutline(after);
    const titles = outline.map((item) => item.title);
    const documentsAt = titles.indexOf(DOCUMENTS_HEADING);
    expect(titles.slice(documentsAt, documentsAt + 4)).toEqual([
      DOCUMENTS_HEADING,
      "Document 1: Draft minutes",
      "Document 2: Counsel's memo",
      "Section 1: Common-area landscape maintenance, 2027",
    ]);

    // Each bookmark goes to the page it names, in page order.
    const pages = after.getPages().map((page) => page.ref.toString());
    const pageOf = (title: string) => {
      const destination = outline.find((item) => item.title === title)!.dict.toString();
      return pages.findIndex((ref) => destination.includes(`/Dest [ ${ref}`));
    };
    const listPage = pageOf(DOCUMENTS_HEADING);
    expect(pageOf("Document 1: Draft minutes")).toBe(listPage + 1);
    expect(pageOf("Document 2: Counsel's memo")).toBe(listPage + 2);
    expect(pageOf("Section 1: Common-area landscape maintenance, 2027")).toBe(listPage + 3);

    // The copied pages are tied to no structure; the rendered pages keep theirs.
    const inserted = after.getPage(listPage + 1).node;
    expect(inserted.toString()).not.toContain("/StructParents");
    expect(checkPdfAccessibility(merged).tagged).toBe(true);

    // The copied pages carry the footer too, drawn as an artifact (L-21).
    const footer = `<${Buffer.from(PACKET_FOOTER, "latin1").toString("hex").toUpperCase()}>`;
    for (const page of [listPage + 1, listPage + 2]) {
      const content = contentOf(after.getPage(page));
      expect(content).toMatch(/\/Artifact BMC/);
      expect(content).toContain(footer);
    }
    // Every page has its footer: the rendered pages' margin box, portrait and landscape, as an artifact.
    for (const page of after.getPages()) expect(contentOf(page)).toMatch(/\/Artifact BMC/);
    await writeFile(`${OUT}/board-packet-with-documents.pdf`, merged);
  });

  it("can tell a file it can't put in", async () => {
    expect(await canInclude(minutes)).toBe(true);
    expect(await canInclude(new TextEncoder().encode("%PDF-1.4\n% not really\n%%EOF\n"))).toBe(false);
  });
});

/** A page's content streams, decoded and joined. */
function contentOf(page: PDFPage): string {
  const contents = page.node.get(PDFName.of("Contents"));
  const refs = contents instanceof PDFArray ? contents.asArray() : [contents];
  return refs
    .map((ref) => page.doc.context.lookup(ref as PDFRef))
    .map((stream) => Buffer.from(decodePDFRawStream(stream as PDFRawStream).decode()).toString("latin1"))
    .join("\n");
}
