import { afterAll, describe, expect, it, vi } from "vitest";

import { CONDOMINIUM_REDACTION_CHECKLIST, REDACTION_CHECKLIST, type CertificateKind } from "@/lib/association-documents";
import {
  addAmendment,
  addAssociationDocument,
  addDirectorCertificate,
  addDirectorEntry,
  publishToOwnerArea,
  tickCopyOrNotice,
} from "@/server/association-documents/commands";
import { getAssociationDocumentDetail, getDirectorEntry, listAssociationDocuments } from "@/server/association-documents/queries";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { FakeDomainHosting } from "@/server/domains/hosting";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { ownerAssociationDocuments } from "@/server/owner-area/association-documents";
import { listReminders } from "@/server/reminders/queries";
import { changeGoverningChapter } from "@/server/staff-console/associations";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { addStaffLogin } from "@/server/staff-console/logins";
import { createStaffServices, type SignedInStaff } from "@/server/staff-console/services";
import { fictionalPdf } from "@/seed/pdf";
import { createTestAssociation, invitedManager, PASSWORD, uniqueEmail, upload } from "./support";

/**
 * Ticket #173: a condominium's director certification, financial report and
 * copy-or-notice duties (D-282, D-283).
 *
 * - A condominium director's entry takes the written certification as well as
 *   the education certificate; S6 names whatever is missing, due 90 days after
 *   taking office or after a correction to Chapter 718 (§ 718.112(2)(d)5.b.).
 * - C3 is ticked with the delivery affidavit: Published under Affidavits while
 *   the site is live, saved there for S12 before launch (§ 718.111(13)).
 * - A condominium has no C1 or C2; after a correction, open duties follow the
 *   new chapter and ticked ones stay.
 */

vi.setConfig({ testTimeout: 60_000 });

const database = createDatabase();
const staffDatabase = createStaffConsoleDatabase();
afterAll(async () => {
  await database.close();
  await staffDatabase.close();
});

// Wednesday 2 December 2026, 10:00 am EST: fiscal year 2026 on a calendar year.
const NOW = new Date("2026-12-02T15:00:00Z");
const PDF = fictionalPdf({ title: "Fictional record", paragraphs: ["For a test."] });

async function association(governingChapter: "720" | "718", { launch = true } = {}) {
  const clock = new FakeClock(NOW);
  const mailer = new MemoryTransport();
  const files = createFileStore();
  const run = createCommandRunner({ database, clock, mailer, files });
  const { associationId } = await createTestAssociation(run, { governingChapter });
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Whitfield");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Lakeside Management", firmPhone: "(239) 555-0199" },
  });
  const launchNow = () => run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez" });
  if (launch) await launchNow();

  const pdf = async (name: string) => ({ uploadId: await upload(files, associationId, PDF, "application/pdf"), fileName: `${name}.pdf` });
  const director = async (name: string, tookOfficeOn: string) =>
    (await run(addDirectorEntry, manager, { associationId, directorName: name, tookOfficeOn, tookOfficeBy: "elected" })).directorEntryId;
  const certificate = async (directorEntryId: string, certificateKind: CertificateKind, documentDate: string) =>
    run(addDirectorCertificate, manager, {
      associationId,
      directorEntryId,
      certificateKind,
      title: `${certificateKind} certificate`,
      documentDate,
      postedCopy: await pdf(certificateKind),
    });
  const report = async (fiscalYear: number, documentDate: string) =>
    (
      await run(addAssociationDocument, manager, {
        associationId,
        section: "financial_reports",
        title: `Financial report ${fiscalYear}`,
        documentDate,
        fiscalYear,
        postedCopy: await pdf(`report-${fiscalYear}`),
      })
    ).documentId;
  const budget = async (fiscalYear: number) =>
    (
      await run(addAssociationDocument, manager, {
        associationId,
        section: "budgets",
        title: `Budget ${fiscalYear}`,
        documentDate: "2026-11-20",
        fiscalYear,
        postedCopy: await pdf(`budget-${fiscalYear}`),
      })
    ).documentId;
  const amendment = async () => {
    const { documentId: baseDocumentId } = await run(addAssociationDocument, manager, {
      associationId,
      section: "declaration",
      title: "Declaration",
      documentDate: "2001-04-02",
      postedCopy: await pdf("declaration"),
    });
    return (
      await run(addAmendment, manager, {
        associationId,
        baseDocumentId,
        title: "First amendment",
        documentDate: "2026-11-25",
        postedCopy: await pdf("amendment"),
      })
    ).documentId;
  };
  const affidavit = async (overrides: Record<string, unknown> = {}) => ({
    uploadId: await upload(files, associationId, PDF, "application/pdf"),
    fileName: "delivery-affidavit.pdf",
    signedOn: "2026-12-01",
    authorisingDirector: "Ruth Alvarez",
    redactionConfirmed: governingChapter === "718" ? CONDOMINIUM_REDACTION_CHECKLIST : REDACTION_CHECKLIST,
    ...overrides,
  });
  const tick = (documentId: string, withAffidavit: Awaited<ReturnType<typeof affidavit>> | null = null) =>
    run(tickCopyOrNotice, manager, { associationId, documentId, doneOn: "2026-12-01", affidavit: withAffidavit });
  const workspace = () => listAssociationDocuments(database, associationId, clock.now());
  const reminders = () => listReminders(database, associationId, clock.now());

  const services = createStaffServices({ database: staffDatabase, clock, mailer, hosting: new FakeDomainHosting() });
  const name = "Sam Staff";
  const email = uniqueEmail("staff", "mercuriusmarketplace.com");
  const staff: SignedInStaff = { id: await addStaffLogin({ name, email, password: PASSWORD }), name, email, twoFactorEnabled: true };
  const correct = (to: "720" | "718") =>
    changeGoverningChapter(services, staff, associationId, {
      governingChapter: to,
      reason: "The Association was set up under the wrong chapter.",
    });

  return {
    associationId,
    clock,
    run,
    manager,
    launchNow,
    director,
    certificate,
    report,
    budget,
    amendment,
    affidavit,
    tick,
    workspace,
    reminders,
    correct,
  };
}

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

describe("a condominium director's certification (§ 718.112(2)(d)5.b.; D-282)", () => {
  it("takes the written certification, posted and kept like the other certificates, and S6 names what is missing", async () => {
    const { associationId, run, manager, director, certificate, reminders, clock } = await association("718");
    const tasha = await director("Tasha Brooks", "2026-10-07");

    expect((await reminders()).filter((r) => r.code === "S6").map((r) => [r.title, r.due])).toEqual([
      ["Add the director's written certification and education certificate", { kind: "date", on: "2027-01-05" }],
    ]);
    expect((await getDirectorEntry(database, associationId, tasha, clock.now()))!.standing).toEqual({
      kind: "pending",
      dueOn: "2027-01-05",
      missing: ["written_certification", "education"],
    });

    const { documentId } = await certificate(tasha, "written_certification", "2026-10-10");
    expect((await reminders()).filter((r) => r.code === "S6").map((r) => r.title)).toEqual(["Add the director's education certificate"]);

    await run(publishToOwnerArea, manager, {
      associationId,
      record: { type: "association_document", documentId },
      authorisingDirector: "Ruth Alvarez",
      redactionConfirmed: CONDOMINIUM_REDACTION_CHECKLIST,
    });
    const owners = await ownerAssociationDocuments(database, associationId, NOW);
    const section = owners.find((line) => line.info.section === "director_certifications")!;
    expect(section.directors?.map((entry) => [entry.name, entry.certificates.map((c) => c.certificateKind)])).toEqual([
      ["Tasha Brooks", ["written_certification"]],
    ]);
    const detail = await getAssociationDocumentDetail(database, associationId, documentId, clock.now());
    expect(detail!.document.disposal).toEqual({ kind: "after_currency_ends", years: 7 });

    await certificate(tasha, "education", "2026-10-20");
    expect((await reminders()).filter((r) => r.code === "S6")).toEqual([]);
    expect((await getDirectorEntry(database, associationId, tasha, clock.now()))!.standing).toEqual({
      kind: "certified",
      certifiedOn: "2026-10-20",
      renewalDueOn: "2033-10-20",
      written: { on: "2026-10-10", renewalDueOn: "2033-10-10" },
    });
  });

  it("keeps a certificate dated more than 1 year before taking office, without clearing S6", async () => {
    const { associationId, director, certificate, reminders, clock } = await association("718");
    const tasha = await director("Tasha Brooks", "2026-10-07");
    await certificate(tasha, "written_certification", "2025-10-06");
    await certificate(tasha, "education", "2026-10-20");
    expect((await reminders()).filter((r) => r.code === "S6").map((r) => r.title)).toEqual(["Add the director's written certification"]);
    expect((await getDirectorEntry(database, associationId, tasha, clock.now()))!.certificates).toHaveLength(2);
  });

  it("is refused for a Chapter 720 director, whose entry and lines don't change", async () => {
    const { director, certificate, reminders } = await association("720");
    const tasha = await director("Tasha Brooks", "2026-10-07");
    expect(await refusal(certificate(tasha, "written_certification", "2026-10-10"))).toBe(
      "Only a condominium director files a written certification (§ 718.112(2)(d)5.b.).",
    );
    expect((await reminders()).filter((r) => r.code === "S6").map((r) => r.title)).toEqual(["Add the director's education certificate"]);
  });

  it("puts S6 90 days after a correction to Chapter 718, and asks for nothing more once corrected back", async () => {
    const { director, certificate, reminders, correct, clock } = await association("720");
    const tasha = await director("Tasha Brooks", "2026-06-01");
    await certificate(tasha, "education", "2026-06-15");
    expect((await reminders()).filter((r) => r.code === "S6")).toEqual([]);

    clock.set(new Date("2026-12-10T15:00:00Z"));
    await correct("718");
    expect((await reminders()).filter((r) => r.code === "S6").map((r) => [r.title, r.due, r.group])).toEqual([
      ["Add the director's written certification", { kind: "date", on: "2027-03-10" }, "later"],
    ]);

    await certificate(tasha, "written_certification", "2026-12-10");
    await correct("720");
    // The written certification stays on the entry, and no line asks for one.
    expect((await reminders()).filter((r) => /^S[678]$/.test(r.code))).toEqual([]);
  });
});

describe("a condominium's financial report copy or notice, ticked with its affidavit (§ 718.111(13); D-283)", () => {
  it("is due 21 days after the report's date, and refused without the affidavit", async () => {
    const { associationId, report, tick, workspace, clock } = await association("718");
    const reportId = await report(2025, "2026-03-01");
    expect((await workspace()).duties).toMatchObject([
      { documentId: reportId, citation: "§ 718.111(13)", dueOn: "2026-03-22", needsAffidavit: true, done: null },
    ]);
    expect(await refusal(tick(reportId))).toBe(
      "Choose the signed delivery affidavit's PDF. A condominium's delivery is proved by an officer's or director's affidavit (§ 718.111(13)).",
    );
    expect((await getAssociationDocumentDetail(database, associationId, reportId, clock.now()))!.duty!.done).toBeNull();
  });

  it("Publishes the affidavit under Affidavits after launch, in the same step", async () => {
    const { associationId, report, tick, affidavit, workspace, reminders } = await association("718");
    const reportId = await report(2025, "2026-11-25");
    expect((await reminders()).filter((r) => r.code === "C3").map((r) => r.title)).toEqual([
      "Send each Unit Owner a copy of the financial report, or notice it is available, then tick it done with the delivery affidavit",
    ]);

    expect(await refusal(tick(reportId, await affidavit({ redactionConfirmed: [] })))).toMatch(/^Confirm every item/);
    const { affidavitDocumentId, affidavitPublished } = await tick(reportId, await affidavit());
    expect(affidavitPublished).toBe(true);

    const listing = await workspace();
    expect(listing.duties[0]!.done).toMatchObject({
      doneOn: "2026-12-01",
      affidavit: { documentId: affidavitDocumentId, title: "Affidavit of financial report delivery: fiscal year 2025" },
    });
    const filed = listing.sections.find((line) => line.info.section === "affidavits")!.documents;
    expect(filed.map((document) => [document.title, document.documentDate, document.ownerArea.kind])).toEqual([
      ["Affidavit of financial report delivery: fiscal year 2025", "2026-12-01", "shown"],
    ]);
    expect(filed[0]!.publication).toMatchObject({ authorisingDirector: "Ruth Alvarez", redactionConfirmed: CONDOMINIUM_REDACTION_CHECKLIST });
    const owners = await ownerAssociationDocuments(database, associationId, NOW);
    expect(owners.find((line) => line.info.section === "affidavits")!.documents.map((document) => document.title)).toEqual([
      "Affidavit of financial report delivery: fiscal year 2025",
    ]);
    expect((await reminders()).filter((r) => r.code === "C3" || r.record.id === affidavitDocumentId)).toEqual([]);

    const [entry] = (await listAuditEntries(database, associationId)).filter((audit) => audit.command === "copy_or_notice.done");
    expect(entry?.detail).toMatchObject({ documentId: reportId, affidavit: { section: "affidavits", signedOn: "2026-12-01" } });
  });

  it("saves the affidavit under Affidavits before launch, and S12 asks for it once launched", async () => {
    const { report, tick, affidavit, workspace, reminders, launchNow } = await association("718", { launch: false });
    const reportId = await report(2025, "2026-11-25");
    const { affidavitDocumentId, affidavitPublished } = await tick(
      reportId,
      await affidavit({ authorisingDirector: null, redactionConfirmed: [] }),
    );
    expect(affidavitPublished).toBe(false);
    const filed = (await workspace()).sections.find((line) => line.info.section === "affidavits")!.documents;
    expect(filed.map((document) => [document.id, document.ownerArea.kind])).toEqual([[affidavitDocumentId, "not_published"]]);

    await launchNow();
    expect((await reminders()).filter((r) => r.record.id === affidavitDocumentId).map((r) => [r.code, r.due])).toEqual([
      ["S12", { kind: "date", on: "2026-12-31" }],
    ]);
  });
});

describe("no C1 or C2 for a condominium, and open duties follow a correction (D-283)", () => {
  it("gives a condominium's amendment and budget no duty, and refuses to tick one", async () => {
    const { amendment, budget, tick, workspace, reminders } = await association("718");
    const amendmentId = await amendment();
    await budget(2027);
    expect((await workspace()).duties).toEqual([]);
    expect((await reminders()).filter((r) => /^C/.test(r.code))).toEqual([]);
    expect(await refusal(tick(amendmentId))).toBe(
      "A condominium has no duty to send copies of an adopted amendment (§ 718.110; § 718.112(2)(e)–(f)).",
    );
  });

  it("drops open C1 and C2 on a correction to 718, keeps ticked ones, and moves C3 to the new clock; and back again", async () => {
    const { amendment, budget, report, tick, affidavit, workspace, reminders, correct } = await association("720");
    const amendmentId = await amendment();
    const budgetId = await budget(2027);
    const reportId = await report(2025, "2026-03-01");
    await tick(budgetId);
    const codes = async () => (await reminders()).filter((r) => /^C/.test(r.code)).map((r) => `${r.code}:${r.record.id}`).sort();
    expect(await codes()).toEqual([`C1:${amendmentId}`, `C3:${reportId}`].sort());

    await correct("718");
    expect(await codes()).toEqual([`C3:${reportId}`]);
    const duties = (await workspace()).duties;
    expect(duties.map((duty) => [duty.documentId, duty.citation, duty.needsAffidavit, duty.done === null])).toEqual([
      [reportId, "§ 718.111(13)", true, true],
      [budgetId, "§ 720.303(6)(a)", false, false],
    ]);
    expect(duties[0]!.dueOn).toBe("2026-03-22");

    await correct("720");
    expect(await codes()).toEqual([`C1:${amendmentId}`, `C3:${reportId}`].sort());
    const [reportDuty] = (await workspace()).duties.filter((duty) => duty.documentId === reportId);
    expect(reportDuty).toMatchObject({ citation: "§ 720.303(7)", needsAffidavit: false });
    // Chapter 720's C3 takes no affidavit.
    expect((await tick(reportId, await affidavit())).affidavitDocumentId).toBeNull();
  });
});
