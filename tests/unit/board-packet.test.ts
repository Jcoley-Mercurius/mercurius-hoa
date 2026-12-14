import { describe, expect, it } from "vitest";

import { wordsFor } from "@/lib/words";
import { comparisonPages, bidComparison } from "@/server/bid-requests/bid-comparison";
import { boardPacketHtml, printStylesheet } from "@/server/board-packets/document";
import {
  APPENDIX_HEADING,
  boardPacket,
  competitiveBidsFigureForBoard,
  currentContractLine,
  DOCUMENTS_HEADING,
  PACKET_FOOTER,
  packetStamp,
  referralDisclosure,
} from "@/server/board-packets/packet";
import { CANDIDATES, LANDSCAPE, NOTICE, packetInput, SCOPE_LINES } from "../support/board-packet";

/**
 * Ticket 25: the Board Packet's structure, the comparison's pagination and the
 * footer, at the HTML the renderer prints (D-054, D-160, L-21). The real-Chromium
 * smoke test is tests/integration/board-packet-pdf.test.ts.
 */

/** The text of an HTML fragment: tags out, entities read, spaces run together. */
function text(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** The headings in order, with their level. */
function headings(html: string): string[] {
  return [...html.matchAll(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/g)].map(([, level, inner]) => `h${level} ${text(inner!)}`);
}

const comparisonTables = (html: string) => [...html.matchAll(/<table class="comparison-table[\s\S]*?<\/table>/g)].map(([table]) => table);

describe("the packet's structure (D-054)", () => {
  it("holds the cover, the agenda, the documents, a section per Bid Request and the appendix, in that order, each a bookmark", async () => {
    const html = await boardPacketHtml(boardPacket(packetInput()));
    expect(headings(html)).toEqual([
      "h1 Board Packet",
      "h2 Bid Requests on the agenda",
      "h2 Agenda",
      `h2 ${DOCUMENTS_HEADING}`,
      "h2 Section 1: Common-area landscape maintenance, 2027",
      "h3 How each Candidate responded",
      "h3 Bid Comparison: Common-area landscape maintenance, 2027, Vendors 1 to 4 of 6",
      "h3 Bid Comparison: Common-area landscape maintenance, 2027, Vendors 5 to 6 of 6",
      "h3 Manager's overall note",
      `h2 ${APPENDIX_HEADING}`,
    ]);
  });

  it("is one English page whose title names the Association and the meeting", async () => {
    const packet = boardPacket(packetInput());
    const html = await boardPacketHtml(packet);
    expect(html.startsWith("<!DOCTYPE html><html lang=\"en-US\">")).toBe(true);
    expect(packet.title).toBe(
      "Board Packet: Heron Reach Homeowners' Association, Inc., Board Meeting, Monday, December 14, 2026, 6:30 PM",
    );
    expect(html).toContain(`<title>${packet.title.replace("'", "&#x27;")}</title>`);
    // Self-contained: nothing to fetch, no script.
    expect(html).not.toMatch(/<script|<link|<img|src=|href=/);
  });

  it("puts on the cover who produced it and when, its version, the stamps and when the Notice was published", async () => {
    const packet = boardPacket(packetInput({ version: 3 }));
    expect(packet.cover.facts.slice(0, 4)).toEqual([
      { label: "Produced by", value: "Sam Egret" },
      { label: "Produced", value: "December 1, 2026 at 12:00 PM EST" },
      { label: "Packet version", value: "3" },
      { label: "Notice published", value: "November 28, 2026 at 10:00 AM EST" },
    ]);
    expect(packet.cover.stamps).toEqual([
      {
        bidRequest: "Common-area landscape maintenance, 2027",
        stamp: "Bidding closed November 16, 2026 · authorised by Avery Director",
      },
    ]);
    const corrected = boardPacket(
      packetInput({
        notice: { ...packetInput().notice, version: 2, publishedAt: new Date("2026-11-30T15:00:00Z") },
      }),
    );
    expect(corrected.cover.facts).toContainEqual({
      label: "Notice corrected",
      value: "November 30, 2026 at 10:00 AM EST (version 2, the agenda below)",
    });
  });

  it("prints the agenda as published, saying where each item's documents and section are", async () => {
    const packet = boardPacket(packetInput());
    expect(packet.agenda.map((item) => [item.title, item.inPacket])).toEqual([
      ["Call to order", []],
      ["Approve the minutes of November 9, 2026", ["Document 1: Draft minutes, November 9, 2026"]],
      ["Pending litigation", ["Document 2: Counsel's memo"]],
      [
        "Consider Bids for Common-area landscape maintenance and make a Selection",
        ["Section 1: Common-area landscape maintenance, 2027"],
      ],
      ["Adjourn", []],
    ]);
    const html = text(await boardPacketHtml(packet));
    expect(html).toContain("Closed session: A meeting with the Association's attorney about proposed or pending litigation.");
  });

  it("gives a Bid Request listed twice one section, at its first Agenda Item", () => {
    const input = packetInput();
    const [first] = input.notice.content.agenda.filter((item) => item.bidRequestId === "landscape");
    const again = { ...first!, id: "item-6", position: 6, title: "Landscape maintenance: the Board's Selection" };
    const packet = boardPacket({
      ...input,
      notice: { ...input.notice, content: { ...input.notice.content, agenda: [...input.notice.content.agenda, again] } },
    });
    expect(packet.bidRequests).toHaveLength(1);
    expect(packet.bidRequests[0]!.agendaItemId).toBe(first!.id);
    expect(packet.agenda.at(-1)!.inPacket).toEqual(["Section 1: Common-area landscape maintenance, 2027"]);
  });

  it("lists the documents in agenda order, and says when one couldn't be put in the file", () => {
    const input = packetInput();
    const packet = boardPacket({
      ...input,
      documents: [input.documents[0]!, { ...input.documents[1]!, includable: false }],
    });
    expect(packet.documents.map(({ number, title, agendaItem, where }) => ({ number, title, agendaItem, where }))).toEqual([
      { number: 1, title: "Draft minutes, November 9, 2026", agendaItem: "Approve the minutes of November 9, 2026", where: "Follows this list" },
      {
        number: 2,
        title: "Counsel's memo",
        agendaItem: "Pending litigation",
        where: "Not in this file: it couldn't be read as a PDF. It is in the Workspace.",
      },
    ]);
  });

  it("leaves out the documents part when no document goes in the packet", async () => {
    const html = await boardPacketHtml(boardPacket(packetInput({ documents: [] })));
    expect(headings(html)).not.toContain(`h2 ${DOCUMENTS_HEADING}`);
  });

  it("cites the chapter's own bid law in each section's neutrality statement", () => {
    expect(boardPacket(packetInput()).bidRequests[0]!.statement).toContain("need not select the lowest Bid (§ 720.3055(1)).");
    const condominium = boardPacket(packetInput({ words: wordsFor("718") }));
    expect(condominium.bidRequests[0]!.statement).toContain("need not select the lowest Bid (§ 718.3026(1)).");
  });

  it("gives each Bid Request its summary, the competitive-Bids answer, the current Contract and every response", async () => {
    const [section] = boardPacket(packetInput()).bidRequests;
    expect(section!.summary).toEqual([
      { label: "Scope", value: LANDSCAPE.scope },
      { label: "Scope documents", value: "Landscape scope of work" },
      { label: "Bids due", value: "November 13, 2026" },
      { label: "Bidding status", value: "Bidding closed" },
      { label: "Desired start", value: "January 1, 2027" },
    ]);
    expect(section!.competitiveBids.answer).toBe("Yes");
    expect(section!.currentContract).toBe(
      "Gulfline Grounds LLC · $56,400 first-year value · ends January 15, 2027 · the Board may cancel on 30 days' notice",
    );
    // Alphabetical; the Not considered Candidate is left out (D-110).
    expect(section!.inComparison).toBe("7 Candidates are in the Bid Comparison.");
    expect(section!.responses.map((response) => `${response.candidate}: ${response.response}`)).toEqual([
      "Banyan Landscape Group: Bid received",
      "Caloosa Turf & Tree Co.: Bid received",
      "Diamond Palm Services: Bid received",
      "Estero Lawn Works: Bid received",
      "Gulfline Grounds LLC: Bid received",
      "Mangrove Maintenance: Bid received",
      "Sunrise Lawn Care: Declined: Fully booked for next year",
    ]);
    const html = text(await boardPacketHtml(boardPacket(packetInput())));
    expect(html).toContain("Sunrise Lawn Care (Added by the Manager): Declined: Fully booked for next year");
    expect(html).not.toContain("Overlooked Mowing");
    expect(html).toContain("The Board need not select the lowest Bid (§ 720.3055(1)).");
  });

  it("carries every Manager note, each with the Manager's name (D-053)", async () => {
    const html = text(await boardPacketHtml(boardPacket(packetInput())));
    expect(html).toContain("Incumbent since 2023. Note by Sam Egret");
    expect(html).toContain("Every bidder met the insurance minimums. Note by Sam Egret");
  });

  it("carries the referral disclosure only when a referred Candidate is in the comparison", async () => {
    expect(boardPacket(packetInput()).bidRequests[0]!.referralDisclosure).toBeNull();
    const referred = boardPacket(
      packetInput({ bidRequests: new Map([["landscape", { ...LANDSCAPE, referredCandidates: 2 }]]) }),
    );
    expect(referred.bidRequests[0]!.referralDisclosure).toBe(referralDisclosure(2));
    expect(text(await boardPacketHtml(referred))).toContain(
      "Mercurius Staff referred 2 Candidates from Mercurius Marketplace.",
    );
  });

  it("says so when no Bid is recorded yet, with no comparison page", () => {
    const [section] = boardPacket(
      packetInput({
        bidRequests: new Map([["landscape", { ...LANDSCAPE, state: "open", closed: null, candidates: [CANDIDATES[6]!] }]]),
      }),
    ).bidRequests;
    expect(section!.comparisonPages).toEqual([]);
    expect(section!.noBidsYet).toBe("No Bids have been recorded yet.");
    expect(section!.stamp).toBe("Bidding open as of December 1, 2026");
  });
});

/**
 * A packet with a second Bid Request, fence repair, after the landscape one: its
 * two Bids, from the same Candidates as two of the landscape Bids, are Bids 7
 * and 8, and Estero Lawn Works' file couldn't be put in the PDF.
 */
function twoSectionPacket() {
  const fencing = {
    ...LANDSCAPE,
    id: "fencing",
    title: "Perimeter fence repair",
    candidates: [CANDIDATES[2]!, CANDIDATES[0]!],
  };
  const agenda = [
    ...NOTICE.agenda,
    { ...NOTICE.agenda[3]!, id: "item-6", position: 6, title: "Consider Bids for fence repair", bidRequestId: "fencing" },
  ];
  return boardPacket(
    packetInput({
      notice: { ...packetInput().notice, content: { ...NOTICE, agenda } },
      bidRequests: new Map([
        ["landscape", LANDSCAPE],
        ["fencing", fencing],
      ]),
      bidFilesLeftOut: new Set(["Estero Lawn Works-file"]),
    }),
  );
}

describe("the appendix of Bids (D-054, D-161)", () => {
  it("lists the latest version of each Bid in the comparison, alphabetical by Vendor, each with its bookmark", () => {
    const packet = boardPacket(packetInput());
    expect(packet.appendix.map(({ number, bookmark, section, where }) => ({ number, bookmark, section, where }))).toEqual(
      [
        "Banyan Landscape Group",
        "Caloosa Turf & Tree Co.",
        "Diamond Palm Services",
        "Estero Lawn Works",
        "Gulfline Grounds LLC",
        "Mangrove Maintenance",
      ].map((vendor, index) => ({
        number: index + 1,
        bookmark: `Bid ${index + 1}: ${vendor} (Section 1)`,
        section: "Section 1: Common-area landscape maintenance, 2027",
        where: "Follows this page",
      })),
    );
    // No Bid from the declined Candidate; the Not considered one is out of the comparison, so out of the appendix.
    expect(packet.appendix.map((bid) => bid.vendor)).not.toContain("Sunrise Lawn Care");
    expect(packet.appendix.map((bid) => bid.vendor)).not.toContain("Overlooked Mowing");
  });

  it("takes only a Bid's latest version, and says which of how many it is", () => {
    const [gulfline, ...others] = CANDIDATES;
    const corrected = {
      ...gulfline!,
      bid: {
        latest: { ...gulfline!.bid!.latest, id: "gulfline-bid-2", version: 2, fileId: "gulfline-file-2", receivedOn: "2026-11-12" },
        versionCount: 2,
      },
    };
    const packet = boardPacket(
      packetInput({ bidRequests: new Map([["landscape", { ...LANDSCAPE, candidates: [corrected, ...others] }]]) }),
    );
    const bid = packet.appendix.find((entry) => entry.vendor === "Gulfline Grounds LLC")!;
    expect(bid).toMatchObject({ fileId: "gulfline-file-2", version: "2 of 2", received: "November 12, 2026" });
    expect(packet.appendix.map((entry) => entry.fileId)).not.toContain(gulfline!.bid!.latest.fileId);
    expect(packet.appendix).toHaveLength(6);
  });

  it("numbers the Bids across sections, in section order, and says when one couldn't be put in the file", () => {
    const packet = twoSectionPacket();
    expect(packet.appendix.slice(5).map(({ number, bookmark, where }) => ({ number, bookmark, where }))).toEqual([
      { number: 6, bookmark: "Bid 6: Mangrove Maintenance (Section 1)", where: "Follows this page" },
      {
        number: 7,
        bookmark: "Bid 7: Estero Lawn Works (Section 2)",
        where: "Not in this file: it couldn't be read as a PDF. It is in the Workspace.",
      },
      { number: 8, bookmark: "Bid 8: Gulfline Grounds LLC (Section 2)", where: "Follows this page" },
    ]);
    expect(packet.appendix[6]!.included).toBe(false);
  });

  it("names each original-Bid cell's appendix entry by the divider's number, section by section (D-245)", async () => {
    const packet = twoSectionPacket();
    const originals = packet.bidRequests.map((section) =>
      section.comparisonPages.flatMap((page) => page.summaryRows.find((row) => row.key === "original")!.cells.map((cell) => cell.lines)),
    );
    expect(originals[1]).toEqual([
      [
        "Version 1 as received: Bid 7 in the appendix list. Not in this file: it couldn't be read as a PDF. It is in the Workspace.",
      ],
      ["Version 1 as received (PDF): Bid 8 in the appendix"],
    ]);
    // Every cell, in both sections, names the entry the divider lists for that Vendor.
    const vendors = packet.bidRequests.flatMap((section) => section.comparisonPages.flatMap((page) => page.vendors));
    expect(vendors.map((vendor, index) => `${vendor.businessName}: ${originals.flat()[index]![0]!.match(/Bid (\d+)/)![1]}`)).toEqual(
      packet.appendix.map((bid) => `${bid.vendor}: ${bid.number}`),
    );

    const [, , second] = comparisonTables(await boardPacketHtml(packet));
    expect(text(second!)).toContain("Version 1 as received (PDF): Bid 8 in the appendix");
    expect(second).not.toContain("href");
  });

  it("says in a left-out Bid's cell that it isn't in this file, in the divider's words (D-245)", () => {
    const packet = boardPacket(packetInput({ bidFilesLeftOut: new Set(["Banyan Landscape Group-file"]) }));
    const [banyan] = packet.bidRequests[0]!.comparisonPages[0]!.summaryRows.find((row) => row.key === "original")!.cells;
    expect(banyan!.lines).toEqual([`Version 1 as received: Bid 1 in the appendix list. ${packet.appendix[0]!.where}`]);
    expect(packet.appendix[0]!.included).toBe(false);
  });

  it("prints a divider page that lists the Bids as supplied by the Vendors, who may not have made them accessible", async () => {
    const html = await boardPacketHtml(boardPacket(packetInput()));
    const divider = html.slice(html.indexOf('<section class="part" aria-labelledby="appendix-heading">'));
    expect(text(divider)).toContain("as supplied by the Vendors; they may not be accessible");
    expect(divider).toMatch(/<caption>Bids in the appendix, by section then Vendor<\/caption>/);
    expect(text(divider)).toContain("1. Banyan Landscape Group Section 1: Common-area landscape maintenance, 2027 1 November 10, 2026 Follows this page");
    // It is the packet's last page: the Bids' files follow it.
    expect(divider).toMatch(/<\/table><\/section><\/main>/);
  });

  it("leaves out the appendix when no Bid is recorded", async () => {
    const packet = boardPacket(
      packetInput({ bidRequests: new Map([["landscape", { ...LANDSCAPE, candidates: [CANDIDATES[6]!] }]]) }),
    );
    expect(packet.appendix).toEqual([]);
    expect(headings(await boardPacketHtml(packet))).not.toContain(`h2 ${APPENDIX_HEADING}`);
  });
});

describe("the Bid Comparison's printed pages (D-054)", () => {
  const comparison = bidComparison({
    governingChapter: "720",
    state: "bidding_closed",
    today: "2026-12-01",
    closedOn: "2026-11-16",
    scopeLines: SCOPE_LINES,
    candidates: CANDIDATES,
    bidNotes: new Map(),
    overallNote: null,
  });

  it("puts four Vendors to a page, alphabetical across the pages, every row on each", () => {
    const pages = comparisonPages(comparison);
    expect(pages.map((page) => page.vendors.map((vendor) => vendor.businessName))).toEqual([
      ["Banyan Landscape Group", "Caloosa Turf & Tree Co.", "Diamond Palm Services", "Estero Lawn Works"],
      ["Gulfline Grounds LLC", "Mangrove Maintenance"],
    ]);
    for (const page of pages) {
      expect(page.scopeRows.map((row) => row.label)).toEqual(["1. Mowing, edging, blowing", "2. Palm trimming (2×/yr)"]);
      expect(page.summaryRows).toHaveLength(comparison.summaryRows.length);
      for (const row of [...page.scopeRows, ...page.summaryRows]) expect(row.cells).toHaveLength(page.vendors.length);
    }
    expect(pages[1]!.summaryRows.find((row) => row.key === "amount")!.cells.map((cell) => cell.lines[0])).toEqual([
      "$58,800 per year",
      "$62,500 per year",
    ]);
    expect(pages.map(({ page, pageCount, firstVendor, lastVendor }) => [page, pageCount, firstVendor, lastVendor])).toEqual([
      [1, 2, 1, 4],
      [2, 2, 5, 6],
    ]);
  });

  it("takes exactly four on one page, and none with no Bids", () => {
    expect(comparisonPages({ ...comparison, vendors: comparison.vendors.slice(0, 4) })).toHaveLength(1);
    expect(comparisonPages({ ...comparison, vendors: [] })).toEqual([]);
    expect(() => comparisonPages(comparison, 0)).toThrow();
  });

  it("prints each page landscape, repeating the Scope Line column and the column headers", async () => {
    const html = await boardPacketHtml(boardPacket(packetInput()));
    expect(html.match(/<section class="landscape"/g)).toHaveLength(2);
    const tables = comparisonTables(html);
    expect(tables).toHaveLength(2);
    for (const table of tables) {
      expect(table).toContain(">1. Mowing, edging, blowing</th>");
      expect(table).toContain(">2. Palm trimming (2×/yr)</th>");
      expect(table.match(/<th scope="col"/g)!.length).toBeLessThanOrEqual(4);
      expect(table).toMatch(/<thead>/);
    }
    expect(text(tables[1]!)).toContain("Bids for Common-area landscape maintenance, 2027, Vendors 5 to 6 of 6 in alphabetical order");
    expect(printStylesheet(PACKET_FOOTER)).toMatch(/@page landscape \{ size: letter landscape;/);
    expect(printStylesheet(PACKET_FOOTER)).toMatch(/\.landscape \{ page: landscape; \}/);
  });

  it("names the original Bid in words, with no link a director couldn't follow", async () => {
    const [first] = comparisonTables(await boardPacketHtml(boardPacket(packetInput())));
    expect(text(first!)).toContain("Version 1 as received (PDF): Bid 1 in the appendix");
    expect(first).not.toContain("<a ");
    expect(first).not.toContain("href");
  });
});

describe("the footer (L-21)", () => {
  it("foots every page, portrait and landscape, from the page's bottom margin box", async () => {
    const html = await boardPacketHtml(boardPacket(packetInput()));
    const css = html.match(/<style>([\s\S]*?)<\/style>/)![1]!;
    expect(css).toContain(`@bottom-center {\n    content: "Contains Official Records: for directors, not for posting";`);
    // The landscape page rule names only its size and margins, so it keeps the footer.
    expect(css).not.toMatch(/@page landscape \{[^}]*@bottom/);
  });

  it("is said on the cover too, as text a screen reader reads", () => {
    expect(boardPacket(packetInput()).cover.facts.at(-1)).toEqual({
      label: "Who it is for",
      value: "The directors only. Contains Official Records: for directors, not for posting.",
    });
  });

  it("escapes quotes in the footer's CSS string", () => {
    expect(printStylesheet('Say "hi"')).toContain('content: "Say \\"hi\\"";');
  });
});

describe("the lines beside the comparison", () => {
  it("stamps a cancelled Bid Request, and one closed without a recorded director", () => {
    expect(packetStamp({ state: "cancelled", closed: { on: "2026-11-16", authorisingDirector: null } }, "2026-12-01")).toBe(
      "Cancelled. Bidding closed November 16, 2026",
    );
  });

  it("gives the 10% figure, or says there is no budget on file", () => {
    expect(competitiveBidsFigureForBoard({ fiscalYear: 2026, governingChapter: "720", percent: 10, budgetCents: null, thresholdCents: null })).toBe(
      "No budget is recorded for fiscal year 2026, so the 10% figure isn't shown.",
    );
    expect(competitiveBidsFigureForBoard(LANDSCAPE.competitiveBids)).toContain("($420,000), is $42,000.");
  });

  it("says when no Contract is linked, or the Contract has no end date", () => {
    expect(currentContractLine(null)).toBe("No current Contract is linked to this Bid Request.");
    expect(
      currentContractLine({ party: "Gulfline", firstYearValueCents: null, endsOn: null, thirtyDayCancellation: false }),
    ).toBe("Gulfline · first-year value not recorded · no fixed end date · no 30-day cancellation right");
  });
});
