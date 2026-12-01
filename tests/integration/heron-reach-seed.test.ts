import { afterAll, describe, expect, it } from "vitest";

import { getAssociationRecord, listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { createDatabase } from "@/server/db/database";
import { loadPublicSite } from "@/server/site/public-site";
import { DANA_WHITFIELD, MORGAN_REYES, seedHeronReach } from "@/seed/heron-reach";
import { uniqueSubdomain } from "./support";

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
      bylawsSetOwnNoticeRule: false,
      websiteNoticeRuleAdoptedOn: null,
      longerRetentionYears: null,
      subdomain,
      demo: true,
      siteStatus: "live",
      previousWebsite: "none",
    });

    const audit = await listAuditEntries(database, associationId);
    expect(audit.map((e) => [e.command, e.actor.name, e.occurredAt.toISOString()])).toEqual([
      // R−120, R−119 and R−90 at 14:00 Eastern, which is EDT (18:00Z) before 1 November.
      ["association.create", MORGAN_REYES.name, "2026-07-19T18:00:00.000Z"],
      ["association.edit_record", DANA_WHITFIELD.name, "2026-07-20T18:00:00.000Z"],
      ["association.record_budget", DANA_WHITFIELD.name, "2026-07-20T18:00:00.000Z"],
      ["association.record_budget", DANA_WHITFIELD.name, "2026-07-20T18:00:00.000Z"],
      ["association.launch", DANA_WHITFIELD.name, "2026-08-18T18:00:00.000Z"],
    ]);
    expect(audit.at(-1)?.detail).toEqual({ authorisingDirector: "Marjorie Keane", previousWebsite: "none" });

    expect(await loadPublicSite(database, subdomain)).toMatchObject({ displayName: "Heron Reach", demo: true });
  });
});
