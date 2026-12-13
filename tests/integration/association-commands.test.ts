import { afterAll, describe, expect, it } from "vitest";

import { wordsFor } from "@/lib/words";
import {
  createAssociation,
  editAssociationRecord,
  launchSite,
  recordBudget,
  takeSiteOffline,
} from "@/server/associations/commands";
import { getAssociationRecord, listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { loadPublicSite } from "@/server/site/public-site";
import { MemoryTransport } from "@/server/mail/transport";
import { invitedManager, STAFF, uniqueSubdomain } from "./support";

const database = createDatabase();
const clock = new FakeClock(new Date("2026-11-16T15:00:00Z"));
const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock, mailer });

afterAll(() => database.close());

async function created(subdomain = uniqueSubdomain(), governingChapter?: "720" | "718") {
  const { associationId } = await run(createAssociation, STAFF, {
    legalName: "Test Lakes Homeowners' Association, Inc.",
    county: "Lee County",
    subdomain,
    demo: false,
    governingChapter,
  });
  return { associationId, subdomain };
}

/** An Association with a Manager who accepted an invitation. */
async function managed(governingChapter?: "720" | "718") {
  const association = await created(uniqueSubdomain(), governingChapter);
  const manager = await invitedManager({ run, mailer }, association.associationId);
  return { ...association, manager };
}

const HOMEPAGE = {
  displayName: "Test Lakes",
  firmName: "Test Management",
  firmPhone: "(239) 555-0100",
  homepageDescription: "A test community.",
};

describe("create Association", () => {
  it("creates the record and writes its audit entry in the same transaction", async () => {
    clock.set(new Date("2026-07-19T18:00:00Z"));
    const { associationId, subdomain } = await created();

    const record = await getAssociationRecord(database, associationId);
    expect(record).toMatchObject({
      legalName: "Test Lakes Homeowners' Association, Inc.",
      county: "Lee",
      timeZone: "America/New_York",
      subdomain,
      demo: false,
      governingChapter: "720",
      containsTimeshareUnits: false,
      displayName: null,
      fiscalYearStartMonth: 1,
      membersMeetingNoticeDays: 14,
      membersMeetingBylawsOwnRule: false,
      boardMeetingBylawsOwnRule: false,
      boardMeetingBylawsRuleSummary: null,
      financialReportBylawsDate: null,
      homepagePhoto: null,
      rosterParcelCount: null,
      websiteNoticeRuleAdoptedOn: null,
      siteStatus: "not_launched",
      budgets: [],
    });
    expect(record?.createdAt.toISOString()).toBe("2026-07-19T18:00:00.000Z");

    const audit = await listAuditEntries(database, associationId);
    expect(audit).toEqual([
      {
        occurredAt: new Date("2026-07-19T18:00:00Z"),
        actor: STAFF,
        command: "association.create",
        detail: {
          legalName: "Test Lakes Homeowners' Association, Inc.",
          county: "Lee",
          timeZone: "America/New_York",
          subdomain,
          demo: false,
          governingChapter: "720",
        },
      },
    ]);
  });

  it("records a condominium association's chapter", async () => {
    const { associationId } = await created(uniqueSubdomain(), "718");
    expect(await getAssociationRecord(database, associationId)).toMatchObject({
      governingChapter: "718",
      containsTimeshareUnits: false,
    });
    expect((await listAuditEntries(database, associationId))[0]?.detail).toMatchObject({ governingChapter: "718" });
  });

  it("refuses a chapter other than 720 or 718", async () => {
    const subdomain = uniqueSubdomain();
    await expect(
      run(createAssociation, STAFF, {
        legalName: "X",
        county: "Lee",
        subdomain,
        demo: false,
        governingChapter: "719" as "718",
      }),
    ).rejects.toThrow("The governing chapter is Chapter 720 or Chapter 718.");
    expect(await database.associationIdForSubdomain(subdomain)).toBeNull();
  });

  it("defaults the time zone from the county", async () => {
    const { associationId } = await run(createAssociation, STAFF, {
      legalName: "Pensacola Test HOA",
      county: "Escambia",
      subdomain: uniqueSubdomain(),
      demo: false,
    });
    expect((await getAssociationRecord(database, associationId))?.timeZone).toBe("America/Chicago");
  });

  it("is refused to a Manager, and nothing is written", async () => {
    const subdomain = uniqueSubdomain();
    await expect(
      run(createAssociation, { kind: "manager", id: STAFF.id, name: "Not Staff" }, { legalName: "X", county: "Lee", subdomain, demo: false }),
    ).rejects.toThrow(CommandRefused);
    expect(await database.associationIdForSubdomain(subdomain)).toBeNull();
  });

  it.each([
    ["a taken subdomain", "taken", /already in use/],
    ["a reserved subdomain", "app", /reserved/],
    ["a malformed subdomain", "Not Valid", /lower-case/],
  ])("refuses %s", async (_label, kind, message) => {
    const subdomain = kind === "taken" ? (await created()).subdomain : kind;
    await expect(
      run(createAssociation, STAFF, { legalName: "X", county: "Lee", subdomain, demo: false }),
    ).rejects.toThrow(message);
  });

  it("refuses a county outside Florida", async () => {
    await expect(
      run(createAssociation, STAFF, { legalName: "X", county: "Cook", subdomain: uniqueSubdomain(), demo: false }),
    ).rejects.toThrow(/not a Florida county/);
  });
});

describe("edit the Association record", () => {
  it("records each change with its old and new value", async () => {
    const { associationId, manager } = await managed();
    await run(editAssociationRecord, manager, {
      associationId,
      changes: { displayName: "  Test Lakes ", declaredParcelCount: 120, websiteNoticeRuleAdoptedOn: "2025-03-14" },
    });

    const record = await getAssociationRecord(database, associationId);
    expect(record).toMatchObject({
      displayName: "Test Lakes",
      declaredParcelCount: 120,
      websiteNoticeRuleAdoptedOn: "2025-03-14",
    });
    const last = (await listAuditEntries(database, associationId)).at(-1);
    expect(last).toMatchObject({
      actor: { kind: manager.kind, id: manager.id, name: manager.name },
      command: "association.edit_record",
      detail: {
        changes: {
          displayName: { from: null, to: "Test Lakes" },
          declaredParcelCount: { from: null, to: 120 },
          websiteNoticeRuleAdoptedOn: { from: null, to: "2025-03-14" },
        },
      },
    });
  });

  it("lets a condominium's Manager record that it contains timeshare units (D-258)", async () => {
    const { associationId, manager } = await managed("718");
    await run(editAssociationRecord, manager, { associationId, changes: { containsTimeshareUnits: true } });

    expect((await getAssociationRecord(database, associationId))?.containsTimeshareUnits).toBe(true);
    expect((await listAuditEntries(database, associationId)).at(-1)).toMatchObject({
      command: "association.edit_record",
      detail: { changes: { containsTimeshareUnits: { from: false, to: true } } },
    });
  });

  it("refuses timeshare units on a Chapter 720 Association", async () => {
    const { associationId, manager } = await managed();
    await expect(
      run(editAssociationRecord, manager, { associationId, changes: { containsTimeshareUnits: true } }),
    ).rejects.toThrow("Only a condominium association records whether it contains timeshare units.");
    expect((await getAssociationRecord(database, associationId))?.containsTimeshareUnits).toBe(false);
  });

  it("is refused to Mercurius Staff", async () => {
    const { associationId } = await created();
    await expect(
      run(editAssociationRecord, STAFF, { associationId, changes: { displayName: "Nope" } }),
    ).rejects.toThrow(/Mercurius Staff may not run association.edit_record/);
  });

  it("keeps every budget figure and reads the latest per fiscal year", async () => {
    clock.set(new Date("2026-11-16T15:00:00Z"));
    const { associationId, manager } = await managed();
    await run(recordBudget, manager, { associationId, fiscalYear: 2026, amountCents: 400_000_00 });
    await run(recordBudget, manager, { associationId, fiscalYear: 2026, amountCents: 412_000_00 });
    await run(recordBudget, manager, { associationId, fiscalYear: 2025, amountCents: 398_500_00 });

    clock.set(new Date("2026-11-17T15:00:00Z"));
    await run(recordBudget, manager, { associationId, fiscalYear: 2026, amountCents: 415_000_00 });

    // The latest figure per year, newest year first, with the earlier figures kept.
    const budgets = (await getAssociationRecord(database, associationId))?.budgets;
    expect(budgets).toEqual([
      {
        fiscalYear: 2026,
        amountCents: 415_000_00,
        recordedAt: new Date("2026-11-17T15:00:00Z"),
        earlier: [
          { amountCents: 412_000_00, recordedAt: new Date("2026-11-16T15:00:00Z") },
          { amountCents: 400_000_00, recordedAt: new Date("2026-11-16T15:00:00Z") },
        ],
      },
      { fiscalYear: 2025, amountCents: 398_500_00, recordedAt: new Date("2026-11-16T15:00:00Z"), earlier: [] },
    ]);
    const budgetEntries = (await listAuditEntries(database, associationId)).filter(
      (entry) => entry.command === "association.record_budget",
    );
    expect(budgetEntries.map((entry) => entry.detail)).toEqual([
      { fiscalYear: 2026, amountCents: 400_000_00, previousAmountCents: null },
      { fiscalYear: 2026, amountCents: 412_000_00, previousAmountCents: 400_000_00 },
      { fiscalYear: 2025, amountCents: 398_500_00, previousAmountCents: null },
      { fiscalYear: 2026, amountCents: 415_000_00, previousAmountCents: 412_000_00 },
    ]);
  });
});

describe("launch and the Public Site", () => {
  it("serves nothing until launch, serves the homepage when live, and nothing once offline", async () => {
    const { associationId, subdomain, manager } = await managed();
    await run(editAssociationRecord, manager, { associationId, changes: HOMEPAGE });
    expect(await loadPublicSite(database, subdomain)).toBeNull();

    await run(launchSite, manager, {
      associationId,
      authorisingDirector: "Pat Director",
      previousWebsite: { kind: "address", address: "testlakes.example.com" },
    });
    expect(await loadPublicSite(database, subdomain)).toEqual({
      associationId,
      timeZone: "America/New_York",
      displayName: "Test Lakes",
      description: "A test community.",
      photo: null,
      demo: false,
      chapter: "720",
      words: wordsFor("720"),
      firm: { name: "Test Management", address: null, phone: "(239) 555-0100", email: null },
    });
    expect(await getAssociationRecord(database, associationId)).toMatchObject({
      siteStatus: "live",
      previousWebsite: "testlakes.example.com",
    });

    await run(takeSiteOffline, manager, { associationId, authorisingDirector: "Pat Director", reason: "Testing" });
    expect(await loadPublicSite(database, subdomain)).toBeNull();
  });

  it("refuses launch until the homepage fields are filled", async () => {
    const { associationId, manager } = await managed();
    await expect(run(launchSite, manager, { associationId, authorisingDirector: "Pat Director" })).rejects.toThrow(
      /the name on the website, the Management Firm's name, a Management Firm telephone or e-mail/,
    );
  });

  it("refuses to take offline a site that isn't live", async () => {
    const { associationId, manager } = await managed();
    await expect(
      run(takeSiteOffline, manager, { associationId, authorisingDirector: "Pat Director", reason: "x" }),
    ).rejects.toThrow(/not live/);
  });

  it("serves nothing for an unknown subdomain", async () => {
    expect(await loadPublicSite(database, uniqueSubdomain("unknown"))).toBeNull();
  });
});

describe("the data module's Association scope", () => {
  it("shows a transaction only its own Association's rows", async () => {
    const a = await created();
    const b = await created();
    const seen = await database.inAssociation(a.associationId, (tx) =>
      tx.selectFrom("association").select("id").where("id", "in", [a.associationId, b.associationId]).execute(),
    );
    expect(seen).toEqual([{ id: a.associationId }]);

    const audit = await database.inAssociation(a.associationId, (tx) =>
      tx.selectFrom("auditLog").select("associationId").where("associationId", "=", b.associationId).execute(),
    );
    expect(audit).toEqual([]);
  });
});
