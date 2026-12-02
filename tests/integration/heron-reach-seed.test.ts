import { afterAll, describe, expect, it } from "vitest";

import { getAssociationRecord, listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { localInstant } from "@/server/clock/calendar";
import { noticeDeadline } from "@/server/notices/deadline";
import { getNotice, listNotices } from "@/server/notices/queries";
import { arrangeNotices, loadPublicNotices, loadPublicPhoto, loadPublicSite } from "@/server/site/public-site";
import { managedAssociations } from "@/server/people/invitations";
import { signIn } from "@/server/people/sign-in";
import {
  DANA_WHITFIELD,
  DANA_WHITFIELD_EMAIL,
  HERON_REACH,
  MARJORIE_KEANE,
  MORGAN_REYES,
  PAST_BOARD_MEETING_CORRECTED_PLACE,
  seedHeronReach,
} from "@/seed/heron-reach";
import { PASSWORD, testServices, uniqueEmail, uniqueSubdomain } from "./support";

const database = createDatabase();
afterAll(() => database.close());

// R pinned: 16 November 2026, 14:00 US Eastern (EST, so 19:00Z).
const R = new Date("2026-11-16T19:00:00Z");

// The seed runs dozens of commands, more as later tickets extend it.
describe("Heron Reach seed", { timeout: 30_000 }, () => {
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
      declaredParcelCount: 120,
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

    const audit = (await listAuditEntries(database, associationId)).filter((e) => !e.command.startsWith("notice."));
    expect(audit.map((e) => [e.command, e.actor.name, e.occurredAt.toISOString()])).toEqual([
      // R−120, R−119 and R−90 at 14:00 Eastern, which is EDT (18:00Z) before 1 November.
      ["association.create", MORGAN_REYES.name, "2026-07-19T18:00:00.000Z"],
      ["demo.add_fictional_manager", MORGAN_REYES.name, "2026-07-19T18:00:00.000Z"],
      ["association.edit_record", DANA_WHITFIELD.name, "2026-07-20T18:00:00.000Z"],
      ["association.set_homepage_photo", DANA_WHITFIELD.name, "2026-07-20T18:00:00.000Z"],
      ["association.record_budget", DANA_WHITFIELD.name, "2026-07-20T18:00:00.000Z"],
      ["association.record_budget", DANA_WHITFIELD.name, "2026-07-20T18:00:00.000Z"],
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

  it("publishes and corrects the past Board Meeting and drafts the next one at R+7 (D-155)", async () => {
    const subdomain = uniqueSubdomain("heronreach");
    const { associationId } = await seedHeronReach({ database, clock: new FakeClock(R), resetMoment: R, subdomain });

    const notices = await listNotices(database, associationId);
    expect(notices.map((n) => [n.meetingDate, n.startTime, n.place, n.published?.publishedAt.toISOString() ?? null])).toEqual([
      // R+7: Monday 23 November 2026, a draft.
      ["2026-11-23", "18:30", "Heron Reach Clubhouse, 4410 Egret Run", null],
      // R−35, held on Monday 12 October; published at R−40 and corrected at R−38, 2:00 pm EDT.
      ["2026-10-12", "18:30", "Heron Reach Clubhouse, Card Room, 4410 Egret Run", "2026-10-09T18:00:00.000Z"],
    ]);

    const [draft, past] = notices;
    const next = await getNotice(database, associationId, draft!.id);
    expect(next?.authorisingDirector).toBe(MARJORIE_KEANE);
    expect(next?.agenda.map((item) => item.title)).toEqual([
      "Call to order",
      "Approval of the minutes of the October 12, 2026 Board Meeting",
      "Monthly financial statement",
      "Lake and wetland maintenance contract: renewal discussion",
      "Owner comments",
      "Adjournment",
    ]);
    // The calculated deadline is R+5 at 6:30 pm: Saturday 21 November, 6:30 pm EST.
    const due = noticeDeadline({
      meetingType: "board_meeting",
      startsAt: localInstant(next!.meetingDate, next!.startTime, next!.timeZone),
      timeZone: next!.timeZone,
      settings: next!.settings,
      publishAt: R,
    });
    expect(due).toEqual({ websiteDeadline: new Date("2026-11-21T23:30:00.000Z"), late: false });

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

    // On the Notices Page at R, the past meeting is under Past notices, corrected,
    // with its earlier version; nothing is upcoming yet.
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
    ]);
    expect(arranged.past[0]?.previousVersions.map((v) => [v.version, v.place, v.publishedAt])).toEqual([
      [1, "Heron Reach Clubhouse, 4410 Egret Run", new Date("2026-10-07T18:00:00.000Z")],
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
    const outcome = await signIn(testServices({ database, clock }), { headers: new Headers(), source: "seed-test" }, {
      email: DANA_WHITFIELD_EMAIL,
      password: PASSWORD,
    });
    expect(outcome.kind).toBe("refused");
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
});
