import { describe, expect, it } from "vitest";

import {
  bidComparison,
  neutralityStatement,
  SUMMARY_ROWS,
  type AttributedNote,
  type BidComparisonInput,
} from "@/server/bid-requests/bid-comparison";
import type { BidVersionView, CandidateView, ScopeLineView } from "@/server/bid-requests/queries";
import type { CandidateOutcome, CandidateSource, PriceBasis } from "@/server/db/schema.generated";

/**
 * The Bid Comparison model (D-022, D-043, D-045, D-051 to D-053, D-110):
 * alphabetical Vendors that nothing reorders, who is left out, the open stamp,
 * the D-052 summary rows, attributed notes, and no figure computed across Bids.
 */

const LINES: ScopeLineView[] = [
  { id: "line-mow", position: 1, description: "Mowing, edging, blowing" },
  { id: "line-irr", position: 2, description: "Irrigation repairs" },
  { id: "line-mulch", position: 3, description: "Annual mulch" },
];

function bid(overrides: Partial<BidVersionView> = {}): BidVersionView {
  return {
    id: "version",
    version: 1,
    reason: null,
    recordedAt: new Date("2026-11-04T19:00:00Z"),
    enteredBy: { kind: "manager", name: "Dana Whitfield" },
    fileId: "file",
    receivedOn: "2026-11-04",
    channel: "email",
    amountCents: 58_800_00,
    priceBasis: "per_year",
    annualEquivalentCents: 58_800_00,
    termMonths: 12,
    startOn: "2027-01-16",
    thirtyDayCancellation: "yes",
    generalLiability: "on_file",
    generalLiabilityExpiresOn: "2027-04-15",
    workersComp: "on_file",
    workersCompExpiresOn: null,
    priceTerms: null,
    beyondScope: null,
    otherExclusions: null,
    licencesStated: null,
    late: false,
    possibleDuplicateOf: null,
    marks: [
      { scopeLineId: "line-mow", mark: "included", note: null },
      { scopeLineId: "line-irr", mark: "extra_cost", note: "$65/hr" },
    ],
    ...overrides,
  };
}

let sequence = 0;
function candidate(
  businessName: string,
  {
    source = "manager",
    outcome,
    latest,
    versionCount = 1,
    notConsidered = false,
    declinedReason = null,
  }: {
    source?: CandidateSource;
    outcome?: CandidateOutcome;
    declinedReason?: string | null;
    latest?: BidVersionView;
    versionCount?: number;
    notConsidered?: boolean;
  } = {},
): CandidateView {
  sequence += 1;
  return {
    id: `candidate-${sequence}`,
    addedAt: new Date("2026-10-17T18:00:00Z"),
    source,
    businessName,
    contactName: null,
    email: null,
    phone: null,
    outcome: outcome ?? (latest ? "bid_received" : "awaiting"),
    declinedReason,
    notConsidered: notConsidered ? { at: new Date("2026-11-10T15:00:00Z"), reason: "No workers' compensation cover" } : null,
    referral: null,
    bid: latest ? { latest, versionCount } : null,
  };
}

function input(candidates: CandidateView[], overrides: Partial<BidComparisonInput> = {}): BidComparisonInput {
  return {
    governingChapter: "720",
    state: "open",
    today: "2026-11-16",
    closedOn: null,
    scopeLines: LINES,
    candidates,
    bidNotes: new Map(),
    overallNote: null,
    ...overrides,
  };
}

const priced = (amountCents: number, priceBasis: PriceBasis = "per_year") =>
  bid({ amountCents, priceBasis, annualEquivalentCents: priceBasis === "per_month" ? amountCents * 12 : amountCents });

describe("Vendors across, alphabetically", () => {
  it.each<[string, string[], string[]]>([
    [
      "in the order added: alphabetical instead",
      ["Gulfline Grounds LLC", "Caloosa Turf & Tree Co.", "Palmetto Edge Landscaping"],
      ["Caloosa Turf & Tree Co.", "Gulfline Grounds LLC", "Palmetto Edge Landscaping"],
    ],
    ["ignoring case", ["bayside lawns", "Acme Grounds", "Cypress Co."], ["Acme Grounds", "bayside lawns", "Cypress Co."]],
    ["numbers in order", ["Lot 10 Mowing", "Lot 2 Mowing"], ["Lot 2 Mowing", "Lot 10 Mowing"]],
    ["accents aside", ["Éclat Gardens", "Delta Lawn", "Ficus Pro"], ["Delta Lawn", "Éclat Gardens", "Ficus Pro"]],
  ])("%s", (_case, added, expected) => {
    const comparison = bidComparison(input(added.map((name) => candidate(name, { latest: bid() }))));
    expect(comparison.vendors.map((v) => v.businessName)).toEqual(expected);
  });

  it("never puts the cheapest Bid or the Incumbent first", () => {
    const comparison = bidComparison(
      input([
        candidate("Zephyr Lawn", { latest: priced(30_000_00) }),
        candidate("Gulfline Grounds LLC", { source: "incumbent", latest: priced(58_800_00) }),
        candidate("Caloosa Turf & Tree Co.", { latest: priced(4_550_00, "per_month") }),
      ]),
    );
    expect(comparison.vendors.map((v) => [v.businessName, v.source])).toEqual([
      ["Caloosa Turf & Tree Co.", "Added by the Manager"],
      ["Gulfline Grounds LLC", "Incumbent"],
      ["Zephyr Lawn", "Added by the Manager"],
    ]);
    // Every row's cells follow the same order.
    expect(comparison.summaryRows.find((r) => r.key === "amount")!.cells.map((c) => c.lines[0])).toEqual([
      "$4,550 per month",
      "$58,800 per year",
      "$30,000 per year",
    ]);
  });

  it("takes no ordering from its input: the same Candidates in any order give the same comparison", () => {
    const named = ["Gulfline Grounds LLC", "Caloosa Turf & Tree Co.", "Big Cypress Grounds"].map((name, index) =>
      candidate(name, { latest: priced((index + 1) * 10_000_00) }),
    );
    const forwards = bidComparison(input(named));
    const backwards = bidComparison(input([...named].reverse()));
    expect(backwards).toEqual(forwards);
  });
});

describe("who is in it", () => {
  const gulfline = candidate("Gulfline Grounds LLC", { source: "incumbent", latest: bid() });
  const caloosa = candidate("Caloosa Turf & Tree Co.", { latest: bid() });
  const sunrise = candidate("Sunrise Lawn Care", { outcome: "declined" });
  const pineIsland = candidate("Pine Island Mowing", { outcome: "declined", declinedReason: "Fully booked for next year" });
  const quiet = candidate("Quiet Acres Landscaping", { outcome: "no_response" });
  const bigCypress = candidate("Big Cypress Grounds", { outcome: "awaiting" });
  const excludedWithBid = candidate("Anchor Grounds", { latest: bid(), notConsidered: true });
  const excludedWithout = candidate("Mangrove Mowing", { outcome: "declined", notConsidered: true });
  const comparison = bidComparison(
    input([gulfline, sunrise, caloosa, excludedWithBid, quiet, pineIsland, bigCypress, excludedWithout]),
  );

  it("has a column for each Candidate with a Bid, and none for one without", () => {
    expect(comparison.vendors.map((v) => v.businessName)).toEqual(["Caloosa Turf & Tree Co.", "Gulfline Grounds LLC"]);
  });

  it("lists declined, no-response and awaiting Candidates below, alphabetically, with how each responded", () => {
    expect(comparison.withoutBids.map((c) => [c.businessName, c.response])).toEqual([
      ["Big Cypress Grounds", "Awaiting"],
      ["Pine Island Mowing", "Declined: Fully booked for next year"],
      ["Quiet Acres Landscaping", "No response"],
      ["Sunrise Lawn Care", "Declined"],
    ]);
  });

  it("leaves Not considered Candidates out entirely, with or without a Bid (D-110)", () => {
    const named = JSON.stringify(comparison);
    expect(named).not.toContain("Anchor Grounds");
    expect(named).not.toContain("Mangrove Mowing");
  });

  it("is empty but stamped when no Bid is recorded yet", () => {
    const empty = bidComparison(input([bigCypress]));
    expect(empty.vendors).toEqual([]);
    expect(empty.scopeRows.every((row) => row.cells.length === 0)).toBe(true);
    expect(empty.stamp).toBe("Bidding open as of November 16, 2026");
  });
});

describe("the open stamp (D-045)", () => {
  it.each([
    ["2026-11-16", "Bidding open as of November 16, 2026"],
    ["2027-01-01", "Bidding open as of January 1, 2027"],
    ["2026-12-31", "Bidding open as of December 31, 2026"],
  ])("as of %s", (today, stamp) => {
    expect(bidComparison(input([], { today })).stamp).toBe(stamp);
  });

  it("gives the close date once bidding is closed, not today", () => {
    expect(bidComparison(input([], { state: "bidding_closed", closedOn: "2026-11-17", today: "2026-12-02" })).stamp).toBe(
      "Bidding closed November 17, 2026",
    );
  });

  it("says a Cancelled Bid Request is Cancelled, with when bidding closed", () => {
    expect(bidComparison(input([], { state: "cancelled", closedOn: "2026-11-20", today: "2026-12-02" })).stamp).toBe(
      "Cancelled. Bidding closed November 20, 2026",
    );
  });

  it("states that it does not rank, score or recommend, and that the lowest Bid need not be selected", () => {
    expect(bidComparison(input([])).statement).toBe(
      "This comparison does not rank, score or recommend a Vendor. Vendors are listed alphabetically, and each " +
        "column shows only that Vendor's own Bid. The Board need not select the lowest Bid (§ 720.3055(1)).",
    );
  });

  it("cites § 718.3026(1), which has the same words, for a condominium", () => {
    expect(bidComparison(input([], { governingChapter: "718" })).statement).toBe(
      "This comparison does not rank, score or recommend a Vendor. Vendors are listed alphabetically, and each " +
        "column shows only that Vendor's own Bid. The Board need not select the lowest Bid (§ 718.3026(1)).",
    );
  });
});

describe("Scope Lines down the side", () => {
  it("marks each line as the Bid did, and a line it never marked as not stated, never excluded", () => {
    const comparison = bidComparison(input([candidate("Gulfline Grounds LLC", { latest: bid() })]));
    expect(comparison.scopeRows.map((row) => [row.label, row.cells[0]!.lines])).toEqual([
      ["1. Mowing, edging, blowing", ["Included"]],
      ["2. Irrigation repairs", ["Extra cost", "$65/hr"]],
      // Added after the Bid was recorded, so not marked on it (D-051).
      ["3. Annual mulch", ["Not stated"]],
    ]);
  });
});

describe("the summary rows (D-052)", () => {
  it("come in the D-052 order, and only those", () => {
    const comparison = bidComparison(input([candidate("Gulfline Grounds LLC", { latest: bid() })]));
    expect(comparison.summaryRows.map((row) => row.label)).toEqual([
      "Amount and basis",
      "Term offered",
      "Board may cancel on 30 days' notice",
      "Beyond the scope",
      "Other exclusions",
      "Insurance",
      "Licences stated (not verified)",
      "Received",
      "Version",
      "Original Bid",
      "Manager's note",
    ]);
    expect(comparison.summaryRows.map((row) => row.key)).toEqual(SUMMARY_ROWS.map((row) => row.key));
  });

  it("show each Bid's own facts and flags", () => {
    const revised = bid({
      version: 2,
      reason: "Revised price after the walk-through",
      fileId: "caloosa-v2",
      receivedOn: "2026-11-16",
      late: true,
      possibleDuplicateOf: 1,
      amountCents: 4_400_00,
      priceBasis: "per_month",
      annualEquivalentCents: 52_800_00,
      priceTerms: "$4,400 per month.",
      termMonths: null,
      startOn: null,
      thirtyDayCancellation: "not_stated",
      generalLiability: "not_provided",
      generalLiabilityExpiresOn: null,
      workersComp: "exemption_on_file",
      workersCompExpiresOn: "2027-03-01",
      beyondScope: "Seasonal colour beds twice a year.",
      licencesStated: "Lee County landscape contractor licence",
      channel: "paper",
    });
    const comparison = bidComparison(input([candidate("Caloosa Turf & Tree Co.", { latest: revised, versionCount: 2 })]));
    const cells = Object.fromEntries(comparison.summaryRows.map((row) => [row.key, row.cells[0]]));
    expect(cells).toEqual({
      amount: { lines: ["$4,400 per month", "Annual equivalent $52,800", "Price terms: $4,400 per month."], flags: [] },
      term: { lines: ["Not stated"], flags: [] },
      cancellation: { lines: ["Not stated"], flags: [] },
      beyondScope: { lines: ["Seasonal colour beds twice a year."], flags: [] },
      otherExclusions: { lines: ["None stated"], flags: [] },
      insurance: {
        lines: ["General liability: Not provided", "Workers' compensation: Exemption on file, expires March 1, 2027"],
        flags: [],
      },
      licences: { lines: ["Lee County landscape contractor licence"], flags: [] },
      received: { lines: ["November 16, 2026", "By paper"], flags: ["Late: received after the bid due date"] },
      version: {
        lines: ["Version 2 of 2", "Why a new version: Revised price after the walk-through"],
        flags: ["Possible duplicate: received the same day as version 1"],
      },
      original: { lines: ["Version 2 as received (PDF)"], flags: [], fileId: "caloosa-v2" },
      managerNote: { lines: ["No note"], flags: [] },
    });
  });

  it("show a yearly amount once, with its term and start", () => {
    const comparison = bidComparison(input([candidate("Gulfline Grounds LLC", { latest: bid() })]));
    const cell = (key: string) => comparison.summaryRows.find((row) => row.key === key)!.cells[0]!.lines;
    expect(cell("amount")).toEqual(["$58,800 per year"]);
    expect(cell("term")).toEqual(["12 months", "Starting January 16, 2027"]);
    expect(cell("insurance")).toEqual([
      "General liability: Certificate on file, expires April 15, 2027",
      "Workers' compensation: Certificate on file",
    ]);
  });
});

describe("the Manager's notes (D-053)", () => {
  const dana: AttributedNote = {
    text: "Incumbent since 2023; crews have been reliable.",
    writtenBy: "Dana Whitfield",
    writtenAt: new Date("2026-11-04T19:05:00Z"),
  };
  const overall: AttributedNote = {
    text: "Big Cypress said a Bid is coming.",
    writtenBy: "Sam Egret",
    writtenAt: new Date("2026-11-16T15:00:00Z"),
  };

  it("labels each Bid's note and the overall note with the Manager who wrote it", () => {
    const gulfline = candidate("Gulfline Grounds LLC", { latest: bid() });
    const caloosa = candidate("Caloosa Turf & Tree Co.", { latest: bid() });
    const comparison = bidComparison(
      input([gulfline, caloosa], { bidNotes: new Map([[gulfline.id, dana]]), overallNote: overall }),
    );
    expect(comparison.summaryRows.find((row) => row.key === "managerNote")!.cells).toEqual([
      { lines: ["No note"], flags: [] },
      { lines: [dana.text], flags: [], writtenBy: "Dana Whitfield" },
    ]);
    expect(comparison.overallNote).toEqual(overall);
  });

  it("leaves out a note on a Bid that is not in the comparison", () => {
    const excluded = candidate("Anchor Grounds", { latest: bid(), notConsidered: true });
    const comparison = bidComparison(input([excluded], { bidNotes: new Map([[excluded.id, dana]]) }));
    expect(JSON.stringify(comparison)).not.toContain(dana.text);
  });
});

describe("no figure computed across Bids (D-022, D-053)", () => {
  // Caloosa $4,550 a month ($54,600 a year) against Gulfline's $58,800: a
  // difference of $4,200, or 7.1%, that the comparison must never state.
  const comparison = bidComparison(
    input(
      [
        candidate("Gulfline Grounds LLC", { source: "incumbent", latest: priced(58_800_00) }),
        candidate("Caloosa Turf & Tree Co.", { latest: priced(4_550_00, "per_month") }),
        candidate("Palmetto Edge Landscaping", { latest: priced(61_000_00) }),
      ],
      { overallNote: null },
    ),
  );
  const shown = JSON.stringify(comparison);

  it.each(["$4,200", "$2,200", "$6,400", "4,200", "7.1", "%"])("never shows %s", (figure) => {
    expect(shown).not.toContain(figure);
  });

  it.each(["lowest", "highest", "cheapest", "cheaper", "best", "difference", "saving", "rank", "score", "recommend"])(
    "uses no word like “%s” outside the neutrality statement",
    (word) => {
      expect(shown.replace(JSON.stringify(neutralityStatement("720")), "").toLowerCase()).not.toContain(word);
    },
  );

  it("shows only each Bid's own amounts", () => {
    const dollars = [...shown.matchAll(/\$[\d,]+/g)].map(([amount]) => amount);
    // The three amounts, Caloosa's own annual equivalent, and the extra cost each Bid names.
    expect(new Set(dollars)).toEqual(new Set(["$58,800", "$4,550", "$54,600", "$61,000", "$65"]));
  });

  it("has no ranking, score or difference anywhere in its shape", () => {
    const keys = new Set<string>();
    const walk = (value: unknown) => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === "object") {
        for (const [key, inner] of Object.entries(value)) {
          keys.add(key);
          walk(inner);
        }
      }
    };
    walk(comparison);
    for (const key of keys) expect(key).not.toMatch(/rank|score|recommend|differ|delta|lowest|cheapest|percent/i);
  });
});
