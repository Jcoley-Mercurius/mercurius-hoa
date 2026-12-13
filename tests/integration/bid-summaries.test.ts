import { afterAll, describe, expect, it } from "vitest";

import { editAssociationRecord, launchSite, recordBudget } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { recordBid, type BidForm } from "@/server/bid-requests/bids";
import { closeBidding } from "@/server/bid-requests/closing";
import { addCandidate, openBidRequest } from "@/server/bid-requests/commands";
import { publishBidList } from "@/server/bid-requests/publish-bid-list";
import { competitiveBidsFigureNow, getBidRequest } from "@/server/bid-requests/queries";
import { FakeClock } from "@/server/clock/clock";
import { createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { ownerBidLists } from "@/server/owner-area/bid-lists";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket #154: Bid Summaries and the 5% figure for a condominium (D-261, D-263,
 * D-278; § 718.111(12)(g)2.g, § 718.3026). When a condominium's Bid List is
 * Published, a Bid Summary of each Bid on it over $500 is Published with it and
 * leaves with it 12 months after close. Never Vendor contact details or the Bid
 * document. Chapter 720 is unchanged: the Bid List alone, and a 10% figure.
 */

const database = createDatabase();
// Monday 1 March 2027, 10:00 am EST: the Bid Request is opened.
const OPENED = new Date("2027-03-01T15:00:00Z");
// Saturday 6 March 2027, 10:00 am EST: the Bids are in.
const BIDS_IN = new Date("2027-03-06T15:00:00Z");
// Wednesday 10 March 2027, 10:00 am EST: bidding closes.
const CLOSED = new Date("2027-03-10T15:00:00Z");
// Thursday 11 March 2027, 9:00 am EST: the Bid List is published.
const PUBLISHED = new Date("2027-03-11T14:00:00Z");
const clock = new FakeClock(OPENED);
const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

/** A launched Association with a closed Bid Request for pool deck repairs: three Bids, one of exactly $500.00. */
async function closedBidRequest(governingChapter: "720" | "718") {
  clock.set(OPENED);
  const { associationId } = await createTestAssociation(run, { governingChapter });
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Whitfield");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Mangrove Point", firmName: "Lakeside Management", firmPhone: "(239) 555-0199" },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez" });

  const { bidRequestId, scopeLineIds } = await run(openBidRequest, manager, {
    associationId,
    title: "Pool deck repairs",
    scope: "Repair and reseal the pool deck.",
    bidDueOn: "2027-03-08",
    competitiveBidsRequired: "no",
    scopeLines: ["Pressure washing", "Crack repair", "Sealing"],
  });
  const add = async (businessName: string, slug: string, phone: string) =>
    (
      await run(addCandidate, manager, {
        associationId,
        bidRequestId,
        source: "manager",
        businessName,
        contactName: `Pat ${slug}`,
        email: `bids@${slug}.vendor.example`,
        phone: `(239) 555-${phone}`,
      })
    ).candidateId;
  const ids = {
    anchor: await add("Anchor Handyman", "anchor", "0141"),
    bayside: await add("Bayside Pool Care", "bayside", "0142"),
    coastal: await add("Coastal Decks Inc.", "coastal", "0143"),
  };
  const [washing, cracks, sealing] = scopeLineIds as [string, string, string];
  clock.set(BIDS_IN);
  // B10: exactly $500.00, and $500.01.
  await bid(manager, associationId, bidRequestId, ids.anchor, { amountCents: 500_00, priceBasis: "one_time" });
  await bid(manager, associationId, bidRequestId, ids.bayside, {
    amountCents: 500_01,
    priceBasis: "one_time",
    startOn: "2027-04-01",
    scopeLines: [
      { scopeLineId: washing, mark: "included" },
      { scopeLineId: cracks, mark: "excluded" },
      { scopeLineId: sealing, mark: "extra_cost", note: "$65 per hour" },
    ],
  });
  await bid(manager, associationId, bidRequestId, ids.coastal, {
    amountCents: 1_200_00,
    priceBasis: "per_month",
    termMonths: 12,
    receivedOn: "2027-03-05",
    scopeLines: [
      { scopeLineId: washing, mark: "included" },
      { scopeLineId: cracks, mark: "included" },
      { scopeLineId: sealing, mark: "included" },
    ],
  });

  clock.set(CLOSED);
  await run(closeBidding, manager, { associationId, bidRequestId, closedOn: "2027-03-10", authorisingDirector: "Ruth Alvarez" });
  return { associationId, manager, bidRequestId, ids };
}

async function bid(manager: Actor, associationId: string, bidRequestId: string, candidateId: string, form: Partial<BidForm>) {
  return run(recordBid, manager, {
    associationId,
    bidRequestId,
    candidateId,
    uploadId: await upload(files, associationId, pdf(`${candidateId}-${form.amountCents}`), "application/pdf"),
    receivedOn: "2027-03-04",
    channel: "email",
    amountCents: 500_00,
    priceBasis: "one_time",
    thirtyDayCancellation: "not_stated",
    generalLiability: "on_file",
    workersComp: "on_file",
    scopeLines: [],
    ...form,
  });
}

const detail = async (associationId: string, bidRequestId: string) =>
  (await getBidRequest(database, associationId, bidRequestId, clock.now()))!;

async function publish(manager: Actor, associationId: string, bidRequestId: string) {
  clock.set(PUBLISHED);
  const [latest] = (await detail(associationId, bidRequestId)).bidLists;
  await run(publishBidList, manager, {
    associationId,
    bidRequestId,
    bidListVersionId: latest!.id,
    authorisingDirector: "Ruth Alvarez",
  });
}

describe("Bid Summaries", () => {
  it("publishes a summary of each condominium Bid over $500 with the Bid List, and takes it down after a year (B10)", async () => {
    const { associationId, manager, bidRequestId, ids } = await closedBidRequest("718");

    // Not before the Bid List is Published.
    expect(await ownerBidLists(database, associationId, clock.now())).toEqual([]);
    await publish(manager, associationId, bidRequestId);

    const [list] = await ownerBidLists(database, associationId, clock.now());
    // Every Bid is on the Bid List, the $500.00 one included.
    expect(list!.entries.map((entry) => [entry.businessName, entry.amountCents])).toEqual([
      ["Anchor Handyman", 500_00],
      ["Bayside Pool Care", 500_01],
      ["Coastal Decks Inc.", 1_200_00],
    ]);
    // Only the Bids over $500 have a Bid Summary, with the Scope Lines included and excluded.
    expect(list!.bidSummaries).toEqual([
      {
        candidateId: ids.bayside,
        businessName: "Bayside Pool Care",
        amountCents: 500_01,
        priceBasis: "one_time",
        annualEquivalentCents: null,
        termMonths: null,
        startOn: "2027-04-01",
        receivedOn: "2027-03-04",
        included: ["Pressure washing"],
        excluded: ["Crack repair"],
      },
      {
        candidateId: ids.coastal,
        businessName: "Coastal Decks Inc.",
        amountCents: 1_200_00,
        priceBasis: "per_month",
        annualEquivalentCents: 14_400_00,
        termMonths: 12,
        startOn: null,
        receivedOn: "2027-03-05",
        included: ["Pressure washing", "Crack repair", "Sealing"],
        excluded: [],
      },
    ]);
    // Never the Vendor's contact details, the Bid's file, or who published it.
    expect(JSON.stringify(list)).not.toMatch(/Pat |vendor\.example|555-014|fileId|Dana Whitfield|Ruth Alvarez/);

    // The Workspace and the audit record that the Bid Summaries went with it.
    expect(await detail(associationId, bidRequestId)).toMatchObject({
      bidLists: [{ version: 1, published: { at: PUBLISHED, bidSummaries: true } }],
    });
    const [audited] = (await listAuditEntries(database, associationId)).filter(
      (entry) => entry.command === "bid_request.publish_bid_list",
    );
    expect(audited!.detail).toMatchObject({
      vendors: ["Anchor Handyman", "Bayside Pool Care", "Coastal Decks Inc."],
      bidSummaries: ["Bayside Pool Care", "Coastal Decks Inc."],
    });

    // Shown through 10 March 2028 on the Association's calendar, gone with the Bid List from the 11th.
    clock.set(new Date("2028-03-11T04:59:00Z")); // 10 March, 11:59 pm EST
    expect(await ownerBidLists(database, associationId, clock.now())).toMatchObject([
      { bidSummaries: [{ businessName: "Bayside Pool Care" }, { businessName: "Coastal Decks Inc." }] },
    ]);
    clock.set(new Date("2028-03-11T05:01:00Z")); // 11 March, 12:01 am EST
    expect(await ownerBidLists(database, associationId, clock.now())).toEqual([]);
  });

  it("publishes none for a Chapter 720 Association: the Bid List alone", async () => {
    const { associationId, manager, bidRequestId } = await closedBidRequest("720");
    await publish(manager, associationId, bidRequestId);

    const [list] = await ownerBidLists(database, associationId, clock.now());
    expect(list!.entries).toHaveLength(3);
    expect(list!.bidSummaries).toBeNull();
    expect(await detail(associationId, bidRequestId)).toMatchObject({
      bidLists: [{ published: { bidSummaries: false } }],
    });
    const [audited] = (await listAuditEntries(database, associationId)).filter(
      (entry) => entry.command === "bid_request.publish_bid_list",
    );
    expect(audited!.detail).not.toHaveProperty("bidSummaries");
  });
});

describe("the competitive-bid figure", () => {
  it("is 5% of the budget for a condominium and 10% for Chapter 720 (D-263)", async () => {
    for (const [governingChapter, percent, thresholdCents] of [
      ["718", 5, 36_000_00],
      ["720", 10, 72_000_00],
    ] as const) {
      clock.set(OPENED);
      const { associationId } = await createTestAssociation(run, { governingChapter });
      const manager = await invitedManager({ run, mailer }, associationId, "Dana Whitfield");
      await run(recordBudget, manager, { associationId, fiscalYear: 2027, amountCents: 720_000_00 });
      expect(await competitiveBidsFigureNow(database, associationId, clock.now())).toEqual({
        fiscalYear: 2027,
        governingChapter,
        percent,
        budgetCents: 720_000_00,
        thresholdCents,
      });
    }
  });
});
