/**
 * Short, watermarked fictional PDFs for the demo seed (D-154), made in code so
 * their words can be read and reviewed here. Each is one US Letter page: a
 * heading, then paragraphs, under a diagonal "DEMONSTRATION - FICTIONAL" mark.
 *
 * By default each is tagged (a Document of H1 and P elements, the watermark an
 * artifact), with a title and a language, so it passes the upload check (D-159).
 * Tests ask for an untagged one, or a scan-like one with no text at all.
 */

export interface FictionalPdf {
  title: string;
  /** Paragraphs, wrapped to the page. */
  paragraphs: string[];
  /** Tagged, with a structure tree (default), or not. */
  tagged?: boolean;
  /** False for a scan-like page: shapes only, no text layer. */
  text?: boolean;
}

const PAGE = { width: 612, height: 792, margin: 72 } as const;
const BODY_SIZE = 11;
const LEADING = 15;
/** Helvetica at 11 points fits about this many characters across the text block. */
const CHARACTERS_PER_LINE = 88;

export function fictionalPdf({ title, paragraphs, tagged = true, text = true }: FictionalPdf): Uint8Array {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body) as number; // its object number

  const catalog = add("");
  const pages = add("");
  const page = add("");
  const regular = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const bold = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const info = add(`<< /Title ${pdfString(title)} /Producer (Mercurius HOA demonstration seed) >>`);

  // The page's content: the watermark, the heading, then each paragraph's lines.
  const blocks: { tag: "H1" | "P"; lines: string[]; font: string; size: number }[] = [
    { tag: "H1", lines: wrap(title, 60), font: "/F2", size: 16 },
    ...paragraphs.map((paragraph) => ({ tag: "P" as const, lines: wrap(paragraph, CHARACTERS_PER_LINE), font: "/F1", size: BODY_SIZE })),
  ];
  const content: string[] = [];
  const mark = (open: string, body: string) => (tagged ? `${open}\n${body}\nEMC` : body);
  if (text) {
    content.push(
      mark(
        "/Artifact BMC",
        "q 0.85 0.85 0.85 rg BT /F2 46 Tf 0.7071 0.7071 -0.7071 0.7071 120 230 Tm (DEMONSTRATION - FICTIONAL) Tj ET Q",
      ),
    );
  }
  let y = PAGE.height - PAGE.margin;
  blocks.forEach((block, mcid) => {
    const lines = block.lines.map((line) => {
      const shown = text
        ? `BT ${block.font} ${block.size} Tf ${PAGE.margin} ${y} Td ${pdfString(line)} Tj ET`
        : // A scan: each line is a grey bar where the words would be.
          `0.3 0.3 0.3 rg ${PAGE.margin} ${y} ${Math.round(line.length * block.size * 0.5)} ${block.size - 3} re f`;
      y -= block.tag === "H1" ? 22 : LEADING;
      return shown;
    });
    y -= 8;
    content.push(mark(`/${block.tag} <</MCID ${mcid}>> BDC`, `0 0 0 rg\n${lines.join("\n")}`));
  });
  const stream = content.join("\n");
  const contents = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);

  let structure = "";
  if (tagged) {
    const root = add("");
    const document = add("");
    const elements = blocks.map((block, mcid) => add(`<< /Type /StructElem /S /${block.tag} /P ${ref(document)} /Pg ${ref(page)} /K ${mcid} >>`));
    const parentTree = add(`<< /Nums [0 [${elements.map(ref).join(" ")}]] >>`);
    objects[root - 1] = `<< /Type /StructTreeRoot /K ${ref(document)} /ParentTree ${ref(parentTree)} /ParentTreeNextKey 1 >>`;
    objects[document - 1] = `<< /Type /StructElem /S /Document /P ${ref(root)} /K [${elements.map(ref).join(" ")}] >>`;
    structure = ` /MarkInfo << /Marked true >> /StructTreeRoot ${ref(root)}`;
  }

  objects[catalog - 1] =
    `<< /Type /Catalog /Pages ${ref(pages)} /Lang (en-US) /ViewerPreferences << /DisplayDocTitle true >>${structure} >>`;
  objects[pages - 1] = `<< /Type /Pages /Kids [${ref(page)}] /Count 1 >>`;
  const fonts = text ? ` /Resources << /Font << /F1 ${ref(regular)} /F2 ${ref(bold)} >> >>` : " /Resources << >>";
  objects[page - 1] =
    `<< /Type /Page /Parent ${ref(pages)} /MediaBox [0 0 ${PAGE.width} ${PAGE.height}]${fonts} /Contents ${ref(contents)}` +
    `${tagged ? " /StructParents 0 /Tabs /S" : ""} >>`;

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
  for (const word of text.split(/\s+/)) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}
