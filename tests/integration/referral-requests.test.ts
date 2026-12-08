import { randomUUID } from "node:crypto";

import { sql } from "kysely";
import { afterAll, describe, expect, it, vi } from "vitest";

import { listMercuriusActivity } from "@/server/associations/queries";
import { attachScopeDocument } from "@/server/bid-requests/bids";
import { cancelBidRequest, closeBidding } from "@/server/bid-requests/closing";
import { addScopeLine, editBidRequest, openBidRequest } from "@/server/bid-requests/commands";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { mercuriusStaffEmail } from "@/server/env";
import { createFileStore } from "@/server/files/file-store";
import { listEmailCopies, NOT_SENT_DEMONSTRATION } from "@/server/mail/outbox";
import { MemoryTransport } from "@/server/mail/transport";
import { getReferralSide, makeReferralRequest, withdrawReferralRequest } from "@/server/referrals/referral-requests";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import {
  answerNoFit,
  listReferralQueue,
  openReferralRequest,
  openSharedDocument,
} from "@/server/staff-console/referral-requests";
import { createStaffServices, type SignedInStaff } from "@/server/staff-console/services";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 34: the Manager asks Mercurius to refer Vendors to an Open Bid Request
 * and may withdraw it; the request e-mails the shared staff address and joins
 * the Staff Console's queue, where staff see only the D-103 fields, each view
 * logged, and may answer No Marketplace Vendor fits (D-102, D-103, D-109, D-114).
 * The database tests prove the view's boundary; these drive both sides.
 */

vi.setConfig({ testTimeout: 60_000 });

const database = createDatabase();
const staffDatabase = createStaffConsoleDatabase();
// R: Monday 16 November 2026, 2:00 pm EST. Bids are due on Friday 20 November.
const R = new Date("2026-11-16T19:00:00Z");
const clock = new FakeClock(R);
const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock, mailer, files });
const staffServices = createStaffServices({ database: staffDatabase, clock, mailer: new MemoryTransport(), files });

afterAll(async () => {
  await database.close();
  await staffDatabase.close();
});

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

/** A staff member the Staff Console's functions recognise. */
async function staffMember(name = "Sam Staff"): Promise<SignedInStaff> {
  const id = randomUUID();
  const email = `staff-${id.slice(0, 8)}@example.com`;
  await database.outsideAssociation((tx) =>
    sql`select staff.create_fictional_member(${id}::uuid, ${name}, ${email}, ${R})`.execute(tx),
  );
  return { id, name, email, twoFactorEnabled: true };
}

async function bidRequest({ demo = false } = {}) {
  clock.set(R);
  const { associationId } = await createTestAssociation(run, { demo });
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Manager");
  const { bidRequestId } = await run(openBidRequest, manager, {
    associationId,
    title: "Common-area landscape maintenance, 2027",
    scope: "Weekly mowing, irrigation and annual mulch of all common areas.",
    bidDueOn: "2026-11-20",
    desiredStartOn: "2027-01-16",
    incumbentContractEndsOn: "2027-01-15",
    competitiveBidsRequired: "yes",
    scopeLines: ["Mowing, edging, blowing", "Annual mulch"],
  });
  const shared = await run(attachScopeDocument, manager, {
    associationId,
    bidRequestId,
    uploadId: await upload(files, associationId, pdf("scope of work"), "application/pdf"),
    title: "Landscape scope of work",
  });
  const unshared = await run(attachScopeDocument, manager, {
    associationId,
    bidRequestId,
    uploadId: await upload(files, associationId, pdf("site plan"), "application/pdf"),
    title: "Site plan with gate codes",
  });
  return { associationId, manager, bidRequestId, sharedId: shared.documentId, unsharedId: unshared.documentId };
}

async function requested(options: { demo?: boolean } = {}) {
  const made = await bidRequest(options);
  const { referralRequestId } = await run(makeReferralRequest, made.manager, {
    associationId: made.associationId,
    bidRequestId: made.bidRequestId,
    communityZip: "33913",
    sharedDocumentIds: [made.sharedId],
  });
  return { ...made, referralRequestId };
}

describe("making a Referral Request", () => {
  it("is made while Open, sharing only the ticked documents, and e-mails the shared staff address", async () => {
    const { associationId, bidRequestId, referralRequestId } = await requested();

    const side = await getReferralSide(database, associationId, bidRequestId, clock.now());
    expect(side?.referralRequest).toMatchObject({
      id: referralRequestId,
      requestedByName: "Dana Manager",
      communityZip: "33913",
      sharedDocuments: [{ title: "Landscape scope of work" }],
      withdrawal: null,
      response: { kind: "waiting" },
    });

    const copies = await listEmailCopies(database, associationId);
    const alert = copies.find((copy) => copy.kind === "referral_request");
    expect(alert?.recipients).toEqual([mercuriusStaffEmail()]);
    expect(alert?.subject).toBe("Referral Request: Test Lakes Homeowners' Association, Inc., Common-area landscape maintenance, 2027");
    expect(alert?.body).toContain(`/referral-requests/${referralRequestId}`);
    // The e-mail names the request; the scope is only in the Staff Console.
    expect(alert?.body).not.toContain("Weekly mowing");
    expect(alert?.status).not.toBe(NOT_SENT_DEMONSTRATION);
  });

  it("keeps the queue alert unsent on a demo Association", async () => {
    const { associationId } = await requested({ demo: true });
    const alert = (await listEmailCopies(database, associationId)).find((copy) => copy.kind === "referral_request");
    expect(alert?.status).toBe(NOT_SENT_DEMONSTRATION);
  });

  it("is refused unless the Bid Request is Open", async () => {
    const closed = await bidRequest();
    await run(closeBidding, closed.manager, {
      associationId: closed.associationId,
      bidRequestId: closed.bidRequestId,
      closedOn: "2026-11-16",
      authorisingDirector: "Marjorie Keane",
    });
    await expect(
      run(makeReferralRequest, closed.manager, {
        associationId: closed.associationId,
        bidRequestId: closed.bidRequestId,
        communityZip: "33913",
        sharedDocumentIds: [],
      }),
    ).rejects.toThrow(/only while the Bid Request is Open/);

    const cancelled = await bidRequest();
    await run(cancelBidRequest, cancelled.manager, {
      associationId: cancelled.associationId,
      bidRequestId: cancelled.bidRequestId,
      reason: "The Board chose to defer the work.",
    });
    await expect(
      run(makeReferralRequest, cancelled.manager, {
        associationId: cancelled.associationId,
        bidRequestId: cancelled.bidRequestId,
        communityZip: "33913",
        sharedDocumentIds: [],
      }),
    ).rejects.toThrow(/only while the Bid Request is Open/);
  });

  it("is made once per Bid Request, with a five-digit ZIP and only its own documents", async () => {
    const { associationId, manager, bidRequestId } = await requested();
    await expect(
      run(makeReferralRequest, manager, { associationId, bidRequestId, communityZip: "33913", sharedDocumentIds: [] }),
    ).rejects.toThrow("Mercurius has already been asked to refer Vendors to this Bid Request.");

    const other = await bidRequest();
    const attempt = (communityZip: string, sharedDocumentIds: string[]) =>
      run(makeReferralRequest, other.manager, {
        associationId: other.associationId,
        bidRequestId: other.bidRequestId,
        communityZip,
        sharedDocumentIds,
      });
    await expect(attempt("", [])).rejects.toThrow("The community's ZIP is required.");
    await expect(attempt("3391", [])).rejects.toThrow("five digits");
    await expect(attempt("33913", [randomUUID()])).rejects.toThrow("That scope document is not on this Bid Request.");
  });
});

describe("the Staff Console's queue", () => {
  it("lists the request and opens it with only the D-103 fields, logging each view", async () => {
    const { associationId, referralRequestId, sharedId } = await requested();
    const staff = await staffMember();

    const queued = (await listReferralQueue(staffServices)).find((request) => request.id === referralRequestId);
    expect(queued).toMatchObject({ title: "Common-area landscape maintenance, 2027", status: "waiting", state: "open" });

    const opened = await openReferralRequest(staffServices, staff, referralRequestId);
    expect(opened).toMatchObject({
      associationName: "Test Lakes Homeowners' Association, Inc.",
      title: "Common-area landscape maintenance, 2027",
      scope: "Weekly mowing, irrigation and annual mulch of all common areas.",
      scopeLines: ["Mowing, edging, blowing", "Annual mulch"],
      bidDueOn: "2026-11-20",
      desiredStartOn: "2027-01-16",
      county: "Lee",
      communityZip: "33913",
      state: "open",
      closedOut: false,
      documents: [{ id: sharedId, title: "Landscape scope of work", contentType: "application/pdf" }],
    });
    // Never the Incumbent's contract end or the competitive Bids answer.
    expect(JSON.stringify(opened)).not.toContain("2027-01-15");

    const activity = await listMercuriusActivity(database, associationId);
    expect(activity[0]).toMatchObject({
      command: "referral_request.view",
      actor: { kind: "staff", name: "Sam Staff" },
      detail: { referralRequestId, title: "Common-area landscape maintenance, 2027" },
    });
  });

  it("opens a shared scope document, logged, and never one left unshared", async () => {
    const { associationId, referralRequestId, sharedId, unsharedId } = await requested();
    const staff = await staffMember();

    const shared = await openSharedDocument(staffServices, staff, referralRequestId, sharedId);
    expect(new TextDecoder().decode(shared!.bytes)).toContain("scope of work");
    expect((await listMercuriusActivity(database, associationId))[0]).toMatchObject({
      command: "referral_request.open_document",
      detail: { documentTitle: "Landscape scope of work" },
    });

    expect(await openSharedDocument(staffServices, staff, referralRequestId, unsharedId)).toBeNull();
  });

  it("shows nothing of a Bid Request with no Referral Request", async () => {
    const { associationId, bidRequestId } = await bidRequest();
    const staff = await staffMember();
    const queue = await listReferralQueue(staffServices);
    expect(queue.some((request) => request.associationId === associationId)).toBe(false);
    expect(await openReferralRequest(staffServices, staff, bidRequestId)).toBeNull();
  });

  it("keeps only what identifies the request once the Bid Request is Cancelled", async () => {
    const { associationId, manager, bidRequestId, referralRequestId, sharedId } = await requested();
    await run(cancelBidRequest, manager, { associationId, bidRequestId, reason: "The Board chose to defer the work." });
    const staff = await staffMember();

    const opened = await openReferralRequest(staffServices, staff, referralRequestId);
    expect(opened).toMatchObject({
      title: "Common-area landscape maintenance, 2027",
      state: "cancelled",
      closedOut: true,
      scope: null,
      bidDueOn: null,
      county: null,
      communityZip: null,
      scopeLines: [],
      documents: [],
    });
    expect(await openSharedDocument(staffServices, staff, referralRequestId, sharedId)).toBeNull();
  });
});

describe("No Marketplace Vendor fits", () => {
  it("is staff's answer, with its reason, which the Manager sees on the Bid Request", async () => {
    const { associationId, bidRequestId, referralRequestId } = await requested();
    const staff = await staffMember("Riley Staff");

    clock.set(new Date("2026-11-18T15:00:00Z"));
    await answerNoFit(staffServices, staff, referralRequestId, "No Marketplace landscaper serves 33913 yet.");

    const side = await getReferralSide(database, associationId, bidRequestId, clock.now());
    expect(side?.referralRequest?.response).toEqual({
      kind: "no_fit",
      answeredAt: new Date("2026-11-18T15:00:00Z"),
      reason: "No Marketplace landscaper serves 33913 yet.",
    });
    expect((await listMercuriusActivity(database, associationId))[0]).toMatchObject({
      command: "referral_request.no_fit",
      actor: { name: "Riley Staff" },
      detail: { reason: "No Marketplace landscaper serves 33913 yet." },
    });
    // Still answered after the due date: nothing says Mercurius hasn't responded.
    const late = await getReferralSide(database, associationId, bidRequestId, new Date("2026-11-23T15:00:00Z"));
    expect(late?.referralRequest?.response.kind).toBe("no_fit");

    await expect(answerNoFit(staffServices, staff, referralRequestId, "")).rejects.toThrow(
      "This Referral Request is already answered.",
    );
  });

  it("may be given with no reason", async () => {
    const { associationId, bidRequestId, referralRequestId } = await requested();
    await answerNoFit(staffServices, await staffMember(), referralRequestId, "  ");
    const side = await getReferralSide(database, associationId, bidRequestId, clock.now());
    expect(side?.referralRequest?.response).toMatchObject({ kind: "no_fit", reason: null });
  });

  it("is refused once the Bid Request is past Open", async () => {
    const { associationId, manager, bidRequestId, referralRequestId } = await requested();
    await run(closeBidding, manager, { associationId, bidRequestId, closedOn: "2026-11-16", authorisingDirector: "Marjorie Keane" });
    await expect(answerNoFit(staffServices, await staffMember(), referralRequestId, "")).rejects.toThrow(
      "The Bid Request is no longer Open.",
    );
  });
});

describe("Mercurius has not responded", () => {
  it("appears only after the bid due date, with neither a Referral nor a no-fit answer", async () => {
    const { associationId, bidRequestId } = await requested();

    // Friday 20 November, the due date, late evening in Florida: still waiting.
    clock.set(new Date("2026-11-21T04:30:00Z"));
    let side = await getReferralSide(database, associationId, bidRequestId, clock.now());
    expect(side?.referralRequest?.response.kind).toBe("waiting");

    // Saturday 21 November in Florida: the due date has passed.
    clock.set(new Date("2026-11-21T05:30:00Z"));
    side = await getReferralSide(database, associationId, bidRequestId, clock.now());
    expect(side?.referralRequest?.response.kind).toBe("not_responded");
  });
});

describe("withdrawing a Referral Request", () => {
  it("needs a reason, e-mails the staff address and keeps the scope as last shared", async () => {
    const { associationId, manager, bidRequestId, referralRequestId } = await requested();
    await expect(run(withdrawReferralRequest, manager, { associationId, bidRequestId, reason: " " })).rejects.toThrow(
      "The reason for withdrawing is required.",
    );

    await run(withdrawReferralRequest, manager, { associationId, bidRequestId, reason: "The Board asked for local firms only." });
    // Edits after the withdrawal stay with the Association.
    await run(editBidRequest, manager, {
      associationId,
      bidRequestId,
      changes: { scope: "Mowing only, with gate code 4410.", bidDueOn: "2026-11-30" },
    });
    await run(addScopeLine, manager, { associationId, bidRequestId, description: "Gate code 4410 for access" });

    const side = await getReferralSide(database, associationId, bidRequestId, clock.now());
    expect(side?.referralRequest).toMatchObject({
      withdrawal: { withdrawnByName: "Dana Manager", reason: "The Board asked for local firms only." },
      response: { kind: "withdrawn" },
    });
    const alert = (await listEmailCopies(database, associationId)).find(
      (copy) => copy.kind === "referral_request_withdrawn",
    );
    expect(alert?.recipients).toEqual([mercuriusStaffEmail()]);
    expect(alert?.body).toContain("The Board asked for local firms only.");

    const staff = await staffMember();
    const opened = await openReferralRequest(staffServices, staff, referralRequestId);
    expect(opened).toMatchObject({
      status: "withdrawn",
      scope: "Weekly mowing, irrigation and annual mulch of all common areas.",
      bidDueOn: "2026-11-20",
      scopeLines: ["Mowing, edging, blowing", "Annual mulch"],
      withdrawal: { reason: "The Board asked for local firms only." },
    });
    expect(JSON.stringify(opened)).not.toContain("4410");

    await expect(answerNoFit(staffServices, staff, referralRequestId, "")).rejects.toThrow(
      "The Manager withdrew this Referral Request.",
    );
  });

  it("is made once, and no new Referral Request follows it", async () => {
    const { associationId, manager, bidRequestId } = await requested();
    await run(withdrawReferralRequest, manager, { associationId, bidRequestId, reason: "Not needed." });
    await expect(run(withdrawReferralRequest, manager, { associationId, bidRequestId, reason: "Again." })).rejects.toThrow(
      "This Referral Request is already withdrawn.",
    );
    await expect(
      run(makeReferralRequest, manager, { associationId, bidRequestId, communityZip: "33913", sharedDocumentIds: [] }),
    ).rejects.toThrow(/was withdrawn, so no new one can be made/);
  });

  it("is refused when no Referral Request was made", async () => {
    const { associationId, manager, bidRequestId } = await bidRequest();
    await expect(run(withdrawReferralRequest, manager, { associationId, bidRequestId, reason: "Not needed." })).rejects.toThrow(
      CommandRefused,
    );
  });
});
