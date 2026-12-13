import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";

import { listAssociationDocuments } from "@/server/association-documents/queries";
import { REFERRAL_FEE_LINE } from "@/lib/bid-requests";
import { describeMercuriusActivity } from "@/lib/mercurius-activity";
import { getAssociationRecord, listAuditEntries, listMercuriusActivity } from "@/server/associations/queries";
import { ownerAssociationDocuments, type OwnerDocument } from "@/server/owner-area/association-documents";
import { ownerContracts } from "@/server/owner-area/contracts";
import { listContracts } from "@/server/contracts/queries";
import { getReferralSide } from "@/server/referrals/referral-requests";
import { getBidComparison, getBidRequest, getCandidateBids, listBidRequests } from "@/server/bid-requests/queries";
import { FakeClock } from "@/server/clock/clock";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { produceBoardPacket } from "@/server/board-packets/commands";
import { createCommandRunner } from "@/server/commands/command";
import { publishNotice } from "@/server/notices/commands";
import { chromiumRenderer, type PdfRenderer } from "@/server/pdf/renderer";
import { getDutyChecklist, getNotice, listNotices, workingDeadline } from "@/server/notices/queries";
import { arrangeNotices, loadPublicNotices, loadPublicPhoto, loadPublicSite } from "@/server/site/public-site";
import { managedAssociations } from "@/server/people/invitations";
import { getRoster, getRosterOwner } from "@/server/roster/queries";
import { listEmailCopies, NOT_SENT_DEMONSTRATION } from "@/server/mail/outbox";
import { listAccessRequests, viewAccessRequest } from "@/server/owner-area/access-requests";
import {
  fictionalEmail,
  HERON_REACH_DIRECTORS,
  HERON_REACH_ZIP,
  PAT_ALVAREZ,
  PAT_ALVAREZ_EMAIL,
  SANDPIPER_HOLDINGS,
  TWO_PARCEL_OWNERS,
} from "@/seed/heron-reach-roster";
import { ownerAreaAccess } from "@/server/owner-area/access";
import { ownerAreaVisitor, signInToOwnerArea } from "@/server/owner-area/sign-in";
import { withCookies } from "@/server/people/accept";
import { requestPasswordReset, resetPassword, signIn } from "@/server/people/sign-in";
import {
  DANA_GULFLINE_NOTE,
  DANA_PALMETTO_NOTE,
  DANA_WHITFIELD,
  DANA_WHITFIELD_EMAIL,
  GULFLINE_BID_FILE,
  HERON_REACH,
  heronReachAccessRequests,
  HERON_REACH_SUSPENSION_REASON,
  LANDSCAPE_BID_REQUEST,
  LANDSCAPE_SCOPE_DOCUMENT,
  MARJORIE_KEANE,
  MORGAN_REYES,
  PALMETTO_BID_V2,
  MORGAN_REYES_EMAIL,
  PAST_ANNUAL_MEETING_AGENDA,
  PAST_BOARD_MEETING_CORRECTED_PLACE,
  HERON_REACH_TIME_ZONE,
  relativeToR,
  seedHeronReach,
} from "@/seed/heron-reach";
import { localDate } from "@/server/clock/calendar";
import { MemoryTransport } from "@/server/mail/transport";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { createStaffServices, signInStaff } from "@/server/staff-console/services";
import { listStaffMembers } from "@/server/staff-console/staff-members";
import { openReferralBidFile, openReferralRequest } from "@/server/staff-console/referral-requests";
import { getVendor, listReferralTerms, listVendors } from "@/server/staff-console/vendors";
import { PASSWORD, testServices, uniqueEmail, uniqueSubdomain } from "./support";

const database = createDatabase();
afterAll(() => database.close());

// R pinned: 16 November 2026, 14:00 US Eastern (EST, so 19:00Z).
const R = new Date("2026-11-16T19:00:00Z");
/** R shifted by whole days, as a date on the demo's (and Mercurius's) US Eastern calendar. */
const calendarDayFromR = (days: number) => localDate(relativeToR(R, days), HERON_REACH_TIME_ZONE);

// The seed runs dozens of commands, more as later tickets extend it.
describe("Heron Reach seed", { timeout: 60_000 }, () => {
  it("creates and launches the D-153 Association through the app's commands", async () => {
    // A further demo copy takes its own subdomain (D-150); the canonical one is
    // covered on a fresh database by the end-to-end tests.
    const subdomain = uniqueSubdomain("heronreach");
    const { associationId } = await seedHeronReach({ database, clock: new FakeClock(R), resetMoment: R, subdomain });

    expect(await getAssociationRecord(database, associationId)).toMatchObject({
      legalName: "Heron Reach Homeowners' Association, Inc.",
      displayName: "Heron Reach",
      county: "Lee",
      timeZone: "America/New_York",
      fiscalYearStartMonth: 1,
      governingChapter: "720",
      declaredParcelCount: 120,
      containsTimeshareUnits: false,
      budgets: [
        { fiscalYear: 2026, amountCents: 412_000_00 },
        { fiscalYear: 2025, amountCents: 398_500_00 },
      ],
      firmName: "Bayline Community Management",
      firmEmail: "office@bayline.example.com",
      membersMeetingNoticeDays: 14,
      membersMeetingBylawsOwnRule: false,
      boardMeetingBylawsOwnRule: false,
      websiteNoticeRuleAdoptedOn: null,
      financialReportBylawsDate: null,
      longerRetentionYears: null,
      homepageDescription: HERON_REACH.homepageDescription,
      homepagePhoto: { altText: HERON_REACH.homepagePhoto.altText },
      subdomain,
      demo: true,
      siteStatus: "live",
      previousWebsite: "none",
    });

    const audit = (await listAuditEntries(database, associationId)).filter(
      (e) => !e.command.startsWith("notice.") && !e.command.startsWith("bid_request.") && !e.command.startsWith("owner_area.") &&
        !e.command.startsWith("access_request.") && !e.command.startsWith("association_document.") &&
        !e.command.startsWith("director_entry.") && !e.command.startsWith("copy_or_notice.") &&
        !e.command.startsWith("retention_rules.") && !e.command.startsWith("contract.") &&
        !e.command.startsWith("notice_duty.") && !e.command.startsWith("referral_request.") &&
        !e.command.startsWith("referral."),
    );
    expect(audit.map((e) => [e.command, e.actor.name, e.occurredAt.toISOString()])).toEqual([
      // R−120, R−119 and R−90 at 14:00 Eastern, which is EDT (18:00Z) before 1 November.
      ["association.create", MORGAN_REYES.name, "2026-07-19T18:00:00.000Z"],
      ["demo.add_fictional_manager", MORGAN_REYES.name, "2026-07-19T18:00:00.000Z"],
      ["association.edit_record", DANA_WHITFIELD.name, "2026-07-20T18:00:00.000Z"],
      ["association.set_homepage_photo", DANA_WHITFIELD.name, "2026-07-20T18:00:00.000Z"],
      ["association.record_budget", DANA_WHITFIELD.name, "2026-07-20T18:00:00.000Z"],
      ["association.record_budget", DANA_WHITFIELD.name, "2026-07-20T18:00:00.000Z"],
      ["roster.apply_upload", DANA_WHITFIELD.name, "2026-07-20T18:00:00.000Z"],
      // The seed checks the launch checklist is complete before it launches (D-153).
      ["association.tick_launch_contracts", DANA_WHITFIELD.name, "2026-08-18T18:00:00.000Z"],
      ["association.launch", DANA_WHITFIELD.name, "2026-08-18T18:00:00.000Z"],
    ]);
    expect(audit.at(-1)?.detail).toEqual({ authorisingDirector: "Marjorie Keane", previousWebsite: "none" });

    // The homepage's two-sentence description and photo, set through the Manager's commands.
    const site = await loadPublicSite(database, subdomain);
    expect(site).toMatchObject({
      displayName: "Heron Reach",
      description: HERON_REACH.homepageDescription,
      photo: { altText: HERON_REACH.homepagePhoto.altText },
      demo: true,
    });
    const photo = await loadPublicPhoto(database, createFileStore(), subdomain, site!.photo!.fileId);
    expect(photo?.file.contentType).toBe("image/jpeg");
    const description = audit.find((e) => e.command === "association.edit_record")?.detail as {
      changes: { homepageDescription: { to: string } };
    };
    expect(description.changes.homepageDescription.to).toBe(HERON_REACH.homepageDescription);
  });

  it("loads the 120-Parcel Roster as Dana's CSV upload, matching the declared count (D-153)", async () => {
    const subdomain = uniqueSubdomain("heronreach");
    const { associationId } = await seedHeronReach({ database, clock: new FakeClock(R), resetMoment: R, subdomain });

    const roster = await getRoster(database, associationId);
    expect(roster.parcels).toHaveLength(120);
    expect((await getAssociationRecord(database, associationId))?.rosterParcelCount).toBe(HERON_REACH.declaredParcelCount);

    // Fictional streets with a real Fort Myers ZIP, and Lee-format IDs in fictional section 99.
    for (const parcel of roster.parcels) {
      expect(parcel.propertyAddress).toMatch(
        new RegExp(`^\\d+ (Heron Reach Boulevard|Egret Run|Spoonbill Court|Ibis Lane|Wood Stork Way|Anhinga Circle), Fort Myers, FL ${HERON_REACH_ZIP}$`),
      );
      expect(parcel.parcelId).toMatch(/^99-46-24-01-\d{5}\.\d{4}$/);
    }
    expect(new Set(roster.parcels.map((p) => p.propertyAddress)).size).toBe(120);

    // About 10 joint ownerships, 2 owners of two Parcels, 1 LLC with a named person.
    expect(roster.parcels.filter((p) => p.owners.length === 2)).toHaveLength(10);
    const parcelsByOwner = new Map<string, number>();
    for (const parcel of roster.parcels) {
      for (const owner of parcel.owners) parcelsByOwner.set(owner.name, (parcelsByOwner.get(owner.name) ?? 0) + 1);
    }
    expect([...parcelsByOwner].filter(([, count]) => count === 2).map(([name]) => name).sort()).toEqual(
      [...TWO_PARCEL_OWNERS].sort(),
    );
    expect(roster.ownerCount).toBe(128);
    const llc = roster.owners.find((o) => o.name === SANDPIPER_HOLDINGS.name)!;
    expect((await getRosterOwner(database, associationId, llc.id))?.representatives).toMatchObject([
      { name: "Daniel Price", basis: "Managing member" },
    ]);

    // The directors and Pat Alvarez each own a Parcel.
    for (const name of [...HERON_REACH_DIRECTORS, PAT_ALVAREZ]) expect(parcelsByOwner.get(name)).toBe(1);

    // About 40% of owners consented to e-mail notice on a signed form (D-061), Pat among them.
    const consents = await database.inAssociation(associationId, (tx) =>
      tx
        .selectFrom("rosterOwner")
        .select(["name", "noticeEmail", "emailConsentedOn", "emailConsentSource"])
        .where("associationId", "=", associationId)
        .where("noticeEmail", "is not", null)
        .execute(),
    );
    expect(consents.length / roster.ownerCount).toBeGreaterThan(0.38);
    expect(consents.length / roster.ownerCount).toBeLessThan(0.42);
    for (const consent of consents) {
      expect(consent.noticeEmail).toMatch(/^[a-z.]+@example\.com$/);
      expect(consent.emailConsentedOn! <= "2026-07-20").toBe(true);
      expect(consent.emailConsentSource).toMatch(/^Signed consent form, /);
    }
    expect(consents.map((c) => c.name)).toContain(PAT_ALVAREZ);

    // Every reset is identical: a second seed gives the same Roster.
    const again = await seedHeronReach({
      database,
      clock: new FakeClock(R),
      resetMoment: R,
      subdomain: uniqueSubdomain("heronreach"),
    });
    const strip = (r: typeof roster) => r.parcels.map((p) => [p.parcelId, p.propertyAddress, p.owners.map((o) => o.name)]);
    expect(strip(await getRoster(database, again.associationId))).toEqual(strip(roster));
  });

  it("publishes and corrects the past Board Meeting and drafts the next one at R+7 (D-155)", async () => {
    const subdomain = uniqueSubdomain("heronreach");
    const { associationId } = await seedHeronReach({ database, clock: new FakeClock(R), resetMoment: R, subdomain });

    const notices = await listNotices(database, associationId);
    expect(notices.map((n) => [n.meetingDate, n.startTime, n.place, n.published?.publishedAt.toISOString() ?? null])).toEqual([
      // R+7: Monday 23 November 2026, a draft.
      ["2026-11-23", "18:30", "Heron Reach Clubhouse, 4410 Egret Run", null],
      // R−35, held on Monday 12 October; published at R−40 and corrected at R−38, 2:00 pm EDT.
      ["2026-10-12", "18:30", "Heron Reach Clubhouse, Card Room, 4410 Egret Run", "2026-10-09T18:00:00.000Z"],
      // R−70, the annual Members' Meeting on Monday 7 September; published at R−89.
      ["2026-09-07", "19:00", "Heron Reach Clubhouse, 4410 Egret Run", "2026-08-19T18:00:00.000Z"],
    ]);

    const [draft, past] = notices;
    const next = await getNotice(database, associationId, draft!.id);
    expect(next?.authorisingDirector).toBe(MARJORIE_KEANE);
    expect(next?.agenda.map((item) => item.title)).toEqual([
      "Call to order",
      "Approval of the minutes of the October 12, 2026 Board Meeting",
      "Monthly financial statement",
      "Consider Bids for Common-area landscape maintenance, 2027 and make a Selection",
      "Lake and wetland maintenance contract: renewal discussion",
      "Owner comments",
      "Adjournment",
    ]);
    // Item 4 is the landscape Bid Request (D-076); the draft minutes and the
    // financial statement go in the Board Packet only (D-080).
    expect(next?.agenda[3]).toMatchObject({ kind: "bid_request", bidRequest: { state: "open" } });
    expect(
      next?.agenda.flatMap((item) =>
        item.documents.map((d) => [item.position, d.title, d.posted, d.inBoardPacket, d.accessibilityWarning]),
      ),
    ).toEqual([
      [2, "Draft minutes of the October 12, 2026 Board Meeting", false, true, null],
      [3, "Financial statement for October 2026", false, true, null],
    ]);
    // The calculated deadline is R+5 at 6:30 pm: Saturday 21 November, 6:30 pm EST.
    expect(workingDeadline(next!, R)).toEqual({
      period: "48 hours",
      websiteDeadline: new Date("2026-11-21T23:30:00.000Z"),
      late: false,
      lateWarning: false,
      noticedEarlier: false,
      setBy: [],
      deliveryDeadline: null,
      mayNeedFourteenDays: false,
    });

    // Published at R−40, then corrected for a room change at R−38, both on time.
    expect(past?.firstPublishedAt).toEqual(new Date("2026-10-07T18:00:00.000Z"));
    expect(past?.published).toMatchObject({
      version: 2,
      publisher: { name: DANA_WHITFIELD.name },
      authorisingDirector: MARJORIE_KEANE,
      websiteDeadline: new Date("2026-10-10T22:30:00.000Z"),
      late: false,
    });
    const corrected = await getNotice(database, associationId, past!.id);
    expect(corrected?.versions.map((v) => [v.version, v.content.place, v.late])).toEqual([
      [1, "Heron Reach Clubhouse, 4410 Egret Run", false],
      [2, PAST_BOARD_MEETING_CORRECTED_PLACE, false],
    ]);

    // On the Notices Page at R, the past meetings are under Past notices, the Board
    // Meeting corrected with its earlier version; nothing is upcoming yet.
    const arranged = arrangeNotices(await loadPublicNotices(database, associationId), R, "America/New_York");
    expect(arranged.upcoming).toEqual([]);
    expect(
      arranged.past.map((n) => [n.meetingDate, n.agenda.length, n.place, n.publishedAt, n.firstPublishedAt]),
    ).toEqual([
      [
        "2026-10-12",
        6,
        PAST_BOARD_MEETING_CORRECTED_PLACE,
        new Date("2026-10-09T18:00:00.000Z"),
        new Date("2026-10-07T18:00:00.000Z"),
      ],
      [
        "2026-09-07",
        8,
        "Heron Reach Clubhouse, 4410 Egret Run",
        new Date("2026-08-19T18:00:00.000Z"),
        new Date("2026-08-19T18:00:00.000Z"),
      ],
    ]);
    expect(arranged.past[0]?.previousVersions.map((v) => [v.version, v.place, v.publishedAt])).toEqual([
      [1, "Heron Reach Clubhouse, 4410 Egret Run", new Date("2026-10-07T18:00:00.000Z")],
    ]);
  });

  it("publishes the annual Members' Meeting at R−89, held at R−70, with its affidavit uploaded (D-155, L-15)", async () => {
    const subdomain = uniqueSubdomain("heronreach");
    const { associationId } = await seedHeronReach({ database, clock: new FakeClock(R), resetMoment: R, subdomain });

    const summary = (await listNotices(database, associationId)).find((n) => n.meetingType === "members_meeting")!;
    const annual = (await getNotice(database, associationId, summary.id))!;
    expect(annual).toMatchObject({
      meetingKind: "annual",
      meetingDate: "2026-09-07",
      startTime: "19:00",
      authorisingDirector: MARJORIE_KEANE,
      purposes: null,
      withdrawal: null,
    });
    expect(annual.agenda.map((item) => item.title)).toEqual(PAST_ANNUAL_MEETING_AGENDA.map((item) => item.title));
    // Published at R−89, 2:00 pm EDT: 19 days ahead, on time against 14 days
    // before 7:00 pm EDT on 7 September (24 August, 23:00Z).
    expect(annual.versions).toHaveLength(1);
    expect(annual.published).toMatchObject({
      version: 1,
      publishedAt: new Date("2026-08-19T18:00:00.000Z"),
      publisher: { name: DANA_WHITFIELD.name },
      authorisingDirector: MARJORIE_KEANE,
      websiteDeadline: new Date("2026-08-24T23:00:00.000Z"),
      late: false,
    });
    // The bylaws' 14 days put the delivery deadline at the website's.
    expect(workingDeadline(annual, annual.published!.publishedAt).deliveryDeadline).toEqual(
      new Date("2026-08-24T23:00:00.000Z"),
    );

    // The affidavit of mailing, uploaded at R−86 and kept in the Workspace only.
    expect(annual.membersMeetingBylawsOwnRule).toBe(false);
    expect(annual.affidavits.map((a) => [a.version, a.fileName, a.uploader.name, a.uploadedAt.toISOString()])).toEqual([
      [1, "Affidavit of mailing - annual meeting.pdf", DANA_WHITFIELD.name, "2026-08-22T18:00:00.000Z"],
    ]);
    const files = createFileStore();
    const stored = await database.inAssociation(associationId, (tx) => files.read(tx, annual.affidavits[0]!.fileId));
    expect(stored?.file.contentType).toBe("application/pdf");

    // On the Notices Page as the Annual Members' Meeting, with no affidavit anywhere.
    const shown = (await loadPublicNotices(database, associationId)).find((n) => n.noticeId === annual.id)!;
    expect(shown).toMatchObject({ meetingType: "members_meeting", meetingKind: "annual", meetingDate: "2026-09-07" });
    expect(JSON.stringify(shown)).not.toContain(annual.affidavits[0]!.fileId);
  });

  it("ticks every notice duty on the past Notices, and the draft has none yet (D-079)", async () => {
    const subdomain = uniqueSubdomain("heronreach");
    const { associationId } = await seedHeronReach({ database, clock: new FakeClock(R), resetMoment: R, subdomain });

    const [draft, pastBoard, pastAnnual] = await listNotices(database, associationId);
    expect(await getDutyChecklist(database, associationId, draft!.id, R)).toBeNull();

    // The Board Meeting: posted at the clubhouse the day it was corrected, R−38 (L-5).
    const board = (await getDutyChecklist(database, associationId, pastBoard!.id, R))!;
    expect(board.lines.map(({ duty, status }) => [duty, status])).toEqual([
      [
        "board_posting",
        {
          outcome: "done",
          doneOn: "2026-10-09",
          recordedAt: new Date("2026-10-09T18:00:00.000Z"),
          recordedBy: DANA_WHITFIELD.name,
          noticeVersion: 2,
        },
      ],
    ]);

    // The annual Members' Meeting: mailed and its affidavit uploaded at R−86 (L-14, L-15).
    const annual = (await getDutyChecklist(database, associationId, pastAnnual!.id, R))!;
    expect(annual.lines.map(({ duty, status }) => [duty, status])).toEqual([
      [
        "actual_notice",
        {
          outcome: "done",
          doneOn: "2026-08-22",
          recordedAt: new Date("2026-08-22T18:00:00.000Z"),
          recordedBy: DANA_WHITFIELD.name,
          noticeVersion: 1,
        },
      ],
      ["affidavit", { outcome: "uploaded", uploadedAt: new Date("2026-08-22T18:00:00.000Z") }],
    ]);
  });

  it("has Dana open the landscape Bid Request at R−30 with its Scope Lines and her Candidates (D-155)", async () => {
    const subdomain = uniqueSubdomain("heronreach");
    const { associationId } = await seedHeronReach({ database, clock: new FakeClock(R), resetMoment: R, subdomain });

    const [summary, ...others] = await listBidRequests(database, associationId);
    expect(others).toEqual([]);
    const landscape = await getBidRequest(database, associationId, summary!.id, R);
    expect(landscape).toMatchObject({
      state: "open",
      // R−30: Saturday 17 October 2026, 2:00 pm EDT.
      createdAt: new Date("2026-10-17T18:00:00.000Z"),
      // Named for the year of R+61, when the new contract is wanted.
      title: "Common-area landscape maintenance, 2027",
      scope: LANDSCAPE_BID_REQUEST.scope,
      bidDueOn: "2026-11-15", // R−1
      desiredStartOn: "2027-01-16", // R+61
      incumbentContractEndsOn: "2027-01-15", // R+60, when Gulfline's Contract ends
      competitiveBidsRequired: "yes",
      // 10% of the 2026 budget, $412,000.
      competitiveBids: {
        fiscalYear: 2026,
        governingChapter: "720",
        percent: 10,
        budgetCents: 412_000_00,
        thresholdCents: 41_200_00,
      },
    });
    expect(landscape?.scopeLines.map((line) => line.description)).toEqual([
      "Mowing, edging, blowing",
      "Shrub and hedge trimming",
      "Palm trimming (2×/yr)",
      "Fertilisation and pest control",
      "Irrigation inspection (monthly)",
      "Irrigation repairs",
      "Annual mulch",
      "Debris removal",
    ]);
    expect(
      landscape?.candidates.map((c) => [c.businessName, c.source, c.outcome, c.declinedReason, c.notConsidered]),
    ).toEqual([
      // Gulfline first: the re-bid of its Contract marks it Incumbent (D-049, D-051).
      ["Gulfline Grounds LLC", "incumbent", "bid_received", null, null],
      ["Caloosa Turf & Tree Co.", "manager", "awaiting", null, null],
      ["Big Cypress Grounds", "manager", "awaiting", null, null],
      // Morgan refers the two demo Vendors at R−10; Sunrise declines at R−8 with
      // its reason (D-242), and Morgan records Palmetto's Bid at R−6.
      ["Palmetto Edge Landscaping Inc.", "referral", "bid_received", null, null],
      ["Sunrise Lawn Pros", "referral", "declined", "Fully booked for next year", null],
    ]);
    expect(landscape?.rebidOf).toMatchObject({ party: "Gulfline Grounds LLC", subject: "Common-area landscape maintenance" });
    // Every fictional address is at example.com (D-151).
    expect(landscape?.candidates.every((c) => c.email?.endsWith(".example.com"))).toBe(true);

    const audit = (await listAuditEntries(database, associationId)).filter((e) => e.command.startsWith("bid_request."));
    expect(audit.map((e) => [e.command, e.actor.name, e.occurredAt.toISOString()])).toEqual([
      ["bid_request.rebid", DANA_WHITFIELD.name, "2026-10-17T18:00:00.000Z"],
      ["bid_request.attach_scope_document", DANA_WHITFIELD.name, "2026-10-17T18:00:00.000Z"],
      ["bid_request.add_candidate", DANA_WHITFIELD.name, "2026-10-17T18:00:00.000Z"],
      ["bid_request.add_candidate", DANA_WHITFIELD.name, "2026-10-17T18:00:00.000Z"],
      // R−12: Wednesday 4 November 2026, 2:00 pm EST.
      ["bid_request.record_bid", DANA_WHITFIELD.name, "2026-11-04T19:00:00.000Z"],
      ["bid_request.write_note", DANA_WHITFIELD.name, "2026-11-04T19:00:00.000Z"],
      // R−8: Sunday 8 November 2026, 2:00 pm EST.
      ["bid_request.set_candidate_outcome", DANA_WHITFIELD.name, "2026-11-08T19:00:00.000Z"],
      // R−6 and R−3: Morgan records Palmetto's Bid and its revision; Dana notes it.
      ["bid_request.record_bid", MORGAN_REYES.name, "2026-11-10T19:00:00.000Z"],
      ["bid_request.record_bid", MORGAN_REYES.name, "2026-11-13T19:00:00.000Z"],
      ["bid_request.write_note", DANA_WHITFIELD.name, "2026-11-13T19:00:00.000Z"],
    ]);
  });

  it("attaches the scope document and records Gulfline's “same price as last year” Bid at R−12 (D-155)", async () => {
    const subdomain = uniqueSubdomain("heronreach");
    const files = createFileStore();
    const { associationId } = await seedHeronReach({ database, clock: new FakeClock(R), resetMoment: R, subdomain, files });
    const [summary] = await listBidRequests(database, associationId);
    const landscape = (await getBidRequest(database, associationId, summary!.id, R))!;

    // The scope document, a watermarked fictional PDF (D-154).
    expect(landscape.scopeDocuments.map((d) => d.title)).toEqual([LANDSCAPE_SCOPE_DOCUMENT.title]);
    const scope = await database.inAssociation(associationId, (tx) => files.read(tx, landscape.scopeDocuments[0]!.fileId));
    expect(Buffer.from(scope!.bytes).equals(await readFile(LANDSCAPE_SCOPE_DOCUMENT.file))).toBe(true);

    // At R−28 Dana asks Mercurius to refer Vendors, sharing the scope document
    // (D-102, D-103). Its alert to the staff address is kept unsent (D-151). At
    // R−10 Morgan refers two Vendors, so she sees them referred (D-105).
    const referrals = await getReferralSide(database, associationId, landscape.id, R);
    expect(referrals?.referralRequest).toMatchObject({
      requestedAt: new Date("2026-10-19T18:00:00.000Z"),
      requestedByName: DANA_WHITFIELD.name,
      communityZip: HERON_REACH.communityZip,
      sharedDocuments: [{ title: LANDSCAPE_SCOPE_DOCUMENT.title }],
      withdrawal: null,
      response: { kind: "referred", referrals: 2 },
    });
    const copies = await listEmailCopies(database, associationId);
    const alert = copies.find((copy) => copy.kind === "referral_request");
    expect(alert?.status).toBe(NOT_SENT_DEMONSTRATION);

    // Each referred Vendor is approved and active as of R−10, and its introduction
    // e-mail, copying Dana, is kept marked "Not sent: demonstration" (D-107, D-151).
    const referred = landscape.candidates.filter((c) => c.source === "referral");
    expect(referred.map((c) => [c.businessName, c.referral?.marketplaceId, c.referral?.approvedOn])).toEqual([
      ["Palmetto Edge Landscaping Inc.", "DEMO-0001", "2026-11-06"],
      ["Sunrise Lawn Pros", "DEMO-0002", "2026-11-06"],
    ]);
    // Both were made the same moment, so they're compared in a fixed order.
    const introductions = copies
      .filter((copy) => copy.kind === "referral_introduction")
      .toSorted((a, b) => a.recipients[0]!.localeCompare(b.recipients[0]!));
    expect(introductions.map((copy) => [copy.recipients, copy.status, copy.createdAt.toISOString()])).toEqual([
      [["bids@palmettoedge.example.com", DANA_WHITFIELD_EMAIL], NOT_SENT_DEMONSTRATION, "2026-11-06T19:00:00.000Z"],
      [["office@sunriselawnpros.example.com", DANA_WHITFIELD_EMAIL], NOT_SENT_DEMONSTRATION, "2026-11-06T19:00:00.000Z"],
    ]);
    const activity = (await listMercuriusActivity(database, associationId)).filter((e) => e.command === "referral.make");
    expect(activity.map((e) => [e.actor.name, (e.detail as { businessName: string }).businessName])).toEqual([
      // Newest first.
      [MORGAN_REYES.name, "Sunrise Lawn Pros"],
      [MORGAN_REYES.name, "Palmetto Edge Landscaping Inc."],
    ]);

    const gulfline = landscape.candidates.find((c) => c.businessName === "Gulfline Grounds LLC")!;
    const { versions } = (await getCandidateBids(database, associationId, landscape.id, gulfline.id))!;
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({
      version: 1,
      recordedAt: new Date("2026-11-04T19:00:00.000Z"),
      enteredBy: { kind: "manager", name: DANA_WHITFIELD.name },
      receivedOn: "2026-11-04", // R−12, before the R−1 due date
      channel: "email",
      amountCents: 58_800_00,
      priceBasis: "per_year",
      annualEquivalentCents: 58_800_00,
      termMonths: 12,
      startOn: "2027-01-16", // the desired start, R+61
      thirtyDayCancellation: "yes",
      generalLiability: "on_file",
      workersComp: "on_file",
      priceTerms: "Same price as last year. Billed monthly at $4,900.",
      late: false,
      possibleDuplicateOf: null,
    });
    // Every Scope Line included, but irrigation repairs at extra cost.
    expect(versions[0]!.marks.map((m) => [m.mark, m.note])).toEqual([
      ["included", null],
      ["included", null],
      ["included", null],
      ["included", null],
      ["included", null],
      ["extra_cost", "$65/hr"],
      ["included", null],
      ["included", null],
    ]);
    // The original file is the seed's watermarked PDF.
    const original = await database.inAssociation(associationId, (tx) => files.read(tx, versions[0]!.fileId));
    expect(original?.file.contentType).toBe("application/pdf");
    expect(Buffer.from(original!.bytes).equals(await readFile(GULFLINE_BID_FILE))).toBe(true);
  });

  it("has Morgan record Palmetto's v1 at R−6 and v2 at R−3 from the Staff Console (D-108, D-155)", async () => {
    const subdomain = uniqueSubdomain("heronreach");
    const files = createFileStore();
    const { associationId } = await seedHeronReach({ database, clock: new FakeClock(R), resetMoment: R, subdomain, files });
    const [summary] = await listBidRequests(database, associationId);
    const landscape = (await getBidRequest(database, associationId, summary!.id, R))!;
    const palmetto = landscape.candidates.find((c) => c.businessName === "Palmetto Edge Landscaping Inc.")!;
    const { versions } = (await getCandidateBids(database, associationId, landscape.id, palmetto.id))!;

    // Newest first, each entered by Morgan.
    expect(versions).toHaveLength(2);
    expect(versions[1]).toMatchObject({
      version: 1,
      reason: null,
      recordedAt: new Date("2026-11-10T19:00:00.000Z"),
      enteredBy: { kind: "staff", name: MORGAN_REYES.name },
      receivedOn: "2026-11-10", // R−6
      channel: "email",
      amountCents: 56_900_00,
      priceBasis: "per_year",
      termMonths: 12,
      thirtyDayCancellation: "yes",
      late: false,
      possibleDuplicateOf: null,
    });
    expect(versions[0]).toMatchObject({
      version: 2,
      reason: PALMETTO_BID_V2.reason,
      recordedAt: new Date("2026-11-13T19:00:00.000Z"),
      enteredBy: { kind: "staff", name: MORGAN_REYES.name },
      receivedOn: "2026-11-13", // R−3
      amountCents: 54_200_00,
      annualEquivalentCents: 54_200_00,
      termMonths: 24,
      startOn: "2027-01-16", // the desired start, R+61
      // 60 days' notice, so not on 30 (D-052).
      thirtyDayCancellation: "no",
      priceTerms: "Fixed at $54,200 a year for 24 months. Either party may end it on 60 days' notice.",
      generalLiability: "on_file",
      workersComp: "on_file",
      late: false,
      possibleDuplicateOf: null,
    });
    expect(versions[0]!.fileId).not.toBe(versions[1]!.fileId);
    // Annual mulch and irrigation repairs at extra cost; the rest included.
    expect(versions[0]!.marks.map((m) => [m.mark, m.note])).toEqual([
      ["included", null],
      ["included", null],
      ["included", null],
      ["included", null],
      ["included", null],
      ["extra_cost", "$60/hr"],
      ["extra_cost", "$48 per cubic yard installed"],
      ["included", null],
    ]);
    const original = await database.inAssociation(associationId, (tx) => files.read(tx, versions[0]!.fileId));
    expect(original?.file.contentType).toBe("application/pdf");

    // Dana reads what Morgan recorded as Mercurius activity (D-114).
    const activity = (await listMercuriusActivity(database, associationId)).filter(
      (e) => e.command === "bid_request.record_bid",
    );
    expect(activity.map((e) => [e.actor.name, (e.detail as { version: number }).version])).toEqual([
      [MORGAN_REYES.name, 2],
      [MORGAN_REYES.name, 1],
    ]);
  });

  it("lets Morgan open Palmetto's v1 file, which Dana reads as Mercurius activity (D-244)", async () => {
    const clock = new FakeClock(R);
    const files = createFileStore();
    const { associationId } = await seedHeronReach({ database, clock, resetMoment: R, subdomain: uniqueSubdomain("heronreach"), files });
    const [summary] = await listBidRequests(database, associationId);
    const landscape = (await getBidRequest(database, associationId, summary!.id, R))!;
    const { referralRequest } = (await getReferralSide(database, associationId, landscape.id, R))!;
    const palmetto = landscape.candidates.find((c) => c.businessName === "Palmetto Edge Landscaping Inc.")!;
    const { versions } = (await getCandidateBids(database, associationId, landscape.id, palmetto.id))!;
    const staffDatabase = createStaffConsoleDatabase();
    try {
      const services = createStaffServices({ database: staffDatabase, clock, mailer: new MemoryTransport(), files });
      const morgan = { id: MORGAN_REYES.id, name: MORGAN_REYES.name, email: MORGAN_REYES_EMAIL, twoFactorEnabled: true };
      const opened = (await openReferralRequest(services, morgan, referralRequest!.id))!;
      const v1 = opened.referralsMade.find((made) => made.candidateId === palmetto.id)!.bids[0]!;
      expect(v1.version).toBe(1);

      // The same file the Manager opens as version 1.
      const found = (await openReferralBidFile(services, morgan, v1.id))!;
      expect(found.file).toMatchObject({ id: versions[1]!.fileId, contentType: "application/pdf" });
      const kept = await database.inAssociation(associationId, (tx) => files.read(tx, versions[1]!.fileId));
      expect(Buffer.from(found.bytes).equals(Buffer.from(kept!.bytes))).toBe(true);

      // Never Gulfline's, the Incumbent's.
      const gulfline = landscape.candidates.find((c) => c.businessName === "Gulfline Grounds LLC")!;
      const incumbent = (await getCandidateBids(database, associationId, landscape.id, gulfline.id))!;
      expect(await openReferralBidFile(services, morgan, incumbent.versions[0]!.id)).toBeNull();
    } finally {
      await staffDatabase.close();
    }

    const [latest] = await listMercuriusActivity(database, associationId);
    expect(latest!.actor.name).toBe(MORGAN_REYES.name);
    expect(describeMercuriusActivity(latest!)).toBe(
      `Opened Palmetto Edge Landscaping Inc.'s Bid on ${landscape.title}, version 1`,
    );
  });

  it("has Dana's notes on Gulfline's and Palmetto's Bids in the Bid Comparison, and leaves the overall note to the presenter (D-053)", async () => {
    const subdomain = uniqueSubdomain("heronreach");
    const { associationId } = await seedHeronReach({ database, clock: new FakeClock(R), resetMoment: R, subdomain });
    const [summary] = await listBidRequests(database, associationId);
    const { comparison } = (await getBidComparison(database, associationId, summary!.id, R))!;

    expect(comparison.stamp).toBe("Bidding open as of November 16, 2026");
    expect(comparison.vendors.map((v) => [v.businessName, v.source, v.referralFee])).toEqual([
      ["Gulfline Grounds LLC", "Incumbent", null],
      ["Palmetto Edge Landscaping Inc.", expect.any(String), REFERRAL_FEE_LINE],
    ]);
    expect(comparison.summaryRows.find((row) => row.key === "managerNote")!.cells).toEqual([
      { lines: [DANA_GULFLINE_NOTE], flags: [], writtenBy: DANA_WHITFIELD.name },
      { lines: [DANA_PALMETTO_NOTE], flags: [], writtenBy: DANA_WHITFIELD.name },
    ]);
    expect(comparison.overallNote).toBeNull();
    // Caloosa's e-mailed Bid is left for the presenter to record (D-155).
    expect(comparison.withoutBids.map((c) => [c.businessName, c.response, c.referralFee])).toEqual([
      ["Big Cypress Grounds", "Awaiting", null],
      ["Caloosa Turf & Tree Co.", "Awaiting", null],
      ["Sunrise Lawn Pros", "Declined: Fully booked for next year", REFERRAL_FEE_LINE],
    ]);
  });

  it("prints Sunrise's reason in a Board Packet produced from the demo (D-242)", async () => {
    const clock = new FakeClock(R);
    const files = createFileStore();
    const { associationId } = await seedHeronReach({ database, clock, resetMoment: R, subdomain: uniqueSubdomain("heronreach"), files });
    const run = createCommandRunner({ database, clock, mailer: new MemoryTransport(), files });
    // The presenter publishes the drafted Board Meeting Notice, then produces its packet (D-235).
    const [draft] = await listNotices(database, associationId);
    await run(publishNotice, DANA_WHITFIELD, { associationId, noticeId: draft!.id });
    // Chromium prints it as the app does; the HTML it was given is kept to read.
    let printed = "";
    const renderer: PdfRenderer = {
      render: (html, identity) => {
        printed = html;
        return chromiumRenderer().render(html, identity);
      },
    };
    await run(produceBoardPacket(renderer), DANA_WHITFIELD, { associationId, noticeId: draft!.id });
    const text = printed.replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, "");
    expect(text).toContain("Sunrise Lawn Pros (Referred by Mercurius): Declined: Fully booked for next year");
  });

  it("shows Morgan Sunrise's Referral as declined, without the reason it gave (D-196, D-242)", async () => {
    const clock = new FakeClock(R);
    const { associationId } = await seedHeronReach({ database, clock, resetMoment: R, subdomain: uniqueSubdomain("heronreach") });
    const [summary] = await listBidRequests(database, associationId);
    const { referralRequest } = (await getReferralSide(database, associationId, summary!.id, R))!;
    const staffDatabase = createStaffConsoleDatabase();
    try {
      const services = createStaffServices({ database: staffDatabase, clock, mailer: new MemoryTransport() });
      const morgan = { id: MORGAN_REYES.id, name: MORGAN_REYES.name, email: MORGAN_REYES_EMAIL, twoFactorEnabled: true };
      const opened = (await openReferralRequest(services, morgan, referralRequest!.id))!;
      const sunrise = opened.referralsMade.find((made) => made.businessName === "Sunrise Lawn Pros")!;
      expect(sunrise.status).toBe("declined");
      expect(JSON.stringify(opened)).not.toContain("Fully booked");
    } finally {
      await staffDatabase.close();
    }
  });

  it("posts watermarked fictional documents in a–d, f–i and Other documents, with j and k none as of R−100 (D-154)", async () => {
    const subdomain = uniqueSubdomain("heronreach");
    const { associationId } = await seedHeronReach({ database, clock: new FakeClock(R), resetMoment: R, subdomain });

    const owner = await ownerAssociationDocuments(database, associationId, R);
    type Shown = [string, string, string] | [string, string, string, Shown[]];
    const show = (d: OwnerDocument): Shown => {
      const row: [string, string, string] = [d.title, d.documentDate, `${d.updated ? "Updated" : "Posted"} ${d.postedOn}`];
      return d.amendments.length > 0 ? [...row, d.amendments.map(show)] : row;
    };
    const shown = Object.fromEntries(
      owner.map((section) => [
        section.info.section,
        section.none ? `None as of ${section.none.asOf}` : section.documents.map(show),
      ]),
    );
    const launched = "Posted 2026-08-18"; // R−90
    expect(shown).toEqual({
      // The a–c amendments are recorded as amendments, under their base document (D-087).
      articles: [
        ["Articles of Incorporation", "2004-03-15", launched, [["Amendment to the Articles of Incorporation", "2011-06-09", launched]]],
      ],
      bylaws: [
        [
          "Bylaws",
          "2004-03-15",
          launched,
          [
            ["First Amendment to the Bylaws", "2015-02-19", launched],
            ["Second Amendment to the Bylaws", "2022-03-10", launched],
          ],
        ],
      ],
      declaration: [
        [
          "Declaration of Covenants, Conditions and Restrictions",
          "2004-04-02",
          launched,
          [
            ["First Amendment to the Declaration of Covenants", "2009-11-05", launched],
            ["Second Amendment to the Declaration of Covenants", "2019-05-16", launched],
          ],
        ],
      ],
      // The revised rules adopted at R−200 replaced those posted at launch, at R−42.
      rules: [["Rules and Regulations", "2026-04-30", "Updated 2026-10-05"]],
      contracts_and_bids: [],
      // Budgets for Y, Y−1 and Y−2, and each financial report whose 90-day date has passed by R (D-098).
      budgets: [
        ["Annual budget, fiscal year 2026", "2025-12-09", launched],
        ["Annual budget, fiscal year 2025", "2024-12-09", launched],
        ["Annual budget, fiscal year 2024", "2023-12-09", launched],
      ],
      financial_reports: [
        ["Annual financial report, fiscal year 2025", "2026-03-12", launched],
        ["Annual financial report, fiscal year 2024", "2025-03-12", launched],
      ],
      insurance: [
        ["Commercial general liability policy", "2025-12-06", launched], // R−345
        ["Fidelity and crime policy", "2026-04-15", launched], // R−215
        ["Directors and officers liability policy", "2026-06-04", launched], // R−165
      ],
      // Four directors with certificates, Marjorie Keane also with continuing education (D-093).
      director_certifications: [
        ["Gene Holloway: director education certificate", "2026-02-13", launched], // R−276
        ["Luis Ortega: director education certificate", "2026-02-27", launched], // R−262
        ["Marjorie Keane: director education certificate", "2024-03-01", launched], // R−990
        ["Marjorie Keane: continuing-education certificate", "2026-04-30", launched], // R−200
        ["Priya Natarajan: director education certificate", "2026-03-20", launched], // R−241
      ],
      director_officer_contracts: "None as of 2026-08-08", // R−100
      conflict_documents: "None as of 2026-08-08",
      // Adopted by the Board from the app's draft at R−60, and published the same day (D-090).
      retention_rules: [["Records retention rules", "2026-09-17", "Posted 2026-09-17"]],
      other_documents: [
        ["Clubhouse rental form", "2026-07-19", "Posted 2026-10-05"], // R−120, posted R−42
        ["Approved minutes of the Board Meeting", "2026-09-14", "Posted 2026-10-13"], // R−63, posted R−34
      ],
    });

    // Every posted copy passes the accessibility check, and each Publish was confirmed and authorised.
    const { sections, checklist, directors, duties, unsorted, waitingToPublish } = await listAssociationDocuments(
      database,
      associationId,
      R,
    );
    const documents = sections.flatMap((section) => section.documents);
    expect(documents).toHaveLength(25);
    expect(waitingToPublish).toEqual([]);

    // One file brought across is left in the Unsorted tray (D-141, D-154: S11): a
    // scan that will carry the accessibility warning once sorted.
    expect(unsorted).toEqual([
      expect.objectContaining({
        file: expect.objectContaining({ fileName: "scan_0042.pdf", contentType: "application/pdf" }),
        isPdf: true,
        accessibilityWarning: expect.any(String),
        uploadedByName: DANA_WHITFIELD.name,
      }),
    ]);
    for (const document of documents) {
      expect(document.accessibilityWarning).toBeNull();
      expect(document.publication).toMatchObject({ publisherName: DANA_WHITFIELD.name, authorisingDirector: MARJORIE_KEANE });
    }
    const rules = documents.find((document) => document.section === "rules")!;
    expect(rules.versions.map((version) => [version.version, version.documentDate])).toEqual([
      [2, "2026-04-30"],
      [1, "2024-11-16"], // R−730, posted at launch and kept
    ]);

    // General liability expires at R+20 (S5): posted at R, Out of date from R+21.
    const policies = documents.filter((document) => document.section === "insurance");
    expect(policies.map((policy) => [policy.title, policy.expiresOn])).toEqual([
      ["Commercial general liability policy", "2026-12-06"], // R+20
      ["Fidelity and crime policy", "2027-04-15"], // R+150
      ["Directors and officers liability policy", "2027-06-04"], // R+200
    ]);
    const insurance = (items: typeof checklist) => items.find((item) => item.section === "insurance")!.status;
    expect(insurance(checklist)).toEqual({ kind: "posted" });
    // Owners see the current year first, then earlier years (D-098).
    const budgetYears = owner.find((section) => section.info.section === "budgets")!.fiscalYears!;
    expect([budgetYears.current, budgetYears.earlier].map((years) => years.map((entry) => entry.fiscalYear))).toEqual([
      [2026],
      [2025, 2024],
    ]);
    const statuses = Object.fromEntries(checklist.map((item) => [item.section, item.status.kind]));
    expect(statuses).toMatchObject({
      budgets: "posted",
      financial_reports: "posted",
      insurance: "posted",
      director_certifications: "posted",
      retention_rules: "posted",
    });
    const retention = documents.find((document) => document.section === "retention_rules")!;
    expect(retention).toMatchObject({ adoptionDirector: MARJORIE_KEANE, madeFromDraft: true, documentDate: "2026-09-17" });
    // Bylaws still in force are current; the rules replaced at R−42 count 7 years from then (D-089; L-25).
    expect(rules.versions.map((version) => version.disposal)).toEqual([
      { kind: "after_currency_ends", years: 7 },
      { kind: "on", date: "2033-10-05", from: "2026-10-05", years: 7, counts: "from_end_of_currency" },
    ]);

    // Tasha Brooks, appointed at R−40, is pending with her 90-day date at R+50 (S6).
    expect(directors.map((director) => [director.directorName, director.standing])).toEqual([
      ["Gene Holloway", { kind: "certified", certifiedOn: "2026-02-13", renewalDueOn: "2030-02-13" }],
      ["Luis Ortega", { kind: "certified", certifiedOn: "2026-02-27", renewalDueOn: "2030-02-27" }],
      ["Marjorie Keane", { kind: "certified", certifiedOn: "2024-03-01", renewalDueOn: "2028-03-01" }],
      ["Priya Natarajan", { kind: "certified", certifiedOn: "2026-03-20", renewalDueOn: "2030-03-20" }],
      ["Tasha Brooks", { kind: "pending", dueOn: "2027-01-05" }],
    ]);
    const afterTasha = new Date(R.getTime() + 51 * 24 * 60 * 60 * 1000);
    expect(
      (await listAssociationDocuments(database, associationId, afterTasha)).checklist.find(
        (item) => item.section === "director_certifications",
      )!.status,
    ).toEqual({ kind: "out_of_date", reason: "Tasha Brooks's certificate was due January 5, 2027" });

    // Every copy-or-notice duty is ticked done: five amendments, three budgets, two reports (D-097).
    expect(duties).toHaveLength(10);
    expect(duties.filter((duty) => duty.done === null)).toEqual([]);
    const afterExpiry = new Date(R.getTime() + 21 * 24 * 60 * 60 * 1000);
    expect(insurance((await listAssociationDocuments(database, associationId, afterExpiry)).checklist)).toEqual({
      kind: "out_of_date",
      reason: "Commercial general liability policy expired December 6, 2026",
    });
  });

  it("enters the five D-154 Contracts at R−100 and publishes two documents at launch, never showing owners a value (D-086)", async () => {
    const subdomain = uniqueSubdomain("heronreach");
    const { associationId } = await seedHeronReach({ database, clock: new FakeClock(R), resetMoment: R, subdomain });

    const { contracts } = await listContracts(database, associationId, R);
    expect(
      contracts.map((c) => [c.party, c.subject, c.startsOn, c.endsOn, c.firstYearValueCents, c.thirtyDayCancellation, c.publication !== null]),
    ).toEqual([
      ["Bayline Community Management", "Management agreement", "2023-11-16", null, null, false, true],
      ["Coastal Clear Pools", "Pool and spa service", "2026-07-25", "2027-07-24", 14_400_00, true, false],
      ["Estero Aquatic Management", "Lake and wetland maintenance", "2026-02-25", "2027-02-24", 9_600_00, true, false],
      ["Gulfline Grounds LLC", "Common-area landscape maintenance", "2026-01-16", "2027-01-15", 58_800_00, true, true],
      ["SecureLine Access", "Gate access monitoring", "2024-11-16", null, null, true, false],
    ]);
    // None flagged j or k, so neither section is a gap; their “None as of R−100” is within 12 months.
    expect(contracts.every((c) => c.flaggedSections.length === 0 && !c.documentNeeded)).toBe(true);
    const { checklist } = await listAssociationDocuments(database, associationId, R);
    expect(checklist.filter((i) => i.section === "director_officer_contracts" || i.section === "conflict_documents").map((i) => i.status.kind)).toEqual([
      "none_as_of",
      "none_as_of",
    ]);

    const shown = await ownerContracts(database, associationId, R);
    expect(shown.map((c) => [c.party, c.document !== null])).toEqual([
      ["Bayline Community Management", true],
      ["Coastal Clear Pools", false],
      ["Estero Aquatic Management", false],
      ["Gulfline Grounds LLC", true],
      ["SecureLine Access", false],
    ]);
    expect(JSON.stringify(shown)).not.toMatch(/5880000|960000|1440000|[Vv]alue/);

    const audit = (await listAuditEntries(database, associationId)).filter((e) => e.command.startsWith("contract."));
    expect(audit.map((e) => [e.command, e.occurredAt.toISOString()])).toEqual([
      ...Array.from({ length: 5 }, () => ["contract.enter", "2026-08-08T18:00:00.000Z"]),
      ["contract.publish", "2026-08-18T18:00:00.000Z"],
      ["contract.publish", "2026-08-18T18:00:00.000Z"],
    ]);
    expect(audit.filter((e) => e.command === "contract.publish").map((e) => (e.detail as { authorisingDirector: string }).authorisingDirector)).toEqual([
      MARJORIE_KEANE,
      MARJORIE_KEANE,
    ]);
  });

  it("makes Dana Whitfield the Manager actor, who can't sign in", async () => {
    const clock = new FakeClock(R);
    const { associationId } = await seedHeronReach({ database, clock, resetMoment: R, subdomain: uniqueSubdomain("heronreach") });
    expect(await managedAssociations(database, DANA_WHITFIELD.id)).toContainEqual({
      id: associationId,
      name: "Heron Reach",
      demo: true,
    });
    const outcome = await signIn(testServices({ database, clock }), { headers: new Headers(), source: `seed-test-${randomUUID()}` }, {
      email: DANA_WHITFIELD_EMAIL,
      password: PASSWORD,
    });
    expect(outcome.kind).toBe("refused");
  });

  it("makes Morgan Reyes a staff actor, who can't sign in to the Staff Console (D-152)", async () => {
    const clock = new FakeClock(R);
    await seedHeronReach({ database, clock, resetMoment: R, subdomain: uniqueSubdomain("heronreach") });
    const staffDatabase = createStaffConsoleDatabase();
    try {
      const services = createStaffServices({ database: staffDatabase, clock, mailer: new MemoryTransport() });
      expect((await listStaffMembers(services)).filter((member) => member.id === MORGAN_REYES.id)).toEqual([
        {
          id: MORGAN_REYES.id,
          name: "Morgan Reyes",
          email: MORGAN_REYES_EMAIL,
          twoFactorEnabled: false,
          fictional: true,
          removal: null,
        },
      ]);
      const outcome = await signInStaff(services, { headers: new Headers(), source: `seed-test-${randomUUID()}` }, {
        email: MORGAN_REYES_EMAIL,
        password: PASSWORD,
      });
      expect(outcome.kind).toBe("refused");
    } finally {
      await staffDatabase.close();
    }
  });

  it("makes the shared demo Vendors and Demonstration terms, left out of the Staff Console's lists (D-152)", async () => {
    const clock = new FakeClock(R);
    await seedHeronReach({ database, clock, resetMoment: R, subdomain: uniqueSubdomain("heronreach") });
    const staffDatabase = createStaffConsoleDatabase();
    try {
      const services = createStaffServices({ database: staffDatabase, clock, mailer: new MemoryTransport() });
      const demo = await staffDatabase.transaction((tx) =>
        tx
          .selectFrom("mercurius.currentVendor")
          .select(["id", "marketplaceId", "businessName"])
          .where("demo", "=", true)
          .orderBy("marketplaceId")
          .execute(),
      );
      expect(demo.map(({ marketplaceId, businessName }) => [marketplaceId, businessName])).toEqual([
        ["DEMO-0001", "Palmetto Edge Landscaping Inc."],
        ["DEMO-0002", "Sunrise Lawn Pros"],
      ]);

      // Made once, at the first seed; every later reset shares them.
      for (const { id } of demo) {
        const vendor = await getVendor(services, id!);
        expect(vendor!.acceptances).toHaveLength(1);
        expect(vendor!.standing).toMatchObject({
          kind: "accepted",
          terms: { label: "Demonstration terms", rateBasisPoints: 500, effectiveOn: calendarDayFromR(-210), demo: true },
          acceptance: { acceptedOn: calendarDayFromR(-200), staffName: "Morgan Reyes" },
        });
      }

      const listed = await listVendors(services);
      expect(listed.filter((vendor) => demo.some((d) => d.id === vendor.id))).toEqual([]);
      expect((await listReferralTerms(services)).filter((terms) => terms.demo)).toEqual([]);
    } finally {
      await staffDatabase.close();
    }
  });

  it("can add a presenter's Manager login, who then signs in and must enrol an authenticator", async () => {
    const clock = new FakeClock(R);
    const email = uniqueEmail("presenter", "mercuriusmarketplace.com");
    const { associationId, presenterId } = await seedHeronReach({
      database,
      clock,
      resetMoment: R,
      subdomain: uniqueSubdomain("heronreach"),
      presenter: { name: "Pat Presenter", email, password: PASSWORD },
    });
    expect(await managedAssociations(database, presenterId!)).toEqual([{ id: associationId, name: "Heron Reach", demo: true }]);
    const outcome = await signIn(testServices({ database, clock }), { headers: new Headers(), source: "seed-test-2" }, {
      email,
      password: PASSWORD,
    });
    expect(outcome.kind).toBe("enrol");
  });

  // Two seeds and several password hashes.
  it("has two waiting Access Requests: a tenant at R−3 and a clean match at R−1, their receipts not sent (D-153, D-151)", async () => {
    const subdomain = uniqueSubdomain("heronreach");
    const { associationId } = await seedHeronReach({ database, clock: new FakeClock(R), resetMoment: R, subdomain });
    const { owner, tenant } = heronReachAccessRequests();

    const { open, decided } = await listAccessRequests(database, associationId, R);
    expect(decided).toEqual([]);
    expect(open).toMatchObject([
      { name: tenant.name, channel: "online", receivedOn: "2026-11-13", state: { kind: "waiting" }, cleanMatch: false },
      { name: owner.name, channel: "online", receivedOn: "2026-11-15", state: { kind: "waiting" }, cleanMatch: true },
    ]);

    // The tenant is at the Parcel Harold Lindqvist lets: he is suggested on the address alone.
    const tenantView = (await viewAccessRequest(database, associationId, open[0]!.id, R))!;
    expect(tenantView.suggestions).toMatchObject([{ name: TWO_PARCEL_OWNERS[0], nameMatch: null, clean: false }]);
    expect(tenantView.statement).toBe("I own the Parcel at this property address and request access to the Heron Reach Owner Area.");
    // The owner has no login yet, so the request can be granted.
    const ownerView = (await viewAccessRequest(database, associationId, open[1]!.id, R))!;
    expect(ownerView.suggestions[0]).toMatchObject({ name: owner.name, clean: true, hasLogin: false });

    const receipts = (await listEmailCopies(database, associationId)).filter((m) => m.kind === "access_request_received");
    expect(receipts.map((m) => [m.recipients, m.status])).toEqual([
      [[tenant.email], NOT_SENT_DEMONSTRATION],
      [[owner.email], NOT_SENT_DEMONSTRATION],
    ]);
    expect([tenant.email, owner.email].every((email) => email.endsWith("@example.com"))).toBe(true);
  });

  it("gives three directors and the other owners logins that can't sign in, and Pat Alvarez one that can (D-150, D-153)", { timeout: 120_000 }, async () => {
    const subdomain = uniqueSubdomain("heronreach");
    const patAlvarezPassword = "pat alvarez demo password";
    const { associationId } = await seedHeronReach({
      database,
      clock: new FakeClock(R),
      resetMoment: R,
      subdomain,
      patAlvarezPassword,
    });

    const grants = await database.inAssociation(associationId, (tx) =>
      tx.selectFrom("ownerAccess").select(["personId", "invitationId", "ownershipStatement", "grantedAt"]).execute(),
    );
    // About 45 fictional logins (D-153), and Pat's.
    expect(grants).toHaveLength(46);
    const people = await database.inAssociation(associationId, async (tx) => {
      const found = [];
      for (const grant of grants) {
        const { rows } = await sql<{ name: string; email: string; signInDisabled: boolean }>`
          select name, email, sign_in_disabled as "signInDisabled" from people.person(${grant.personId}::uuid)
        `.execute(tx);
        found.push({ ...rows[0]!, ...grant });
      }
      return found;
    });
    for (const person of people) {
      // Each with its recorded request: an accepted invitation and the statement ticked (D-057).
      expect(person.invitationId).not.toBeNull();
      expect(person.ownershipStatement).toMatch(/request access to the Heron Reach Owner Area/);
      // Accepted after launch, all before the past Board Meeting's Notice at R−40.
      expect(person.grantedAt > new Date("2026-08-18T18:00:00Z")).toBe(true);
      expect(person.grantedAt < new Date("2026-10-07T18:00:00Z")).toBe(true);
      expect(person.signInDisabled).toBe(person.name !== PAT_ALVAREZ);
    }
    // About 45 active and one suspended (D-153): the last fictional owner to accept, by Dana.
    const active: string[] = [];
    for (const person of people) {
      if ((await ownerAreaAccess(database, associationId, person.personId)).length > 0) active.push(person.name);
    }
    expect(active).toHaveLength(45);
    const suspended = people.filter((p) => !active.includes(p.name));
    expect(suspended).toHaveLength(1);
    expect(suspended[0]!.name).not.toBe(PAT_ALVAREZ);
    const [suspension] = (await listAuditEntries(database, associationId)).filter(
      (e) => e.command === "owner_area.suspend_login",
    );
    expect(suspension).toMatchObject({
      actor: { name: DANA_WHITFIELD.name },
      detail: { person: suspended[0]!.name, reason: HERON_REACH_SUSPENSION_REASON },
    });
    const names = people.map((p) => p.name);
    expect(names.filter((name) => (HERON_REACH_DIRECTORS as readonly string[]).includes(name))).toHaveLength(3);
    expect(names).toContain(SANDPIPER_HOLDINGS.representative);
    // An owner of two Parcels, with one login, and joint owners with one each (D-059).
    expect(names.filter((name) => (TWO_PARCEL_OWNERS as readonly string[]).includes(name))).not.toHaveLength(0);
    const roster = await getRoster(database, associationId);
    expect(
      roster.parcels.filter((p) => p.owners.length === 2 && p.owners.every((o) => names.includes(o.name))),
    ).not.toHaveLength(0);
    expect(people.find((p) => p.name === "Marjorie Keane")?.email).toBe(fictionalEmail("Marjorie Keane"));

    // Pat signs in on the demo's address with a password alone: two-factor off (D-150).
    // Pat's one login is shared by every demo copy and keeps the password it was
    // made with, perhaps by an earlier seed of this database; Mercurius resets it
    // like any other password, then signs in.
    const site = testServices({ database, clock: new FakeClock(R), surface: "site" });
    const request = { headers: new Headers(), source: `seed-${subdomain}` };
    await requestPasswordReset(site, request, { email: PAT_ALVAREZ_EMAIL });
    const resetLink = site.mailer.linksTo(PAT_ALVAREZ_EMAIL).find((url) => url.includes("/reset-password/"))!;
    expect(
      await resetPassword(site, request, {
        token: resetLink.slice(resetLink.lastIndexOf("/") + 1),
        newPassword: patAlvarezPassword,
      }),
    ).toEqual({ kind: "reset" });
    const signedIn = await signInToOwnerArea(site, request, associationId, {
      email: PAT_ALVAREZ_EMAIL,
      password: patAlvarezPassword,
    });
    if (signedIn.kind !== "signed-in") throw new Error(`Pat should sign in: ${JSON.stringify(signedIn)}`);
    expect(await ownerAreaVisitor(site, associationId, withCookies(request, signedIn.cookies).headers)).toMatchObject({
      kind: "owner",
      person: { name: PAT_ALVAREZ, email: PAT_ALVAREZ_EMAIL, twoFactorEnabled: false },
      identities: [{ name: PAT_ALVAREZ, onBehalfOf: null, bannerAcknowledged: false }],
    });
    // A fictional owner's login can't sign in at all.
    expect(
      await signInToOwnerArea(site, request, associationId, { email: fictionalEmail("Marjorie Keane"), password: PASSWORD }),
    ).toMatchObject({ kind: "refused" });

    // Dana invited each, and each accepted for themselves.
    const audit = (await listAuditEntries(database, associationId)).filter((e) => e.command.startsWith("owner_area."));
    expect(audit.filter((e) => e.command === "owner_area.invite").every((e) => e.actor.name === DANA_WHITFIELD.name)).toBe(true);
    expect(audit.filter((e) => e.command === "owner_area.accept_invitation").map((e) => e.actor.kind)).toEqual(
      Array(46).fill("person"),
    );

    // Another demo copy gives the same people access through the same logins (D-150).
    const again = await seedHeronReach({ database, clock: new FakeClock(R), resetMoment: R, subdomain: uniqueSubdomain("heronreach") });
    const pat = people.find((p) => p.name === PAT_ALVAREZ)!;
    expect(await ownerAreaAccess(database, again.associationId, pat.personId)).toMatchObject([{ name: PAT_ALVAREZ }]);
  });
});
