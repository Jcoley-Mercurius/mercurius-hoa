import {
  beginMarkedContent,
  degrees,
  endMarkedContent,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  StandardFonts,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";

/**
 * Files people supplied, such as minutes or a Vendor's Bid, put into a PDF the
 * app rendered (D-129, D-161). pdf-lib copies their pages but not their tags, so
 * each copied page first loses its links into its own file's tag structure: they
 * would otherwise point into the rendered file's structure and mislabel it. The
 * rendered pages keep their tags, and veraPDF checks the rendered file before
 * anything is put in. Each supplied file gets one bookmark, and each of its
 * pages the rendered file's running footer, drawn as an artifact.
 */

export interface SuppliedPdf {
  /** Its bookmark. */
  title: string;
  bytes: Uint8Array;
}

/** Whether pdf-lib can read a supplied file and copy its pages: it has pages and isn't encrypted. */
export async function canInclude(bytes: Uint8Array): Promise<boolean> {
  try {
    const document = await PDFDocument.load(bytes, { updateMetadata: false });
    return !document.isEncrypted && document.getPageCount() > 0;
  } catch {
    return false;
  }
}

/**
 * Puts each supplied file's pages, in order, straight after the section whose
 * bookmark is `section`: before the next bookmarked section's first page, or at
 * the end. Each file is bookmarked under the section, and each of its pages is
 * footed with `footer` as the rendered pages are. The rendered file must have
 * that bookmark; every supplied file must pass `canInclude`.
 */
export async function insertAfterSection(
  rendered: Uint8Array,
  section: string,
  supplied: readonly SuppliedPdf[],
  { footer }: { footer: string },
): Promise<Uint8Array> {
  if (supplied.length === 0) return rendered;
  const document = await PDFDocument.load(rendered, { updateMetadata: false });
  const outline = flattenOutline(document);
  const pageIndex = new Map(document.getPages().map((page, index) => [page.ref.toString(), index]));
  const sectionAt = outline.findIndex((item) => item.title === section);
  if (sectionAt === -1) throw new Error(`The rendered PDF has no "${section}" bookmark.`);
  const sectionPage = pageOf(outline[sectionAt]!.dict, pageIndex);
  const next = outline.slice(sectionAt + 1).find((item) => (pageOf(item.dict, pageIndex) ?? -1) > (sectionPage ?? -1));
  let at = next ? pageOf(next.dict, pageIndex)! : document.getPageCount();

  const font = await document.embedFont(StandardFonts.Helvetica);
  const bookmarks: { title: string; page: PDFRef }[] = [];
  for (const file of supplied) {
    const source = await PDFDocument.load(file.bytes, { updateMetadata: false });
    const pages = await document.copyPages(source, source.getPageIndices());
    pages.forEach((page, index) => {
      unlinkFromTags(document, page.node);
      document.insertPage(at + index, page);
      drawFooter(page, footer, font);
    });
    bookmarks.push({ title: file.title, page: pages[0]!.ref });
    at += pages.length;
  }
  addChildBookmarks(document, outline[sectionAt]!, bookmarks);
  return document.save({ useObjectStreams: false });
}

const FOOTER_SIZE = 8;
const FOOTER_INSET = 14;

/**
 * Draws the footer centred at the foot of a page as the reader sees it, whatever
 * its rotation, marked as an artifact: pagination, not the document's content.
 */
function drawFooter(page: PDFPage, footer: string, font: PDFFont) {
  const box = page.getCropBox();
  const width = font.widthOfTextAtSize(footer, FOOTER_SIZE);
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const angle = (((page.getRotation().angle % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  // The viewer turns the page clockwise by its rotation, so its foot is this edge.
  const at = {
    0: { x: centre.x - width / 2, y: box.y + FOOTER_INSET },
    90: { x: box.x + box.width - FOOTER_INSET, y: centre.y - width / 2 },
    180: { x: centre.x + width / 2, y: box.y + box.height - FOOTER_INSET },
    270: { x: box.x + FOOTER_INSET, y: centre.y + width / 2 },
  }[angle];
  page.pushOperators(beginMarkedContent("Artifact"));
  page.drawText(footer, { ...at, size: FOOTER_SIZE, font, rotate: degrees(angle) });
  page.pushOperators(endMarkedContent());
}

/** Takes a copied page's ties into its own file's structure tree off it and its annotations. */
function unlinkFromTags(document: PDFDocument, page: PDFDict) {
  page.delete(PDFName.of("StructParents"));
  const annotations = page.lookupMaybe(PDFName.of("Annots"), PDFArray);
  for (const ref of annotations?.asArray() ?? []) {
    const annotation = document.context.lookup(ref);
    if (annotation instanceof PDFDict) annotation.delete(PDFName.of("StructParent"));
  }
}

interface OutlineItem {
  ref: PDFRef;
  dict: PDFDict;
  title: string;
}

/** The bookmarks in reading order (depth first). */
export function flattenOutline(document: PDFDocument): OutlineItem[] {
  const root = document.catalog.lookupMaybe(PDFName.of("Outlines"), PDFDict);
  const items: OutlineItem[] = [];
  const walk = (first: unknown) => {
    let ref = first instanceof PDFRef ? first : undefined;
    while (ref) {
      const dict = document.context.lookup(ref, PDFDict);
      const title = dict.lookup(PDFName.of("Title"));
      items.push({
        ref,
        dict,
        title: title instanceof PDFString || title instanceof PDFHexString ? title.decodeText() : "",
      });
      walk(dict.get(PDFName.of("First")));
      const next = dict.get(PDFName.of("Next"));
      ref = next instanceof PDFRef ? next : undefined;
    }
  };
  if (root) walk(root.get(PDFName.of("First")));
  return items;
}

/** The page index a bookmark goes to, when its destination is an explicit page. */
function pageOf(item: PDFDict, pageIndex: Map<string, number>): number | undefined {
  const destination = item.lookupMaybe(PDFName.of("Dest"), PDFArray);
  const page = destination?.get(0);
  return page instanceof PDFRef ? pageIndex.get(page.toString()) : undefined;
}

/** Adds bookmarks as the last children of an item, open, and counts them up the tree. */
function addChildBookmarks(document: PDFDocument, parent: OutlineItem, bookmarks: readonly { title: string; page: PDFRef }[]) {
  const { context } = document;
  const refs = bookmarks.map(() => context.nextRef());
  bookmarks.forEach((bookmark, index) => {
    const item = context.obj({
      Title: PDFHexString.fromText(bookmark.title),
      Parent: parent.ref,
      Dest: [bookmark.page, PDFName.of("Fit")],
    });
    if (index > 0) item.set(PDFName.of("Prev"), refs[index - 1]!);
    if (index < refs.length - 1) item.set(PDFName.of("Next"), refs[index + 1]!);
    context.assign(refs[index]!, item);
  });

  const last = parent.dict.get(PDFName.of("Last"));
  if (last instanceof PDFRef) {
    context.lookup(last, PDFDict).set(PDFName.of("Next"), refs[0]!);
    context.lookup(refs[0]!, PDFDict).set(PDFName.of("Prev"), last);
  } else {
    parent.dict.set(PDFName.of("First"), refs[0]!);
  }
  parent.dict.set(PDFName.of("Last"), refs.at(-1)!);

  // An open item's Count is how many of its descendants show; each open ancestor shows them too.
  let node: PDFDict | undefined = parent.dict;
  const added = bookmarks.length;
  const count = (dict: PDFDict) => dict.lookupMaybe(PDFName.of("Count"), PDFNumber)?.asNumber() ?? 0;
  node.set(PDFName.of("Count"), PDFNumber.of(Math.abs(count(node)) + added));
  for (;;) {
    const up: unknown = node.get(PDFName.of("Parent"));
    if (!(up instanceof PDFRef)) break;
    node = context.lookup(up, PDFDict);
    const current = count(node);
    if (current < 0) break; // closed: its descendants don't show
    node.set(PDFName.of("Count"), PDFNumber.of(current + added));
  }
}
