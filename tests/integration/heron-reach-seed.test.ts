import { afterAll, describe, expect, it } from "vitest";

import { getAssociationRecord, listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { loadPublicPhoto, loadPublicSite } from "@/server/site/public-site";
import { managedAssociations } from "@/server/people/invitations";
import { signIn } from "@/server/people/sign-in";
import { DANA_WHITFIELD, DANA_WHITFIELD_EMAIL, HERON_REACH, MORGAN_REYES, seedHeronReach } from "@/seed/heron-reach";
import { PASSWORD, testServices, uniqueEmail, uniqueSubdomain } from "./support";

const database = createDatabase();
afterAll(() => database.close());

// R pinned: 16 November 2026, 14:00 US Eastern (EST, so 19:00Z).
const R = new Date("2026-11-16T19:00:00Z");

describe("Heron Reach seed", () => {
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

    const audit = await listAuditEntries(database, associationId);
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
