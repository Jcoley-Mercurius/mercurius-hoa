import { createHash } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { listAuditEntries } from "@/server/associations/queries";
import { attachScopeDocument, recordBid, type BidForm } from "@/server/bid-requests/bids";
import { addCandidate, addScopeLine, editBidRequest, openBidRequest, setCandidateOutcome } from "@/server/bid-requests/commands";
import { getBidRequest, getCandidateBids } from "@/server/bid-requests/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore, type FileScanner } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { createTestAssociation, invitedManager, STAFF, upload } from "./support";

/**
 * Ticket 08: a Manager records a Bid on the one structured form with its original
 * file (D-043, D-052, D-108, D-123). The file goes through the signed upload
 * address and is checked before it is kept; a revised price is a new version and
 * every version is kept; late and possible duplicate are worked out on read;
 * scope documents attach to the Bid Request the same way.
 */

const database = createDatabase();
// R: Monday 16 November 2026, 2:00 pm EST. Bids are due the day before.
const R = new Date("2026-11-16T19:00:00Z");
const clock = new FakeClock(R);
const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);

const LINES = ["Mowing, edging, blowing", "Irrigation repairs", "Annual mulch"];

async function bidRequest() {
  clock.set(R);
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Test Manager");
  const { bidRequestId, scopeLineIds } = await run(openBidRequest, manager, {
    associationId,
    title: "Common-area landscape maintenance, 2027",
    scope: "Weekly mowing, irrigation and annual mulch of all common areas.",
    bidDueOn: "2026-11-15",
    competitiveBidsRequired: "yes",
    scopeLines: LINES,
  });
  const { candidateId } = await run(addCandidate, manager, {
    associationId,
    bidRequestId,
    source: "incumbent",
    businessName: "Gulfline Grounds LLC",
  });
  return { associationId, manager, bidRequestId, scopeLineIds, candidateId };
}

/** Gulfline's "same price as last year" Bid, as the seed records it. */
function gulfline(scopeLineIds: string[]): Omit<BidForm, "uploadId"> {
  return {
    receivedOn: "2026-11-04",
    channel: "email",
    amountCents: 58_800_00,
    priceBasis: "per_year",
    termMonths: 12,
    startOn: "2027-01-16",
    thirtyDayCancellation: "yes",
    generalLiability: "on_file",
    generalLiabilityExpiresOn: "2027-06-30",
    workersComp: "on_file",
    workersCompExpiresOn: null,
    scopeLines: [
      { scopeLineId: scopeLineIds[0]!, mark: "included" },
      { scopeLineId: scopeLineIds[1]!, mark: "extra_cost", note: "$65/hr" },
      { scopeLineId: scopeLineIds[2]!, mark: "included", note: "Pine bark, all beds" },
    ],
    priceTerms: "Same price as last year. Billed monthly at $4,900.",
    beyondScope: null,
    otherExclusions: "Storm clean-up after a named storm.",
    licencesStated: "Lee County landscape contractor licence",
  };
}

const bids = (associationId: string, bidRequestId: string, candidateId: string) =>
  getCandidateBids(database, associationId, bidRequestId, candidateId).then((found) => found!);

describe("recording a Bid with its original file", () => {
  it("keeps an upload from the signed address, records the Bid, then a second version, keeping both", async () => {
    const { associationId, manager, bidRequestId, scopeLineIds, candidateId } = await bidRequest();

    // ---- Version 1: uploaded to quarantine, checked and kept ----
    const original = pdf("Gulfline Grounds LLC: same price as last year");
    const first = await run(recordBid, manager, {
      associationId,
      bidRequestId,
      candidateId,
      uploadId: await upload(files, associationId, original, "application/pdf"),
      ...gulfline(scopeLineIds),
    });
    expect(first.version).toBe(1);
    // The kept file is the bytes uploaded, with the type read from them.
    const kept = await database.inAssociation(associationId, (tx) => files.read(tx, first.fileId));
    expect(kept?.file).toMatchObject({ contentType: "application/pdf", sizeBytes: original.length, sha256: sha256(original) });
    expect(Buffer.from(kept!.bytes).equals(Buffer.from(original))).toBe(true);

    clock.set(new Date(R.getTime() + 60 * 60 * 1000));
    // ---- Version 2: a revised price with a new file ----
    const revised = pdf("Gulfline Grounds LLC: revised price");
    const second = await run(recordBid, manager, {
      associationId,
      bidRequestId,
      candidateId,
      uploadId: await upload(files, associationId, revised, "application/pdf"),
      ...gulfline(scopeLineIds),
      receivedOn: "2026-11-16",
      amountCents: 4_750_00,
      priceBasis: "per_month",
      reason: "Revised price after the walk-through",
    });
    expect(second).toMatchObject({ version: 2 });
    expect(second.fileId).not.toBe(first.fileId);

    // ---- Both versions kept, newest first, each with its own file ----
    const { candidate, versions } = await bids(associationId, bidRequestId, candidateId);
    expect(candidate.outcome).toBe("bid_received");
    expect(candidate.bid).toMatchObject({ versionCount: 2, latest: { version: 2 } });
    expect(versions).toMatchObject([
      {
        version: 2,
        reason: "Revised price after the walk-through",
        fileId: second.fileId,
        amountCents: 4_750_00,
        priceBasis: "per_month",
        annualEquivalentCents: 57_000_00,
        receivedOn: "2026-11-16",
        late: true,
        possibleDuplicateOf: null,
      },
      {
        version: 1,
        reason: null,
        recordedAt: R,
        enteredBy: { kind: "manager", name: "Test Manager" },
        fileId: first.fileId,
        receivedOn: "2026-11-04",
        channel: "email",
        amountCents: 58_800_00,
        priceBasis: "per_year",
        annualEquivalentCents: 58_800_00,
        termMonths: 12,
        startOn: "2027-01-16",
        thirtyDayCancellation: "yes",
        generalLiability: "on_file",
        generalLiabilityExpiresOn: "2027-06-30",
        workersComp: "on_file",
        workersCompExpiresOn: null,
        priceTerms: "Same price as last year. Billed monthly at $4,900.",
        beyondScope: null,
        otherExclusions: "Storm clean-up after a named storm.",
        licencesStated: "Lee County landscape contractor licence",
        late: false,
        possibleDuplicateOf: null,
        marks: [
          { scopeLineId: scopeLineIds[0], mark: "included", note: null },
          { scopeLineId: scopeLineIds[1], mark: "extra_cost", note: "$65/hr" },
          { scopeLineId: scopeLineIds[2], mark: "included", note: "Pine bark, all beds" },
        ],
      },
    ]);
    const firstFile = await database.inAssociation(associationId, (tx) => files.read(tx, first.fileId));
    expect(Buffer.from(firstFile!.bytes).equals(Buffer.from(original))).toBe(true);

    // ---- Each version audited, with who entered it and its file ----
    const entries = (await listAuditEntries(database, associationId)).filter((e) => e.command === "bid_request.record_bid");
    expect(entries.map((e) => e.actor.name)).toEqual(["Test Manager", "Test Manager"]);
    expect(entries[0]?.detail).toMatchObject({
      candidateId,
      businessName: "Gulfline Grounds LLC",
      version: 1,
      reason: null,
      file: { fileId: first.fileId, contentType: "application/pdf", sizeBytes: original.length, sha256: sha256(original) },
      amountCents: 58_800_00,
      annualEquivalentCents: 58_800_00,
      late: false,
      outcome: { from: "awaiting", to: "bid_received" },
    });
    expect(entries[1]?.detail).toMatchObject({ version: 2, reason: "Revised price after the walk-through", late: true });
    expect(entries[1]?.detail).not.toHaveProperty("outcome");
  });

  it("clears a declined Candidate's reason when its Bid is recorded after all (D-242)", async () => {
    const { associationId, manager, bidRequestId, scopeLineIds, candidateId } = await bidRequest();
    await run(setCandidateOutcome, manager, { associationId, bidRequestId, candidateId, outcome: "declined", reason: "Fully booked" });
    await run(recordBid, manager, {
      associationId,
      bidRequestId,
      candidateId,
      uploadId: await upload(files, associationId, pdf("Gulfline Grounds LLC: changed its mind"), "application/pdf"),
      ...gulfline(scopeLineIds),
    });
    const { candidate } = await bids(associationId, bidRequestId, candidateId);
    expect([candidate.outcome, candidate.declinedReason]).toEqual(["bid_received", null]);
  });

  it("keeps the earlier version's file when a correction comes without a new one", async () => {
    const { associationId, manager, bidRequestId, scopeLineIds, candidateId } = await bidRequest();
    const first = await run(recordBid, manager, {
      associationId,
      bidRequestId,
      candidateId,
      uploadId: await upload(files, associationId, pdf("Gulfline"), "application/pdf"),
      ...gulfline(scopeLineIds),
    });
    const second = await run(recordBid, manager, {
      associationId,
      bidRequestId,
      candidateId,
      uploadId: "",
      ...gulfline(scopeLineIds),
      termMonths: 24,
      reason: "Term misread: the Bid offers 24 months",
    });
    expect(second.fileId).toBe(first.fileId);
    const entry = (await listAuditEntries(database, associationId)).at(-1);
    expect(entry?.detail).toMatchObject({ version: 2, file: { fileId: first.fileId, keptFromVersion: 1 } });
  });

  it("marks lines left unmarked, and lines added later, as not stated", async () => {
    const { associationId, manager, bidRequestId, scopeLineIds, candidateId } = await bidRequest();
    await run(recordBid, manager, {
      associationId,
      bidRequestId,
      candidateId,
      uploadId: await upload(files, associationId, pdf("Gulfline"), "application/pdf"),
      ...gulfline(scopeLineIds),
      scopeLines: [{ scopeLineId: scopeLineIds[2]!, mark: "excluded" }],
    });
    const { scopeLineId: added } = await run(addScopeLine, manager, {
      associationId,
      bidRequestId,
      description: "Debris removal",
    });
    const [latest] = (await bids(associationId, bidRequestId, candidateId)).versions;
    expect(latest?.marks).toEqual([
      { scopeLineId: scopeLineIds[0], mark: "not_stated", note: null },
      { scopeLineId: scopeLineIds[1], mark: "not_stated", note: null },
      { scopeLineId: scopeLineIds[2], mark: "excluded", note: null },
      { scopeLineId: added, mark: "not_stated", note: null },
    ]);
  });

  it("takes unit rates alone with no amount, and gives them no annual equivalent", async () => {
    const { associationId, manager, bidRequestId, scopeLineIds, candidateId } = await bidRequest();
    await run(recordBid, manager, {
      associationId,
      bidRequestId,
      candidateId,
      uploadId: await upload(files, associationId, pdf("Rates"), "application/pdf"),
      ...gulfline(scopeLineIds),
      amountCents: null,
      priceBasis: "unit_rates",
    });
    const [latest] = (await bids(associationId, bidRequestId, candidateId)).versions;
    expect(latest).toMatchObject({ amountCents: null, priceBasis: "unit_rates", annualEquivalentCents: null });
  });
});

describe("late and possible duplicate (D-043, D-108)", () => {
  it("records a Bid received after the due date, marked late, and re-reads late when the due date moves", async () => {
    const { associationId, manager, bidRequestId, scopeLineIds, candidateId } = await bidRequest();
    await run(recordBid, manager, {
      associationId,
      bidRequestId,
      candidateId,
      uploadId: await upload(files, associationId, pdf("Late"), "application/pdf"),
      ...gulfline(scopeLineIds),
      receivedOn: "2026-11-16",
    });
    expect((await getBidRequest(database, associationId, bidRequestId, R))?.candidates[0]?.bid?.latest.late).toBe(true);

    await run(editBidRequest, manager, { associationId, bidRequestId, changes: { bidDueOn: "2026-11-20" } });
    expect((await getBidRequest(database, associationId, bidRequestId, R))?.candidates[0]?.bid?.latest.late).toBe(false);
  });

  it("flags a second version received the same day as a possible duplicate, and keeps both", async () => {
    const { associationId, manager, bidRequestId, scopeLineIds, candidateId } = await bidRequest();
    for (const reason of [null, "Entered again from the forwarded e-mail"]) {
      await run(recordBid, manager, {
        associationId,
        bidRequestId,
        candidateId,
        uploadId: await upload(files, associationId, pdf("Same day"), "application/pdf"),
        ...gulfline(scopeLineIds),
        reason,
      });
    }
    const { versions } = await bids(associationId, bidRequestId, candidateId);
    expect(versions.map((v) => [v.version, v.possibleDuplicateOf])).toEqual([
      [2, 1],
      [1, null],
    ]);
    expect((await listAuditEntries(database, associationId)).at(-1)?.detail).toMatchObject({ possibleDuplicateOf: 1 });
  });
});

describe("what recording a Bid refuses", () => {
  it.each<[string, (lines: string[]) => Partial<BidForm>, string]>([
    ["no file on the first version", () => ({ uploadId: "" }), "Attach the original file of Gulfline Grounds LLC's Bid."],
    ["no received date", () => ({ receivedOn: "" }), "The date received is required."],
    ["a received date after today", () => ({ receivedOn: "2026-11-17" }), "The date received can't be after today."],
    ["no channel", () => ({ channel: "" as never }), "Say how the Bid arrived: e-mail, paper or other."],
    [
      "no amount, priced per year",
      () => ({ amountCents: null }),
      "Enter the amount. Only a Bid of unit rates alone may leave it empty.",
    ],
    ["a zero amount", () => ({ amountCents: 0 }), "The amount must be more than $0."],
    ["a term of half a month", () => ({ termMonths: 0.5 }), "The term must be a whole number of months, such as 12."],
    [
      "a general liability expiry with no certificate",
      () => ({ generalLiability: "not_provided" }),
      "A general liability expiry goes with a certificate on file.",
    ],
    [
      "a workers' compensation expiry with no cover",
      () => ({ workersComp: "not_provided", workersCompExpiresOn: "2027-01-01" }),
      "A workers' compensation expiry goes with cover or an exemption on file.",
    ],
    [
      "an extra cost with no amount",
      (lines) => ({ scopeLines: [{ scopeLineId: lines[1]!, mark: "extra_cost", note: " " }] }),
      "Give the extra cost for “Irrigation repairs”, such as “$65 per hour”.",
    ],
    [
      "a note on an excluded line",
      (lines) => ({ scopeLines: [{ scopeLineId: lines[2]!, mark: "excluded", note: "Not offered" }] }),
      "“Annual mulch” is marked excluded, so it takes no note. A note goes with Included or Extra cost.",
    ],
    [
      "a Scope Line from elsewhere",
      () => ({ scopeLines: [{ scopeLineId: "00000000-0000-4000-8000-000000000000", mark: "included" }] }),
      "A Scope Line marked on this Bid is not on the Bid Request. Reload the page.",
    ],
  ])("refuses %s, recording nothing", async (_case, change, message) => {
    const { associationId, manager, bidRequestId, scopeLineIds, candidateId } = await bidRequest();
    await expect(
      run(recordBid, manager, {
        associationId,
        bidRequestId,
        candidateId,
        uploadId: await upload(files, associationId, pdf("Gulfline"), "application/pdf"),
        ...gulfline(scopeLineIds),
        ...change(scopeLineIds),
      }),
    ).rejects.toThrow(new CommandRefused("bid_request.record_bid", message));
    const { candidate, versions } = await bids(associationId, bidRequestId, candidateId);
    expect(versions).toEqual([]);
    expect(candidate.outcome).toBe("awaiting");
  });

  it("refuses a second version without its reason", async () => {
    const { associationId, manager, bidRequestId, scopeLineIds, candidateId } = await bidRequest();
    const form = { associationId, bidRequestId, candidateId, ...gulfline(scopeLineIds) };
    await run(recordBid, manager, { ...form, uploadId: await upload(files, associationId, pdf("v1"), "application/pdf") });
    await expect(run(recordBid, manager, { ...form, reason: "  " })).rejects.toThrow(
      new CommandRefused("bid_request.record_bid", "The reason for version 2 of Gulfline Grounds LLC's Bid is required."),
    );
  });

  it("refuses a file that isn't a PDF, whatever the browser called it", async () => {
    const { associationId, manager, bidRequestId, scopeLineIds, candidateId } = await bidRequest();
    await expect(
      run(recordBid, manager, {
        associationId,
        bidRequestId,
        candidateId,
        uploadId: await upload(files, associationId, JPEG, "application/pdf"),
        ...gulfline(scopeLineIds),
      }),
    ).rejects.toThrow(new CommandRefused("bid_request.record_bid", "Gulfline Grounds LLC's Bid: The file must be a PDF file."));
  });

  it("refuses an upload begun for another Association", async () => {
    const { associationId, manager, bidRequestId, scopeLineIds, candidateId } = await bidRequest();
    const other = await createTestAssociation(run);
    await expect(
      run(recordBid, manager, {
        associationId,
        bidRequestId,
        candidateId,
        uploadId: await upload(files, other.associationId, pdf("Theirs"), "application/pdf"),
        ...gulfline(scopeLineIds),
      }),
    ).rejects.toThrow(
      new CommandRefused("bid_request.record_bid", "Gulfline Grounds LLC's Bid: That upload doesn't belong to this Association."),
    );
  });

  it("refuses a file the virus scanner flags, and keeps nothing", async () => {
    const { associationId, manager, bidRequestId, scopeLineIds, candidateId } = await bidRequest();
    const scanner: FileScanner = { scan: () => Promise.resolve({ verdict: "infected", threat: "Eicar-Test-Signature" }) };
    const scanning = createFileStore(undefined, scanner);
    const runScanning = createCommandRunner({ database, clock, mailer, files: scanning });
    await expect(
      runScanning(recordBid, manager, {
        associationId,
        bidRequestId,
        candidateId,
        uploadId: await upload(scanning, associationId, pdf("Infected"), "application/pdf"),
        ...gulfline(scopeLineIds),
      }),
    ).rejects.toThrow(
      new CommandRefused(
        "bid_request.record_bid",
        "Gulfline Grounds LLC's Bid: The virus check found a problem in this file, so it wasn't kept. Ask the sender for a clean copy.",
      ),
    );
    expect((await bids(associationId, bidRequestId, candidateId)).versions).toEqual([]);
  });

  it("is refused to Mercurius Staff until the Referral side, and to a Manager of another Association", async () => {
    const { associationId, bidRequestId, scopeLineIds, candidateId } = await bidRequest();
    const form = { associationId, bidRequestId, candidateId, uploadId: "", ...gulfline(scopeLineIds) };
    await expect(run(recordBid, STAFF, form)).rejects.toThrow(CommandRefused);
    const other = await createTestAssociation(run);
    const stranger: Actor = await invitedManager({ run, mailer }, other.associationId, "Other Manager");
    await expect(run(recordBid, stranger, form)).rejects.toThrow(
      new CommandRefused("bid_request.record_bid", "Other Manager is not a Manager of this Association."),
    );
  });
});

describe("scope documents (D-042)", () => {
  it("attaches a PDF to the Bid Request through the same upload path", async () => {
    const { associationId, manager, bidRequestId } = await bidRequest();
    const scope = pdf("Landscape maintenance scope of work");
    const { documentId, fileId } = await run(attachScopeDocument, manager, {
      associationId,
      bidRequestId,
      uploadId: await upload(files, associationId, scope, "application/pdf"),
      title: "Landscape maintenance scope of work",
    });
    expect((await getBidRequest(database, associationId, bidRequestId, R))?.scopeDocuments).toEqual([
      { id: documentId, title: "Landscape maintenance scope of work", fileId, attachedAt: R },
    ]);
    const kept = await database.inAssociation(associationId, (tx) => files.read(tx, fileId));
    expect(Buffer.from(kept!.bytes).equals(Buffer.from(scope))).toBe(true);
    expect((await listAuditEntries(database, associationId)).at(-1)).toMatchObject({
      command: "bid_request.attach_scope_document",
      detail: { documentId, title: "Landscape maintenance scope of work", fileId, sha256: sha256(scope) },
    });
  });

  it("refuses a document with no title or no file", async () => {
    const { associationId, manager, bidRequestId } = await bidRequest();
    await expect(
      run(attachScopeDocument, manager, {
        associationId,
        bidRequestId,
        uploadId: await upload(files, associationId, pdf("Scope"), "application/pdf"),
        title: " ",
      }),
    ).rejects.toThrow(new CommandRefused("bid_request.attach_scope_document", "The document's title is required."));
    await expect(
      run(attachScopeDocument, manager, { associationId, bidRequestId, uploadId: "", title: "Scope of work" }),
    ).rejects.toThrow(new CommandRefused("bid_request.attach_scope_document", "Choose the file for Scope of work."));
  });
});
