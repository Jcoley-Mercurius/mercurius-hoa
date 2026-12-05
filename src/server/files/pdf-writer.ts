/**
 * A small PDF writer for documents the app makes itself (pure): US Letter
 * pages of a heading and paragraphs in Helvetica, flowing onto as many pages as
 * they need. Used for the records retention rules made from the app's draft
 * (D-090) and for the demo seed's fictional files (D-154).
 *
 * By default each file is tagged (a Document of one H1 and P elements, any
 * watermark an artifact), with a title and a language, so it passes the upload
 * check (D-159). Tests ask for an untagged one, or a scan-like one with no text.
 */

export interface PdfText {
  title: string;
  /** Paragraphs, wrapped to the page. */
  paragraphs: readonly string[];
  /** Recorded as the file's producer. */
  producer: string;
  /** Large grey words across each page, such as "DEMONSTRATION - FICTIONAL". */
  watermark?: string;
  /** Tagged, with a structure tree (default), or not. */
  tagged?: boolean;
  /** False for a scan-like file: shapes only, no text layer. */
  text?: boolean;
}

const PAGE = { width: 612, height: 792, margin: 72 } as const;
const BODY_SIZE = 11;
const LEADING = 15;
const HEADING_SIZE = 16;
const HEADING_LEADING = 22;
const PARAGRAPH_GAP = 8;
/** Helvetica at 11 points fits about this many characters across the text block. */
const CHARACTERS_PER_LINE = 88;

interface Block {
  tag: "H1" | "P";
  lines: string[];
  font: string;
  size: number;
  leading: number;
}

/** One block's lines on one page: a marked-content sequence there. */
interface Chunk {
  block: number;
  page: number;
  mcid: number;
  lines: { text: string; y: number }[];
}

export function writePdf({ title, paragraphs, producer, watermark, tagged = true, text = true }: PdfText): Uint8Array {
  const blocks: Block[] = [
    { tag: "H1", lines: wrap(title, 60), font: "/F2", size: HEADING_SIZE, leading: HEADING_LEADING },
    ...paragraphs.map(
      (paragraph): Block => ({ tag: "P", lines: wrap(paragraph, CHARACTERS_PER_LINE), font: "/F1", size: BODY_SIZE, leading: LEADING }),
    ),
  ];
  const chunks = layOut(blocks);
  const pageCount = Math.max(1, ...chunks.map((chunk) => chunk.page + 1));

  const objects: string[] = [];
  const add = (body: string) => objects.push(body) as number; // its object number
  const catalog = add("");
  const pages = add("");
  const pageObjects = Array.from({ length: pageCount }, () => add(""));
  const regular = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const bold = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const info = add(`<< /Title ${pdfString(title)} /Producer ${pdfString(producer)} >>`);

  const mark = (open: string, body: string) => (tagged ? `${open}\n${body}\nEMC` : body);
  const contents = pageObjects.map((_, page) => {
    const content: string[] = [];
    if (text && watermark) {
      content.push(
        mark(
          "/Artifact BMC",
          `q 0.85 0.85 0.85 rg BT /F2 46 Tf 0.7071 0.7071 -0.7071 0.7071 120 230 Tm ${pdfString(watermark)} Tj ET Q`,
        ),
      );
    }
    for (const chunk of chunks.filter((candidate) => candidate.page === page)) {
      const block = blocks[chunk.block]!;
      const shown = chunk.lines.map(({ text: line, y }) =>
        text
          ? `BT ${block.font} ${block.size} Tf ${PAGE.margin} ${y} Td ${pdfString(line)} Tj ET`
          : // A scan: each line is a grey bar where the words would be.
            `0.3 0.3 0.3 rg ${PAGE.margin} ${y} ${Math.round(line.length * block.size * 0.5)} ${block.size - 3} re f`,
      );
      content.push(mark(`/${block.tag} <</MCID ${chunk.mcid}>> BDC`, `0 0 0 rg\n${shown.join("\n")}`));
    }
    const stream = content.join("\n");
    return add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });

  let structure = "";
  if (tagged) {
    const root = add("");
    const document = add("");
    const elements = blocks.map((block, index) => {
      const own = chunks.filter((chunk) => chunk.block === index);
      const kids =
        own.length === 1
          ? `/Pg ${ref(pageObjects[own[0]!.page]!)} /K ${own[0]!.mcid}`
          : `/K [${own.map((chunk) => `<< /Type /MCR /Pg ${ref(pageObjects[chunk.page]!)} /MCID ${chunk.mcid} >>`).join(" ")}]`;
      return add(`<< /Type /StructElem /S /${block.tag} /P ${ref(document)} ${kids} >>`);
    });
    const parents = pageObjects.map((_, page) => {
      const onPage = chunks.filter((chunk) => chunk.page === page).toSorted((a, b) => a.mcid - b.mcid);
      return `${page} [${onPage.map((chunk) => ref(elements[chunk.block]!)).join(" ")}]`;
    });
    const parentTree = add(`<< /Nums [${parents.join(" ")}] >>`);
    objects[root - 1] =
      `<< /Type /StructTreeRoot /K ${ref(document)} /ParentTree ${ref(parentTree)} /ParentTreeNextKey ${pageCount} >>`;
    objects[document - 1] = `<< /Type /StructElem /S /Document /P ${ref(root)} /K [${elements.map(ref).join(" ")}] >>`;
    structure = ` /MarkInfo << /Marked true >> /StructTreeRoot ${ref(root)}`;
  }

  objects[catalog - 1] =
    `<< /Type /Catalog /Pages ${ref(pages)} /Lang (en-US) /ViewerPreferences << /DisplayDocTitle true >>${structure} >>`;
  objects[pages - 1] = `<< /Type /Pages /Kids [${pageObjects.map(ref).join(" ")}] /Count ${pageCount} >>`;
  const fonts = text ? ` /Resources << /Font << /F1 ${ref(regular)} /F2 ${ref(bold)} >> >>` : " /Resources << >>";
  pageObjects.forEach((page, index) => {
    objects[page - 1] =
      `<< /Type /Page /Parent ${ref(pages)} /MediaBox [0 0 ${PAGE.width} ${PAGE.height}]${fonts} /Contents ${ref(contents[index]!)}` +
      `${tagged ? ` /StructParents ${index} /Tabs /S` : ""} >>`;
  });

  // The file, with each object's byte offset in the cross-reference table.
  let file = "%PDF-1.7\n%\xe2\xe3\xcf\xd3\n";
  const offsets = objects.map((body, index) => {
    const offset = file.length;
    file += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  file += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  file += `trailer\n<< /Size ${objects.length + 1} /Root ${ref(catalog)} /Info ${ref(info)} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(file, (character) => character.charCodeAt(0));
}

/** Places each block's lines down the pages, starting a new page when the next line won't fit. */
function layOut(blocks: readonly Block[]): Chunk[] {
  const chunks: Chunk[] = [];
  const top = PAGE.height - PAGE.margin;
  let page = 0;
  let y = top;
  let mcid = 0;
  blocks.forEach((block, index) => {
    let chunk: Chunk | null = null;
    for (const line of block.lines) {
      if (y < PAGE.margin) {
        page += 1;
        y = top;
        mcid = 0;
        chunk = null;
      }
      if (!chunk) {
        chunk = { block: index, page, mcid: mcid++, lines: [] };
        chunks.push(chunk);
      }
      chunk.lines.push({ text: line, y });
      y -= block.leading;
    }
    y -= PARAGRAPH_GAP;
  });
  return chunks;
}

const ref = (object: number) => `${object} 0 R`;

/** A PDF literal string in WinAnsi: brackets and backslashes escaped, anything past ASCII as an octal byte. */
function pdfString(text: string): string {
  const winAnsi: Record<string, number> = { "’": 0x92, "‘": 0x91, "“": 0x93, "”": 0x94, "–": 0x96, "—": 0x97 };
  let out = "";
  for (const character of text) {
    const code = winAnsi[character] ?? character.charCodeAt(0);
    if (character === "(" || character === ")" || character === "\\") out += `\\${character}`;
    else if (code < 0x20 || code > 0x7e) out += `\\${(code > 0xff ? 0x3f : code).toString(8).padStart(3, "0")}`;
    else out += character;
  }
  return `(${out})`;
}

function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}
