import { afterAll, describe, expect, it } from "vitest";

import { editAssociationRecord, launchSite, takeSiteOffline } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { recordBid, type BidForm } from "@/server/bid-requests/bids";
import { cancelBidRequest, closeBidding, reopenBidding } from "@/server/bid-requests/closing";
import { addCandidate, openBidRequest } from "@/server/bid-requests/commands";
import { publishBidList } from "@/server/bid-requests/publish-bid-list";
import { getBidRequest, listBidRequests } from "@/server/bid-requests/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { ownerBidLists } from "@/server/owner-area/bid-lists";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 16: Publishing the Bid List to the Owner Area (D-013, D-046). The
 * Manager Publishes the Bid List prepared at close, with the typed authorising
 * director. Owners see each Vendor, amount and date received; a correction is a
 * new version, Published in its turn and shown as corrected with the earlier
 * one. Each Bid List leaves the Owner Area 12 months after close and stays in the
 * Workspace, where it is flagged until it is Published.
 */

const database = createDatabase();
// Tuesday 10 November 2026, 10:00 am EST: the Bid Request is opened.
const OPENED = new Date("2026-11-10T15:00:00Z");
// Saturday 14 November 2026, 10:00 am EST: the Bids are in.
const BIDS_IN = new Date("2026-11-14T15:00:00Z");
// Tuesday 17 November 2026, 10:00 am EST: bidding closes.
const CLOSED = new Date("2026-11-17T15:00:00Z");
// Thursday 19 November 2026, 9:00 am EST: the Bid List is published.
const PUBLISHED = new Date("2026-11-19T14:00:00Z");
// Monday 23 November 2026, 2:00 pm EST: a Bid is corrected and the correction published.
const CORRECTED = new Date("2026-11-23T19:00:00Z");
const clock = new FakeClock(OPENED);
const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

/** A launched Association with an Open Bid Request: Gulfline and Bayside have bid, Coastal hasn't answered. */
async function bidRequest({ launch = true } = {}) {
  clock.set(OPENED);
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Whitfield");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Lakeside Management", firmPhone: "(239) 555-0199" },
  });
  if (launch) await run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez" });

  const { bidRequestId, scopeLineIds } = await run(openBidRequest, manager, {
    associationId,
    title: "Common-area landscape maintenance, 2027",
    scope: "Weekly mowing, irrigation and annual mulch of all common areas.",
    bidDueOn: "2026-11-15",
    competitiveBidsRequired: "yes",
    scopeLines: ["Mowing, edging, blowing"],
  });
  const add = async (businessName: string) =>
    (await run(addCandidate, manager, { associationId, bidRequestId, source: "manager", businessName })).candidateId;
  const ids = {
    gulfline: await add("Gulfline Grounds LLC"),
    bayside: await add("Bayside Turf Co."),
    coastal: await add("Coastal Mowing"),
  };
  const bid = (candidateId: string, form: Partial<BidForm>) => recordBidFor(manager, associationId, bidRequestId, candidateId, scopeLineIds, form);

  clock.set(BIDS_IN);
  await bid(ids.gulfline, { receivedOn: "2026-11-12", amountCents: 58_800_00, priceBasis: "per_year" });
  await bid(ids.bayside, { receivedOn: "2026-11-13", amountCents: 4_750_00, priceBasis: "per_month" });
  return { associationId, manager, bidRequestId, ids, bid };
}

async function recordBidFor(
  manager: Actor,
  associationId: string,
  bidRequestId: string,
  candidateId: string,
  scopeLineIds: string[],
  form: Partial<BidForm>,
) {
  return run(recordBid, manager, {
    associationId,
    bidRequestId,
    candidateId,
    uploadId: await upload(files, associationId, pdf(`${candidateId}-${form.amountCents}`), "application/pdf"),
    receivedOn: "2026-11-12",
    channel: "email",
    amountCents: 58_800_00,
    priceBasis: "per_year",
    thirtyDayCancellation: "yes",
    generalLiability: "on_file",
    workersComp: "on_file",
    scopeLines: scopeLineIds.map((scopeLineId) => ({ scopeLineId, mark: "included" as const })),
    ...form,
  });
}

const detail = async (associationId: string, bidRequestId: string) =>
  (await getBidRequest(database, associationId, bidRequestId, clock.now()))!;

const listed = async (associationId: string, bidRequestId: string) =>
  (await listBidRequests(database, associationId)).find((request) => request.id === bidRequestId)!;

const owners = (associationId: string) => ownerBidLists(database, associationId, clock.now());

const refusal = (work: Promise<unknown>) =>
  work.then(
    () => {
      throw new Error("The command was not refused.");
    },
    (error: unknown) => {
      if (error instanceof CommandRefused) return error.message;
      throw error;
    },
  );

async function close(manager: Actor, associationId: string, bidRequestId: string) {
  clock.set(CLOSED);
  await run(closeBidding, manager, { associationId, bidRequestId, closedOn: "2026-11-17", authorisingDirector: "Ruth Alvarez" });
}

describe("publishing the Bid List", () => {
  it("publishes, publishes a correction as a new version, and leaves the Owner Area 12 months after close", async () => {
    const { associationId, manager, bidRequestId, ids, bid } = await bidRequest();
    await close(manager, associationId, bidRequestId);

    // Prepared at close, flagged in the Workspace, and not in the Owner Area.
    let request = await detail(associationId, bidRequestId);
    expect(request).toMatchObject({ bidListAwaitsPublish: true, bidLists: [{ version: 1, published: null }] });
    expect(await listed(associationId, bidRequestId)).toMatchObject({ bidListAwaitsPublish: true });
    expect(await owners(associationId)).toEqual([]);

    clock.set(PUBLISHED);
    const first = await run(publishBidList, manager, {
      associationId,
      bidRequestId,
      bidListVersionId: request.bidLists[0]!.id,
      authorisingDirector: "  Ruth Alvarez ",
    });
    expect(first).toEqual({ version: 1 });

    // The Workspace keeps the publication record; the flag is gone.
    request = await detail(associationId, bidRequestId);
    expect(request).toMatchObject({
      bidListAwaitsPublish: false,
      bidLists: [{ version: 1, published: { at: PUBLISHED, by: "Dana Whitfield", authorisingDirector: "Ruth Alvarez", bidSummaries: false } }],
    });
    expect(await listed(associationId, bidRequestId)).toMatchObject({ bidListAwaitsPublish: false });

    // Owners see each Vendor, amount and date received, alphabetically; never who published or authorised it.
    const published = await owners(associationId);
    expect(published).toEqual([
      {
        bidRequestId,
        title: "Common-area landscape maintenance, 2027",
        closedOn: "2026-11-17",
        publishedAt: PUBLISHED,
        firstPublishedAt: PUBLISHED,
        entries: [
          { candidateId: ids.bayside, businessName: "Bayside Turf Co.", amountCents: 4_750_00, priceBasis: "per_month", receivedOn: "2026-11-13", referralFee: null },
          { candidateId: ids.gulfline, businessName: "Gulfline Grounds LLC", amountCents: 58_800_00, priceBasis: "per_year", receivedOn: "2026-11-12", referralFee: null },
        ],
        previousVersions: [],
        // A Chapter 720 Bid List carries no Bid Summaries (D-261).
        bidSummaries: null,
      },
    ]);
    expect(JSON.stringify(published)).not.toMatch(/Dana Whitfield|Ruth Alvarez/);

    // A Bid corrected after close prepares version 2. It is flagged; owners still see version 1.
    clock.set(CORRECTED);
    await bid(ids.gulfline, { receivedOn: "2026-11-12", amountCents: 56_800_00, reason: "Typed $58,800; the Bid says $56,800" });
    request = await detail(associationId, bidRequestId);
    expect(request).toMatchObject({ bidListAwaitsPublish: true, bidLists: [{ version: 2, published: null }, { version: 1 }] });
    expect(await owners(associationId)).toMatchObject([{ publishedAt: PUBLISHED, previousVersions: [] }]);

    await run(publishBidList, manager, {
      associationId,
      bidRequestId,
      bidListVersionId: request.bidLists[0]!.id,
      authorisingDirector: "Ruth Alvarez",
    });
    expect(await detail(associationId, bidRequestId)).toMatchObject({ bidListAwaitsPublish: false });

    // Shown as corrected, with the earlier version and its publish time.
    expect(await owners(associationId)).toMatchObject([
      {
        publishedAt: CORRECTED,
        firstPublishedAt: PUBLISHED,
        entries: [{ businessName: "Bayside Turf Co." }, { businessName: "Gulfline Grounds LLC", amountCents: 56_800_00 }],
        previousVersions: [
          {
            publishedAt: PUBLISHED,
            closedOn: "2026-11-17",
            entries: [{ businessName: "Bayside Turf Co." }, { businessName: "Gulfline Grounds LLC", amountCents: 58_800_00 }],
          },
        ],
      },
    ]);

    // Each Publish is audited with its director.
    const audited = (await listAuditEntries(database, associationId)).filter((e) => e.command === "bid_request.publish_bid_list");
    expect(audited.map((entry) => entry.detail)).toMatchObject([
      { bidRequestId, version: 1, closedOn: "2026-11-17", authorisingDirector: "Ruth Alvarez", correction: false, vendors: ["Bayside Turf Co.", "Gulfline Grounds LLC"] },
      { bidRequestId, version: 2, authorisingDirector: "Ruth Alvarez", correction: true },
    ]);

    // Shown through 17 November 2027 on the Association's calendar, gone from the 18th.
    clock.set(new Date("2027-11-18T04:59:00Z")); // 17 November, 11:59 pm EST
    expect(await owners(associationId)).toHaveLength(1);
    clock.set(new Date("2027-11-18T05:01:00Z")); // 18 November, 12:01 am EST
    expect(await owners(associationId)).toEqual([]);

    // It stays in the Workspace, with both versions and their publication records.
    expect(await detail(associationId, bidRequestId)).toMatchObject({
      bidListAwaitsPublish: false,
      bidLists: [{ version: 2, published: { at: CORRECTED } }, { version: 1, published: { at: PUBLISHED } }],
    });
  });

  it("publishes the Bid List of a Bid Request Cancelled after Bids arrived", async () => {
    const { associationId, manager, bidRequestId } = await bidRequest();
    clock.set(CLOSED);
    await run(cancelBidRequest, manager, { associationId, bidRequestId, reason: "The Board chose to defer the work." });

    const request = await detail(associationId, bidRequestId);
    expect(request).toMatchObject({ state: "cancelled", bidListAwaitsPublish: true, bidLists: [{ cause: "cancelled" }] });
    expect(await listed(associationId, bidRequestId)).toMatchObject({ bidListAwaitsPublish: true });

    clock.set(PUBLISHED);
    await run(publishBidList, manager, {
      associationId,
      bidRequestId,
      bidListVersionId: request.bidLists[0]!.id,
      authorisingDirector: "Ruth Alvarez",
    });
    expect(await detail(associationId, bidRequestId)).toMatchObject({ bidListAwaitsPublish: false });
    expect(await owners(associationId)).toMatchObject([
      { bidRequestId, closedOn: "2026-11-17", entries: [{ businessName: "Bayside Turf Co." }, { businessName: "Gulfline Grounds LLC" }] },
    ]);
  });

  it("refuses an earlier version, a second Publish, a missing director and a reopened Bid Request", async () => {
    const { associationId, manager, bidRequestId, ids, bid } = await bidRequest();
    await close(manager, associationId, bidRequestId);
    const [first] = (await detail(associationId, bidRequestId)).bidLists;
    const publish = (bidListVersionId: string, authorisingDirector = "Ruth Alvarez") =>
      run(publishBidList, manager, { associationId, bidRequestId, bidListVersionId, authorisingDirector });

    expect(await refusal(publish(first!.id, " "))).toBe("The authorising director is required.");

    // A correction before the first Publish: only the latest version can be published.
    await bid(ids.bayside, { receivedOn: "2026-11-13", amountCents: 4_700_00, priceBasis: "per_month", reason: "Typo in amount" });
    const [second] = (await detail(associationId, bidRequestId)).bidLists;
    expect(await refusal(publish(first!.id))).toBe(
      "Version 2 of this Bid List has been prepared since. Publish that version instead.",
    );
    await publish(second!.id);
    expect(await refusal(publish(second!.id))).toBe("Version 2 of this Bid List is already published.");

    // Reopened: the published list stays in the Owner Area, and nothing is flagged until bidding closes again.
    await run(reopenBidding, manager, { associationId, bidRequestId, reason: "Coastal asked for two more days" });
    expect(await detail(associationId, bidRequestId)).toMatchObject({ state: "open", bidListAwaitsPublish: false });
    expect(await owners(associationId)).toHaveLength(1);

    await run(closeBidding, manager, { associationId, bidRequestId, closedOn: "2026-11-17", authorisingDirector: "Ruth Alvarez" });
    const [third] = (await detail(associationId, bidRequestId)).bidLists;
    await run(reopenBidding, manager, { associationId, bidRequestId, reason: "Coastal asked again" });
    expect(await refusal(publish(third!.id))).toBe("Bidding was reopened. Close it again to prepare the Bid List to publish.");
    expect(await refusal(publish("00000000-0000-4000-8000-000000000000"))).toBe("There is no such Bid List.");
  });

  it("refuses while the Public Site isn't live", async () => {
    const { associationId, manager, bidRequestId } = await bidRequest({ launch: false });
    await close(manager, associationId, bidRequestId);
    const [list] = (await detail(associationId, bidRequestId)).bidLists;
    const publish = () =>
      run(publishBidList, manager, { associationId, bidRequestId, bidListVersionId: list!.id, authorisingDirector: "Ruth Alvarez" });

    expect(await refusal(publish())).toBe("The Public Site hasn't launched yet, so nothing can be published.");
    await run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez" });
    await run(takeSiteOffline, manager, { associationId, authorisingDirector: "Ruth Alvarez", reason: "Moving providers" });
    expect(await refusal(publish())).toBe("The Public Site is offline, so nothing can be published.");
    expect(await detail(associationId, bidRequestId)).toMatchObject({ bidListAwaitsPublish: true });
  });
});
