import { describe, expect, it } from "vitest";

import { wordsFor } from "@/lib/words";
import { boardPacketHtml } from "@/server/board-packets/document";
import { boardPacket, referralDisclosure } from "@/server/board-packets/packet";
import { chromiumRenderer } from "@/server/pdf/renderer";
import { packetInput } from "../support/board-packet";
import { printedLines } from "../support/pdf-lines";

/**
 * Where a Bid Request's section breaks across pages (#221). The Bid Comparison
 * starts on a landscape page of its own, so whatever of the neutrality statement
 * runs past the end of a page is alone on the next one. Each packet here holds
 * the same section once for every line of a page, each copy one line further
 * down, so the statement meets the end of a page at every point it can. The
 * font decides how many lines it takes: two in Liberation Sans, as here and in
 * CI, and three in the wider Open Sans that Chromium has on Vercel, where one
 * line was left behind. A narrower measure stands in for the wider font.
 * Needs Playwright's Chromium, as CI has.
 */

/** A portrait page takes 46 lines of body text: 9.35 in at 14.7 pt a line. */
const LINES_ON_A_PAGE = 46;
const STATEMENT_START = "This comparison does not rank";

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

describe.each(
  (["720", "718"] as const).flatMap((chapter) =>
    [true, false].flatMap((referred) => [2, 3].map((lines) => ({ chapter, referred, lines }))),
  ),
)("a Chapter $chapter section, referral disclosure: $referred, statement on $lines lines", ({ chapter, referred, lines: wrapsTo }) => {
  it("keeps the statement whole, with the text before it, and each § with its number", { timeout: 120_000 }, async () => {
    const packet = boardPacket(packetInput({ words: wordsFor(chapter) }));
    const [section] = packet.bidRequests;
    const { statement } = section!;
    const copies = Array.from({ length: LINES_ON_A_PAGE + 2 }, (_, extra) => ({
      ...section!,
      number: extra + 1,
      heading: `Copy ${extra + 1}`,
      summary: [{ label: "Scope", value: Array.from({ length: extra + 1 }, (_, n) => `Scope text ${n + 1}`).join("\n") }],
      referralDisclosure: referred ? referralDisclosure(1) : null,
      comparisonPages: section!.comparisonPages.slice(0, 1),
    }));
    const html = await boardPacketHtml({ ...packet, documents: [], appendix: [], bidRequests: copies });
    const wider = wrapsTo === 3 ? "<style>.statement { padding-right: 0.8in; }</style></head>" : "</head>";
    const pages = await printedLines(
      await chromiumRenderer().render(html.replace("</head>", wider), { title: packet.title, language: packet.language, producer: "Mercurius HOA" }),
    );

    const starts = pages.flatMap((lines, page) =>
      lines.flatMap((line, index) => (line.startsWith(STATEMENT_START) ? [{ page, index }] : [])),
    );
    expect(starts).toHaveLength(copies.length);
    expect(pages[starts[0]!.page]!.length - starts[0]!.index).toBe(wrapsTo);
    // The sweep did reach the end of a page: some copies take one page before the comparison, some two.
    const pageBefore = (page: number) => pages[page - 1]!.some((line) => line.startsWith("Scope text"));
    expect(new Set(starts.map(({ page }) => pageBefore(page))).size).toBe(2);

    const problems = starts.flatMap(({ page, index }, copy) => {
      const lines = pages[page]!;
      const found: string[] = [];
      if (squash(lines.slice(index).join(" ")) !== squash(statement)) found.push(`split: "${lines.slice(index).join(" / ")}"`);
      if (index === 0) found.push("alone at the top of a page");
      if (pages[page - 1]!.at(-1) === "Referral disclosure") found.push("left its heading behind");
      return found.map((problem) => `copy ${copy + 1}: ${problem}`);
    });
    expect(problems).toEqual([]);
    expect(pages.flat().filter((line) => /§\s*$/.test(line))).toEqual([]);
  });
});
