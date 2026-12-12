import { randomUUID } from "node:crypto";

import { PDFDocument } from "pdf-lib";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { addCalendarDays } from "@/lib/calendar-date";
import { approvedLine, REFERRAL_FEE_LINE } from "@/lib/bid-requests";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listMercuriusActivity } from "@/server/associations/queries";
import { attachScopeDocument, recordBid } from "@/server/bid-requests/bids";
import { closeBidding } from "@/server/bid-requests/closing";
import { addCandidate, openBidRequest } from "@/server/bid-requests/commands";
import { getBidComparison, getBidRequest } from "@/server/bid-requests/queries";
import { recordSelection } from "@/server/bid-requests/selection";
import { produceBoardPacket } from "@/server/board-packets/commands";
import { referralDisclosure } from "@/server/board-packets/packet";
import { localDate } from "@/server/clock/calendar";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { mercuriusStaffEmail } from "@/server/env";
import { createFileStore, MERCURIUS_FILES } from "@/server/files/file-store";
import { listEmailCopies, NOT_SENT_DEMONSTRATION } from "@/server/mail/outbox";
import { MemoryTransport } from "@/server/mail/transport";
import { addAgendaItem, createNotice, publishNotice } from "@/server/notices/commands";
import type { PdfRenderer } from "@/server/pdf/renderer";
import { ALREADY_A_CANDIDATE } from "@/server/referrals/referral-checks";
import { makeReferralRequest } from "@/server/referrals/referral-requests";
import { MERCURIUS_TIME_ZONE } from "@/server/referrals/terms";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { answerNoFit, openReferralRequest } from "@/server/staff-console/referral-requests";
import { makeReferral, referralChecksOfVendor, type ReferralInput } from "@/server/staff-console/referrals";
import { createStaffServices, type SignedInStaff } from "@/server/staff-console/services";
import { addVendor, publishReferralTerms, recordAcceptance, type NewVendor } from "@/server/staff-console/vendors";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 36: staff make a Referral from the queue (D-105 to D-107). The Referral
 * checks refuse a Vendor that isn't active and current, whose licence or
 * insurance has lapsed, or that hasn't accepted the Referral Terms in effect; a
 * Vendor already a Candidate is refused without naming the Candidate it matched
 * (D-106). A Referral is a Candidate the Manager sees as approved and active as
 * of the day, introduced by an e-mail to the Vendor that copies the Manager. The
 * comparison, Bid List and Board Packet carry the fee line (D-030); staff see
 * their own Referrals' status, Bids and outcome, never who won (ADR-0001). The
 * database tests prove the boundary; these drive both sides.
 */

vi.setConfig({ testTimeout: 120_000 });

const database = createDatabase();
const staffDatabase = createStaffConsoleDatabase();
const files = createFileStore();

/**
 * Referral Terms are Mercurius-wide and never deleted, so each run works on a day
 * of its own far ahead: later than any earlier run's, and later than the Vendor
 * records tests' days, which advance at half the rate. Its terms are then the ones
 * in effect on its own days.
 */
const RUN_DAY = new Date(
  Date.UTC(2200, 0, 1) + (Math.floor((Date.now() - Date.UTC(2026, 0, 1)) / 60_000) * 2 + 1) * 86_400_000,
);
const clock = new FakeClock(new Date(RUN_DAY.getTime() + 15 * 3_600_000));
const mailer = new MemoryTransport();
const staffMailer = new MemoryTransport();
const run = createCommandRunner({ database, clock, mailer, files });
const services = createStaffServices({ database: staffDatabase, clock, mailer: staffMailer, files });
const today = () => localDate(clock.now(), MERCURIUS_TIME_ZONE);
const day = (days: number) => addCalendarDays(today(), days);

afterAll(async () => {
  await database.close();
  await staffDatabase.close();
});

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

async function staffMember(name: string): Promise<SignedInStaff> {
  const id = randomUUID();
  const email = `staff-${id.slice(0, 8)}@example.com`;
  await database.outsideAssociation((tx) =>
    sql`select staff.create_fictional_member(${id}::uuid, ${name}, ${email}, ${clock.now()})`.execute(tx),
  );
  return { id, name, email, twoFactorEnabled: true };
}

let morgan: SignedInStaff;
let termsId: string;

beforeAll(async () => {
  morgan = await staffMember("Morgan Staff");
  const { termsId: published } = await publishReferralTerms(services, morgan, {
    label: `Terms ${randomUUID().slice(0, 8)}`,
    effectiveOn: today(),
    rate: "5",
    documentUploadId: await upload(files, MERCURIUS_FILES, pdf("terms"), "application/pdf"),
    documentFileName: "terms.pdf",
  });
  termsId = published;
});

/** A Vendor record, by default having accepted the terms in effect. */
async function vendor(overrides: Partial<NewVendor> = {}, { accepted = true } = {}) {
  const input: NewVendor = {
    marketplaceId: `MP-${randomUUID().slice(0, 8)}`,
    businessName: "Gulf Breeze Grounds",
    contactName: "Ana Ruiz",
    email: "Bids@GulfBreeze.example.com",
    phone: "(239) 555-0110",
    website: "https://gulfbreeze.example.com",
    services: "Landscape maintenance",
    ...overrides,
  };
  const { vendorId } = await addVendor(services, morgan, input);
  if (accepted) {
    await recordAcceptance(services, morgan, vendorId, {
      termsId,
      acceptedOn: today(),
      signerName: input.contactName,
      signerTitle: "Owner",
      method: "signed_copy",
      fileUploadId: await upload(files, MERCURIUS_FILES, pdf("signed"), "application/pdf"),
      fileName: "signed.pdf",
    });
  }
  return { vendorId, ...input };
}

/** What staff confirm and enter when it all checks out. */
const CHECKED: Omit<ReferralInput, "vendorId"> = {
  marketplaceActive: true,
  checklistCurrent: true,
  licenceExpiresOn: "",
  insuranceExpiresOn: "",
};
const checked = (vendorId: string, change: Partial<ReferralInput> = {}): ReferralInput => ({
  ...CHECKED,
  licenceExpiresOn: day(400),
  insuranceExpiresOn: day(300),
  vendorId,
  ...change,
});

/** A launched Association's Open Bid Request, with a Referral Request sharing its scope document. */
async function requested() {
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Manager");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Lakeside Management", firmPhone: "(239) 555-0199" },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez" });
  const { bidRequestId } = await run(openBidRequest, manager, {
    associationId,
    title: "Common-area landscape maintenance",
    scope: "Weekly mowing, irrigation and annual mulch of all common areas.",
    bidDueOn: day(14),
    desiredStartOn: day(60),
    competitiveBidsRequired: "yes",
    scopeLines: ["Mowing, edging, blowing", "Annual mulch"],
  });
  const { documentId } = await run(attachScopeDocument, manager, {
    associationId,
    bidRequestId,
    uploadId: await upload(files, associationId, pdf("scope of work"), "application/pdf"),
    title: "Landscape scope of work",
  });
  const { referralRequestId } = await run(makeReferralRequest, manager, {
    associationId,
    bidRequestId,
    communityZip: "33913",
    sharedDocumentIds: [documentId],
  });
  return { associationId, manager, bidRequestId, referralRequestId };
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(CommandRefused);
  return (error as CommandRefused).message;
}

async function candidatesOn(associationId: string, bidRequestId: string) {
  return (await getBidRequest(database, associationId, bidRequestId, clock.now()))!.candidates;
}

describe("making a Referral", () => {
  it("adds a Candidate the Manager sees as approved and active, and introduces it by e-mail, copying the Manager", async () => {
    const { associationId, manager, bidRequestId, referralRequestId } = await requested();
    const gulfBreeze = await vendor();

    const made = await makeReferral(services, morgan, referralRequestId, checked(gulfBreeze.vendorId));
    expect(made.warnings).toEqual([]);

    // The Manager's side: a Candidate from Mercurius, approved and active as of today, and nothing more.
    const [candidate] = await candidatesOn(associationId, bidRequestId);
    expect(candidate).toMatchObject({
      id: made.candidateId,
      source: "referral",
      businessName: "Gulf Breeze Grounds",
      contactName: "Ana Ruiz",
      // Vendor records keep e-mail addresses lower-cased.
      email: "bids@gulfbreeze.example.com",
      phone: "(239) 555-0110",
      outcome: "awaiting",
      referral: {
        approvedOn: today(),
        marketplaceId: gulfBreeze.marketplaceId,
        website: "https://gulfbreeze.example.com",
        services: "Landscape maintenance",
      },
    });
    expect(approvedLine(candidate!.referral!.approvedOn)).toMatch(
      /^Approved and active on Mercurius Marketplace as of /,
    );
    const side = await getBidRequest(database, associationId, bidRequestId, clock.now());
    expect(side?.candidates).toHaveLength(1);

    // The introduction: to the Vendor, copying the Manager, replies to the Manager (D-107).
    const copies = await listEmailCopies(database, associationId);
    const introduction = copies.find((copy) => copy.kind === "referral_introduction");
    expect(introduction).toMatchObject({
      recipients: ["bids@gulfbreeze.example.com", manager.email],
      subject: "Introduction: Test Lakes, Common-area landscape maintenance",
    });
    expect(introduction?.status).not.toBe(NOT_SENT_DEMONSTRATION);
    expect(introduction?.body).toContain("Weekly mowing, irrigation and annual mulch of all common areas.");
    expect(introduction?.body).toContain("Scope documents: Landscape scope of work. Ask Dana Manager for copies.");
    expect(introduction?.body).toContain("ZIP 33913");
    expect(introduction?.body).toContain(
      `The Manager: Dana Manager, Lakeside Management, (239) 555-0199, ${manager.email}`,
    );
    expect(introduction?.body).toContain(`copying Mercurius at ${mercuriusStaffEmail()}`);
    expect(introduction?.body).not.toMatch(/licensed|insured|vetted/i);

    const [sent] = staffMailer.to("bids@gulfbreeze.example.com").slice(-1);
    expect(sent).toMatchObject({ cc: [manager.email], replyTo: manager.email });

    // The Manager's Mercurius activity names the Referral.
    const activity = await listMercuriusActivity(database, associationId);
    const entry = activity.find((one) => one.command === "referral.make");
    expect(entry?.actor).toMatchObject({ kind: "staff", name: "Morgan Staff" });
    expect(entry?.detail).toMatchObject({
      candidateId: made.candidateId,
      businessName: "Gulf Breeze Grounds",
      marketplaceId: gulfBreeze.marketplaceId,
      approvedOn: today(),
      introducedTo: "bids@gulfbreeze.example.com",
      managerCopied: manager.email,
    });

    // Staff's side: the request is referred, and the check is recorded with the day and the staff name.
    const opened = await openReferralRequest(services, morgan, referralRequestId);
    expect(opened?.status).toBe("referred");
    expect(opened?.referralsMade).toEqual([
      expect.objectContaining({
        candidateId: made.candidateId,
        businessName: "Gulf Breeze Grounds",
        marketplaceId: gulfBreeze.marketplaceId,
        staffName: "Morgan Staff",
        approvedOn: today(),
        status: "awaiting",
        outcome: null,
        firstYearValueCents: null,
        bids: [],
      }),
    ]);
    const [check] = await referralChecksOfVendor(services, gulfBreeze.vendorId);
    expect(check).toMatchObject({
      candidateId: made.candidateId,
      referralRequestId,
      checkedOn: today(),
      staffName: "Morgan Staff",
      licenceExpiresOn: day(400),
      insuranceExpiresOn: day(300),
      warnings: [],
    });

    // Once a Vendor is referred, No Marketplace Vendor fits is no longer the answer.
    expect(await refusal(answerNoFit(services, morgan, referralRequestId, "Nobody near enough."))).toBe(
      "Vendors have already been referred to this Bid Request.",
    );
  });

  it("warns, but refers, when the licence or insurance expires before the desired start", async () => {
    const { referralRequestId } = await requested();
    const { vendorId } = await vendor();
    const { warnings } = await makeReferral(
      services,
      morgan,
      referralRequestId,
      checked(vendorId, { insuranceExpiresOn: day(30) }),
    );
    expect(warnings).toEqual([
      expect.stringMatching(/^The insurance expires on .+, before the desired start on .+\.$/),
    ]);
    const [check] = await referralChecksOfVendor(services, vendorId);
    expect(check?.warnings).toEqual(warnings);
  });

  it.each<[string, (vendorId: string) => ReferralInput, RegExp]>([
    [
      "a lapsed licence",
      (vendorId) => checked(vendorId, { licenceExpiresOn: day(-1) }),
      /^The licence expired on .+, so the Vendor can't be referred\.$/,
    ],
    [
      "lapsed insurance",
      (vendorId) => checked(vendorId, { insuranceExpiresOn: day(-30) }),
      /^The insurance expired on .+, so the Vendor can't be referred\.$/,
    ],
    [
      "Marketplace not confirmed active",
      (vendorId) => checked(vendorId, { marketplaceActive: false }),
      /^Confirm that Marketplace shows the Vendor as active\.$/,
    ],
    [
      "the checklist not confirmed",
      (vendorId) => checked(vendorId, { checklistCurrent: false }),
      /^Confirm that all nine Marketplace checklist items are current\.$/,
    ],
  ])("refuses a Vendor with %s, and adds nothing", async (_, input, message) => {
    const { associationId, bidRequestId, referralRequestId } = await requested();
    const { vendorId } = await vendor();
    expect(await refusal(makeReferral(services, morgan, referralRequestId, input(vendorId)))).toMatch(message);
    expect(await candidatesOn(associationId, bidRequestId)).toEqual([]);
    expect(await referralChecksOfVendor(services, vendorId)).toEqual([]);
    const copies = await listEmailCopies(database, associationId);
    expect(copies.filter((copy) => copy.kind === "referral_introduction")).toEqual([]);
  });

  it("refuses a Vendor that hasn't accepted the Referral Terms in effect", async () => {
    const { associationId, bidRequestId, referralRequestId } = await requested();
    const { vendorId } = await vendor({}, { accepted: false });
    expect(await refusal(makeReferral(services, morgan, referralRequestId, checked(vendorId)))).toMatch(
      /^The Vendor hasn't accepted .+, the Referral Terms in effect\. Record its acceptance first\.$/,
    );
    expect(await candidatesOn(associationId, bidRequestId)).toEqual([]);
  });
});

describe("a Vendor already a Candidate (D-106)", () => {
  it.each<[string, { businessName: string; email?: string; phone?: string }]>([
    ["its business name, written another way", { businessName: "The Gulf-Breeze Grounds, LLC" }],
    ["its e-mail", { businessName: "GB Lawn Services", email: "  bids@gulfbreeze.EXAMPLE.com " }],
    ["its phone", { businessName: "GB Lawn Services", phone: "+1 239.555.0110 ext. 12" }],
  ])("is refused when a Candidate matches %s, naming no Candidate", async (_, manual) => {
    const { associationId, manager, bidRequestId, referralRequestId } = await requested();
    await run(addCandidate, manager, { associationId, bidRequestId, source: "manager", ...manual });
    const { vendorId } = await vendor();

    const message = await refusal(makeReferral(services, morgan, referralRequestId, checked(vendorId)));
    expect(message).toBe(ALREADY_A_CANDIDATE);
    expect(message).not.toContain(manual.businessName);
    expect(await candidatesOn(associationId, bidRequestId)).toHaveLength(1);
    expect(await referralChecksOfVendor(services, vendorId)).toEqual([]);
  });

  it("is refused when the same Vendor is referred twice", async () => {
    const { referralRequestId } = await requested();
    const { vendorId } = await vendor();
    await makeReferral(services, morgan, referralRequestId, checked(vendorId));
    expect(await refusal(makeReferral(services, morgan, referralRequestId, checked(vendorId)))).toBe(
      ALREADY_A_CANDIDATE,
    );
  });

  it("isn't matched by a different business with no e-mail or phone in common", async () => {
    const { associationId, manager, bidRequestId, referralRequestId } = await requested();
    await run(addCandidate, manager, {
      associationId,
      bidRequestId,
      source: "manager",
      businessName: "Gulf Breeze Landscaping",
      email: "office@gulfbreezelandscaping.example.com",
      phone: "(239) 555-0111",
    });
    const { vendorId } = await vendor();
    await makeReferral(services, morgan, referralRequestId, checked(vendorId));
    expect(await candidatesOn(associationId, bidRequestId)).toHaveLength(2);
  });
});

describe("a Manager adding a Vendor already a Candidate (D-243)", () => {
  it.each<[string, Partial<NewVendor>, { businessName: string; email?: string; phone?: string }]>([
    ["its e-mail", {}, { businessName: "GB Lawn Services", email: "bids@gulfbreeze.example.com" }],
    ["its phone, on its digits", { phone: "239.555.0142 ext 2" }, { businessName: "GB Lawn Services", phone: "(239) 555-0142" }],
  ])("is refused when a referred Candidate matches %s, naming it", async (_, referred, manual) => {
    const { associationId, manager, bidRequestId, referralRequestId } = await requested();
    const { vendorId } = await vendor(referred);
    await makeReferral(services, morgan, referralRequestId, checked(vendorId));

    expect(await refusal(run(addCandidate, manager, { associationId, bidRequestId, source: "manager", ...manual }))).toBe(
      "Gulf Breeze Grounds is already a Candidate on this Bid Request.",
    );
    expect(await candidatesOn(associationId, bidRequestId)).toHaveLength(1);
  });

  it("names a Candidate matching by name before one matching by e-mail", async () => {
    const { associationId, manager, bidRequestId, referralRequestId } = await requested();
    const { vendorId } = await vendor();
    await makeReferral(services, morgan, referralRequestId, checked(vendorId));
    await run(addCandidate, manager, { associationId, bidRequestId, source: "manager", businessName: "Caloosa Turf & Tree Co." });

    expect(
      await refusal(
        run(addCandidate, manager, {
          associationId,
          bidRequestId,
          source: "manager",
          businessName: "Caloosa Turf and Tree",
          email: "bids@gulfbreeze.example.com",
        }),
      ),
    ).toBe("Caloosa Turf & Tree Co. is already a Candidate on this Bid Request.");
  });
});

describe("matching keys", () => {
  /** Whether two Vendors' details match, by the database's own rule. */
  async function matches(a: [string, string | null, string | null], b: [string, string | null, string | null]) {
    return database.outsideAssociation(async (tx) => {
      const { rows } = await sql<{ matched: boolean }>`
        select public.vendor_match_keys(${a[0]}, ${a[1]}, ${a[2]}) && public.vendor_match_keys(${b[0]}, ${b[1]}, ${b[2]}) as matched
      `.execute(tx);
      return rows[0]!.matched;
    });
  }

  it.each<[string, [string, string | null, string | null], [string, string | null, string | null], boolean]>([
    ["the same name", ["Gulf Breeze Grounds", null, null], ["Gulf Breeze Grounds", null, null], true],
    ["case and punctuation", ["Gulf Breeze Grounds", null, null], ["GULF-BREEZE GROUNDS.", null, null], true],
    ["a leading The", ["The Palm Crew", null, null], ["Palm Crew", null, null], true],
    ["& for and", ["Turf & Tree", null, null], ["Turf and Tree", null, null], true],
    ["a trailing legal form", ["Caloosa Turf Co.", null, null], ["Caloosa Turf", null, null], true],
    [
      "Inc. against LLC",
      ["Palmetto Edge Landscaping Inc.", null, null],
      ["Palmetto Edge Landscaping, LLC", null, null],
      true,
    ],
    ["a different name", ["Gulf Breeze Grounds", null, null], ["Gulf Breeze Landscaping", null, null], false],
    ["e-mail, case and spaces", ["A", "Bids@Example.com", null], ["B", " bids@example.COM ", null], true],
    ["a different e-mail", ["A", "bids@example.com", null], ["B", "office@example.com", null], false],
    ["phone, formatting", ["A", null, "(239) 555-0110"], ["B", null, "239.555.0110"], true],
    ["phone, a leading 1", ["A", null, "+1 239 555 0110"], ["B", null, "2395550110"], true],
    ["phone, an extension", ["A", null, "239-555-0110 x 4"], ["B", null, "(239) 555-0110"], true],
    ["a different phone", ["A", null, "239-555-0110"], ["B", null, "239-555-0111"], false],
    ["phones too short to compare", ["A", null, "555"], ["B", null, "555"], false],
    ["nothing given", ["", null, null], ["", null, null], false],
  ])("%s", async (_, a, b, expected) => {
    expect(await matches(a, b)).toBe(expected);
  });
});

describe("a referred Candidate through to the Board", () => {
  it("carries the fee line in the comparison, Bid List and Board Packet, and staff see their own outcome only", async () => {
    const { associationId, manager, bidRequestId, referralRequestId } = await requested();
    const palmetto = await vendor({
      businessName: "Palmetto Edge Landscaping",
      email: "bids@palmetto.example.com",
      phone: "(239) 555-0152",
    });
    const sunrise = await vendor({
      businessName: "Sunrise Lawn Pros",
      email: "office@sunrise.example.com",
      phone: "(239) 555-0171",
    });
    const palmettoId = (await makeReferral(services, morgan, referralRequestId, checked(palmetto.vendorId)))
      .candidateId;
    const sunriseId = (await makeReferral(services, morgan, referralRequestId, checked(sunrise.vendorId))).candidateId;
    const { candidateId: caloosaId } = await run(addCandidate, manager, {
      associationId,
      bidRequestId,
      source: "manager",
      businessName: "Caloosa Turf & Tree Co.",
    });
    for (const [candidateId, amountCents] of [
      [palmettoId, 61_000_00],
      [caloosaId, 59_500_00],
    ] as const) {
      await run(recordBid, manager, {
        associationId,
        bidRequestId,
        candidateId,
        uploadId: await upload(files, associationId, pdf(candidateId), "application/pdf"),
        receivedOn: today(),
        channel: "email",
        amountCents,
        priceBasis: "per_year",
        thirtyDayCancellation: "yes",
        generalLiability: "on_file",
        workersComp: "on_file",
        scopeLines: [],
      });
    }

    // The comparison: the line on each referred Candidate, Bid or not, and on no other.
    const { comparison } = (await getBidComparison(database, associationId, bidRequestId, clock.now()))!;
    expect(comparison.vendors.map(({ businessName, referralFee }) => ({ businessName, referralFee }))).toEqual([
      { businessName: "Caloosa Turf & Tree Co.", referralFee: null },
      { businessName: "Palmetto Edge Landscaping", referralFee: REFERRAL_FEE_LINE },
    ]);
    expect(comparison.withoutBids).toEqual([
      expect.objectContaining({ businessName: "Sunrise Lawn Pros", referralFee: REFERRAL_FEE_LINE }),
    ]);

    // Staff see their Referral's Bid, and nothing of Caloosa's.
    const before = await openReferralRequest(services, morgan, referralRequestId);
    expect(before?.referralsMade.find((one) => one.candidateId === palmettoId)).toMatchObject({
      status: "bid_received",
      bids: [{ version: 1, amountCents: 61_000_00, priceBasis: "per_year", receivedOn: today() }],
    });
    expect(JSON.stringify(before)).not.toContain("Caloosa");

    // The Bid List: prepared at close, the line on the referred Bid.
    await run(closeBidding, manager, {
      associationId,
      bidRequestId,
      closedOn: today(),
      authorisingDirector: "Ruth Alvarez",
    });
    const closed = (await getBidRequest(database, associationId, bidRequestId, clock.now()))!;
    expect(closed.bidLists[0]!.entries.map(({ businessName, referred }) => ({ businessName, referred }))).toEqual([
      { businessName: "Caloosa Turf & Tree Co.", referred: false },
      { businessName: "Palmetto Edge Landscaping", referred: true },
    ]);

    // The Board Packet: the disclosure counts both referred Candidates, and the fee line is printed.
    const pages: string[] = [];
    const renderer: PdfRenderer = {
      async render(html) {
        pages.push(html);
        const document = await PDFDocument.create();
        document.addPage();
        return document.save();
      },
    };
    const { noticeId } = await run(createNotice, manager, {
      associationId,
      meetingType: "board_meeting",
      details: {
        meetingDate: day(21),
        startTime: "18:30",
        place: "Clubhouse, 1 Heron Way",
        authorisingDirector: "Ruth Alvarez",
      },
    });
    await run(addAgendaItem, manager, { associationId, noticeId, title: "", kind: "bid_request", bidRequestId });
    await run(publishNotice, manager, { associationId, noticeId });
    await run(produceBoardPacket(renderer), manager, { associationId, noticeId });
    const html = pages.join("\n").replaceAll("&#x27;", "'");
    expect(html).toContain(referralDisclosure(2)!);
    expect(html).toContain(REFERRAL_FEE_LINE);

    // The Board selects Palmetto Edge: staff see it selected, with its value, and Sunrise not selected.
    await run(recordSelection, manager, {
      associationId,
      bidRequestId,
      candidateId: palmettoId,
      meetingOn: today(),
      firstYearValueCents: 60_000_00,
    });
    const after = await openReferralRequest(services, morgan, referralRequestId);
    expect(
      after?.referralsMade.map(({ candidateId, outcome, firstYearValueCents }) => ({
        candidateId,
        outcome,
        firstYearValueCents,
      })),
    ).toEqual(
      expect.arrayContaining([
        { candidateId: palmettoId, outcome: "selected", firstYearValueCents: 60_000_00 },
        { candidateId: sunriseId, outcome: "not_selected", firstYearValueCents: null },
      ]),
    );
    expect(JSON.stringify(after)).not.toContain("Caloosa");
  });

  it("never tells staff who won when it wasn't theirs", async () => {
    const { associationId, manager, bidRequestId, referralRequestId } = await requested();
    const { vendorId } = await vendor();
    const referred = (await makeReferral(services, morgan, referralRequestId, checked(vendorId))).candidateId;
    const { candidateId: winner } = await run(addCandidate, manager, {
      associationId,
      bidRequestId,
      source: "manager",
      businessName: "Big Cypress Grounds",
    });
    await run(recordBid, manager, {
      associationId,
      bidRequestId,
      candidateId: winner,
      uploadId: await upload(files, associationId, pdf("winner"), "application/pdf"),
      receivedOn: today(),
      channel: "email",
      amountCents: 52_000_00,
      priceBasis: "per_year",
      thirtyDayCancellation: "yes",
      generalLiability: "on_file",
      workersComp: "on_file",
      scopeLines: [],
    });
    await run(closeBidding, manager, {
      associationId,
      bidRequestId,
      closedOn: today(),
      authorisingDirector: "Ruth Alvarez",
    });
    await run(recordSelection, manager, {
      associationId,
      bidRequestId,
      candidateId: winner,
      meetingOn: today(),
      firstYearValueCents: 52_000_00,
    });

    const opened = await openReferralRequest(services, morgan, referralRequestId);
    expect(opened?.referralsMade).toEqual([
      expect.objectContaining({ candidateId: referred, outcome: "not_selected", firstYearValueCents: null }),
    ]);
    const shown = JSON.stringify(opened);
    expect(shown).not.toContain("Big Cypress");
    expect(shown).not.toContain(winner);
    expect(shown).not.toContain("5200000");
  });
});
