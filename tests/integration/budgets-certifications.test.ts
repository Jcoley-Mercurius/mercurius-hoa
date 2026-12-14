import { afterAll, describe, expect, it } from "vitest";

import { REDACTION_CHECKLIST, type CertificateKind, type UploadSection } from "@/lib/association-documents";
import {
  addAmendment,
  addAssociationDocument,
  addDirectorCertificate,
  addDirectorEntry,
  publishToOwnerArea,
  recordDirectorLeft,
  tickCopyOrNotice,
} from "@/server/association-documents/commands";
import { getAssociationDocumentDetail, getDirectorEntry, listAssociationDocuments } from "@/server/association-documents/queries";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { ownerAssociationDocuments, ownerDocumentFile } from "@/server/owner-area/association-documents";
import { fictionalPdf } from "@/seed/pdf";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 19: budgets, financial reports and director certifications (D-093,
 * D-094, D-097, D-098; L-26, L-27).
 *
 * - Each fiscal year's budget and financial report is its own document; owners
 *   see the leading year and "Earlier years" back 7 years, and a proposed budget
 *   as "Proposed <year>" until the adopted one is posted.
 * - Director certifications hold one entry per director: pending with a 90-day
 *   date, certificates added and posted, renewal due at 4 years, and "no longer
 *   serving", which takes their certificates out of the Owner Area.
 * - Adding an amendment, an adopted budget or a financial report creates a
 *   copy-or-notice duty, ticked "done on <date>"; posting never meets it.
 * - The section checklist follows the fiscal year, the financial report's
 *   90-day or bylaws' date and the certificate dates.
 */

const database = createDatabase();
// Monday 16 November 2026, 2:00 pm EST: fiscal year 2026 on a calendar year.
const NOW = new Date("2026-11-16T19:00:00Z");
const clock = new FakeClock(NOW);
const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

const PDF = fictionalPdf({ title: "Fictional document", paragraphs: ["For a test."] });
const days = (count: number) => new Date(NOW.getTime() + count * 24 * 60 * 60 * 1000);

async function association() {
  clock.set(NOW);
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Whitfield");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Lakeside Management", firmPhone: "(239) 555-0199" },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez" });

  const postedCopy = async (title: string) => ({
    uploadId: await upload(files, associationId, PDF, "application/pdf"),
    fileName: `${title}.pdf`,
  });
  const add = async (
    section: UploadSection,
    title: string,
    options: { fiscalYear?: number; proposed?: boolean; documentDate?: string } = {},
  ) =>
    run(addAssociationDocument, manager, {
      associationId,
      section,
      title,
      documentDate: options.documentDate ?? "2026-01-15",
      fiscalYear: options.fiscalYear,
      proposed: options.proposed,
      postedCopy: await postedCopy(title),
    });
  const publish = (documentId: string) =>
    run(publishToOwnerArea, manager, {
      associationId,
      record: { type: "association_document", documentId },
      authorisingDirector: "Ruth Alvarez",
      redactionConfirmed: REDACTION_CHECKLIST,
    });
  const addPosted = async (...args: Parameters<typeof add>) => {
    const { documentId } = await add(...args);
    await publish(documentId);
    return documentId;
  };
  const director = (directorName: string, tookOfficeOn: string, tookOfficeBy: "elected" | "appointed" = "elected") =>
    run(addDirectorEntry, manager, { associationId, directorName, tookOfficeOn, tookOfficeBy });
  const certificate = async (directorEntryId: string, certificateKind: CertificateKind, documentDate: string, title = "Certificate") =>
    run(addDirectorCertificate, manager, {
      associationId,
      directorEntryId,
      certificateKind,
      title,
      documentDate,
      postedCopy: await postedCopy(title),
    });
  const tick = (documentId: string, doneOn: string) => run(tickCopyOrNotice, manager, { associationId, documentId, doneOn });
  return { associationId, manager, add, publish, addPosted, director, certificate, tick, postedCopy };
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

const owners = async (associationId: string, at = clock.now()) =>
  Object.fromEntries((await ownerAssociationDocuments(database, associationId, at)).map((section) => [section.info.section, section]));
const statusOf = async (associationId: string, section: string, at = clock.now()) =>
  (await listAssociationDocuments(database, associationId, at)).checklist.find((item) => item.section === section)!.status;

describe("budgets and financial reports by fiscal year (D-098)", () => {
  it("are each uploaded for a fiscal year, one adopted budget, one proposed budget and one report per year", async () => {
    const { add } = await association();
    expect(await refusal(add("budgets", "Annual budget"))).toBe("Choose the fiscal year it is for.");
    expect(await refusal(add("rules", "Rules", { fiscalYear: 2026 }))).toBe("Only a budget or financial report has a fiscal year.");
    expect(await refusal(add("financial_reports", "Report", { fiscalYear: 2025, proposed: true }))).toBe(
      "Only a budget can be proposed.",
    );
    expect(await refusal(add("budgets", "Budget 2028", { fiscalYear: 2028 }))).toBe(
      "A budget can be for fiscal year 2027 at the latest.",
    );
    expect(await refusal(add("financial_reports", "Report 2026", { fiscalYear: 2026 }))).toBe(
      "Fiscal year 2026 hasn't ended, so it has no financial report yet.",
    );

    await add("budgets", "Annual budget 2026", { fiscalYear: 2026 });
    expect(await refusal(add("budgets", "Another budget 2026", { fiscalYear: 2026 }))).toBe(
      "Fiscal year 2026 already has an adopted budget. To correct its file, open it and use Replace.",
    );
    expect(await refusal(add("budgets", "Proposed budget 2026", { fiscalYear: 2026, proposed: true }))).toBe(
      "Fiscal year 2026's adopted budget is already uploaded.",
    );
    await add("budgets", "Proposed budget 2027", { fiscalYear: 2027, proposed: true });
    expect(await refusal(add("budgets", "Proposed again 2027", { fiscalYear: 2027, proposed: true }))).toBe(
      "Fiscal year 2027 already has a proposed budget. To correct its file, open it and use Replace.",
    );
    await add("financial_reports", "Financial report 2025", { fiscalYear: 2025 });
    expect(await refusal(add("financial_reports", "Report again 2025", { fiscalYear: 2025 }))).toBe(
      "Fiscal year 2025 already has a financial report. To correct its file, open it and use Replace.",
    );
  });

  it("show owners the leading year, then earlier years back 7 years only, and a proposed budget until adopted", async () => {
    const { associationId, addPosted } = await association();
    for (const year of [2018, 2019, 2024, 2025, 2026]) await addPosted("budgets", `Annual budget ${year}`, { fiscalYear: year });
    await addPosted("budgets", "Proposed budget 2027", { fiscalYear: 2027, proposed: true });
    for (const year of [2018, 2019, 2025]) await addPosted("financial_reports", `Financial report ${year}`, { fiscalYear: year });

    const shown = (entries: { fiscalYear: number; adopted: { title: string } | null; proposed: { title: string } | null }[]) =>
      entries.map((entry) => [entry.fiscalYear, entry.adopted?.title ?? entry.proposed?.title ?? null, entry.proposed !== null]);
    const { budgets, financial_reports: reports } = await owners(associationId);
    expect(shown(budgets!.fiscalYears!.current)).toEqual([
      [2027, "Proposed budget 2027", true],
      [2026, "Annual budget 2026", false],
    ]);
    // 2018 is more than 7 years before fiscal year 2026: it stays in the Workspace.
    expect(shown(budgets!.fiscalYears!.earlier)).toEqual([
      [2025, "Annual budget 2025", false],
      [2024, "Annual budget 2024", false],
      [2019, "Annual budget 2019", false],
    ]);
    expect(budgets!.fiscalYears!.current[1]!.months).toBe("January to December 2026");
    expect(shown(reports!.fiscalYears!.current)).toEqual([[2025, "Financial report 2025", false]]);
    expect(shown(reports!.fiscalYears!.earlier)).toEqual([[2019, "Financial report 2019", false]]);

    // The adopted 2027 budget replaces the proposed one in the Owner Area.
    await addPosted("budgets", "Annual budget 2027", { fiscalYear: 2027 });
    expect(shown((await owners(associationId)).budgets!.fiscalYears!.current)).toEqual([
      [2027, "Annual budget 2027", false],
      [2026, "Annual budget 2026", false],
    ]);

    // A year later 2019 has gone too.
    const nextYear = new Date("2027-01-04T15:00:00Z");
    expect(shown((await owners(associationId, nextYear)).budgets!.fiscalYears!.earlier).map(([year]) => year)).toEqual([
      2026, 2025, 2024,
    ]);
  });

  it("are Out of date on the checklist from the fiscal year's start, or the day after the report's due date", async () => {
    const { associationId, manager, addPosted, add } = await association();
    expect(await statusOf(associationId, "budgets")).toEqual({ kind: "missing" });

    // A proposed budget alone doesn't count.
    await addPosted("budgets", "Proposed budget 2026", { fiscalYear: 2026, proposed: true });
    expect(await statusOf(associationId, "budgets")).toEqual({ kind: "missing" });
    await addPosted("budgets", "Annual budget 2026", { fiscalYear: 2026 });
    expect(await statusOf(associationId, "budgets")).toEqual({ kind: "posted" });
    expect(await statusOf(associationId, "budgets", new Date("2027-01-01T15:00:00Z"))).toEqual({
      kind: "out_of_date",
      reason: "No budget posted for fiscal year 2027, which began January 1, 2027",
    });

    await addPosted("financial_reports", "Financial report 2024", { fiscalYear: 2024 });
    expect(await statusOf(associationId, "financial_reports")).toEqual({
      kind: "out_of_date",
      reason: "No financial report posted for fiscal year 2025, due March 31, 2026",
    });
    // The bylaws set their own date: November 30, so the 2025 report isn't due yet.
    await run(editAssociationRecord, manager, {
      associationId,
      changes: { financialReportBylawsDate: { month: 11, day: 30 } },
    });
    expect(await statusOf(associationId, "financial_reports")).toEqual({ kind: "posted" });
    expect(await statusOf(associationId, "financial_reports", new Date("2026-12-01T15:00:00Z"))).toEqual({
      kind: "out_of_date",
      reason: "No financial report posted for fiscal year 2025, due November 30, 2026",
    });
    // Uploaded but not published doesn't count.
    await add("financial_reports", "Financial report 2025", { fiscalYear: 2025 });
    expect(await statusOf(associationId, "financial_reports", new Date("2026-12-01T15:00:00Z"))).toMatchObject({
      kind: "out_of_date",
    });
  });
});

describe("copy-or-notice duties (D-097; L-26)", () => {
  it("are created by an amendment, an adopted budget and a financial report, never met by posting, and ticked done", async () => {
    const { associationId, manager, add, addPosted, publish, tick, postedCopy } = await association();
    const bylaws = await addPosted("bylaws", "Bylaws", { documentDate: "2004-03-15" });
    const { documentId: amendment } = await run(addAmendment, manager, {
      associationId,
      baseDocumentId: bylaws,
      title: "Third Amendment to the Bylaws",
      documentDate: "2026-11-05",
      postedCopy: await postedCopy("Third Amendment"),
    });
    const { documentId: budget } = await add("budgets", "Annual budget 2027", { fiscalYear: 2027 });
    await add("budgets", "Proposed budget 2026", { fiscalYear: 2026, proposed: true });
    const { documentId: report } = await add("financial_reports", "Financial report 2025", { fiscalYear: 2025 });
    await add("rules", "Rules and Regulations");

    // Posting doesn't meet the duty.
    await publish(amendment);
    const listed = async () =>
      (await listAssociationDocuments(database, associationId, clock.now())).duties.map((duty) => [
        duty.title,
        duty.citation,
        duty.dueOn,
        duty.done?.doneOn ?? null,
      ]);
    expect(await listed()).toEqual([
      // Added 120 days after the 2025 year ended, so due at once (§ 720.303(7)).
      ["Financial report 2025", "§ 720.303(7)", "2026-04-30", null],
      ["Third Amendment to the Bylaws", "§ 720.306(1)(b)", "2026-12-05", null],
      ["Annual budget 2027", "§ 720.303(6)(a)", "2027-01-01", null],
    ]);

    expect(await refusal(tick(bylaws, "2026-11-16"))).toBe(
      "Only an amendment, an adopted budget or a financial report has a copy-or-notice duty.",
    );
    expect(await refusal(tick(amendment, "2026-11-17"))).toBe(
      "The date the copies or notice went to members can't be after today.",
    );
    expect(await refusal(tick(amendment, "not a date"))).toBe("Enter the date the copies or notice went to members.");
    expect(await tick(amendment, "2026-11-12")).toEqual({ doneOn: "2026-11-12", affidavitDocumentId: null, affidavitPublished: false });
    expect(await refusal(tick(amendment, "2026-11-13"))).toBe(
      "“Third Amendment to the Bylaws” is already ticked done on November 12, 2026.",
    );
    await tick(report, "2026-11-16");

    // Open ones first by due date, then those done.
    expect(await listed()).toEqual([
      ["Annual budget 2027", "§ 720.303(6)(a)", "2027-01-01", null],
      ["Financial report 2025", "§ 720.303(7)", "2026-04-30", "2026-11-16"],
      ["Third Amendment to the Bylaws", "§ 720.306(1)(b)", "2026-12-05", "2026-11-12"],
    ]);
    const detail = await getAssociationDocumentDetail(database, associationId, budget, clock.now());
    expect(detail!.duty).toMatchObject({
      description: "Copy, or notice that it is available, to each member by January 1, 2027",
      done: null,
    });
    const [entry] = (await listAuditEntries(database, associationId)).filter((e) => e.command === "copy_or_notice.done");
    expect(entry).toMatchObject({
      actor: { kind: "manager", name: "Dana Whitfield" },
      detail: { documentId: amendment, title: "Third Amendment to the Bylaws", doneOn: "2026-11-12" },
    });
  });
});

describe("director certifications (D-093; L-27)", () => {
  it("hold one entry per director, pending with its 90-day date until a certificate is added", async () => {
    const { associationId, director, add } = await association();
    expect(await refusal(director("  ", "2026-10-07"))).toBe("The director's name is required.");
    expect(await refusal(director("Tasha Brooks", "2026-11-17", "appointed"))).toBe(
      "The date the director was appointed can't be after today.",
    );
    const { directorEntryId, certificateDueOn } = await director("Tasha Brooks", "2026-10-07", "appointed");
    expect(certificateDueOn).toBe("2027-01-05");
    expect(await refusal(director("Tasha Brooks", "2026-10-07"))).toBe("Tasha Brooks already has an entry.");
    expect(await getDirectorEntry(database, associationId, directorEntryId, clock.now())).toMatchObject({
      directorName: "Tasha Brooks",
      tookOfficeOn: "2026-10-07",
      tookOfficeBy: "appointed",
      standing: { kind: "pending", dueOn: "2027-01-05" },
      certificates: [],
    });
    // Certificates come from the entry, never from the general upload.
    expect(await refusal(add("director_certifications", "Certificate"))).toBe(
      "Add a director certificate from the director's entry under Director certifications.",
    );
    const [entry] = (await listAuditEntries(database, associationId)).filter((e) => e.command === "director_entry.add");
    expect(entry).toMatchObject({ detail: { directorEntryId, directorName: "Tasha Brooks", tookOfficeBy: "appointed" } });
  });

  it("post certificates under their director, renewal due at 4 years, and leave the Owner Area when the director stops serving", async () => {
    const { associationId, manager, director, certificate, publish } = await association();
    const marjorie = (await director("Marjorie Keane", "2023-03-09")).directorEntryId;
    const tasha = (await director("Tasha Brooks", "2026-10-07", "appointed")).directorEntryId;
    expect(await statusOf(associationId, "director_certifications")).toEqual({ kind: "missing" });

    expect(await refusal(certificate(marjorie, "education", "2026-11-17"))).toBe(
      "The certificate's completion date can't be after today.",
    );
    const education = await certificate(marjorie, "education", "2023-05-10", "Marjorie Keane: director education certificate");
    const continuing = await certificate(marjorie, "continuing_education", "2026-04-22", "Marjorie Keane: continuing-education certificate");
    await publish(education.documentId);
    await publish(continuing.documentId);
    expect((await getDirectorEntry(database, associationId, marjorie, clock.now()))!.standing).toEqual({
      kind: "certified",
      certifiedOn: "2023-05-10",
      renewalDueOn: "2027-05-10",
    });

    // Owners see each serving director with their certificates, education first.
    const directorsShown = async (at = clock.now()) =>
      (await owners(associationId, at)).director_certifications!.directors!.map((shown) => [
        shown.name,
        shown.certificates.map((posted) => [posted.title, posted.certificateKind, posted.documentDate]),
      ]);
    expect(await directorsShown()).toEqual([
      [
        "Marjorie Keane",
        [
          ["Marjorie Keane: director education certificate", "education", "2023-05-10"],
          ["Marjorie Keane: continuing-education certificate", "continuing_education", "2026-04-22"],
        ],
      ],
    ]);

    // Tasha Brooks is pending until January 5, 2027; Marjorie Keane's renewal is due May 10, 2027.
    expect(await statusOf(associationId, "director_certifications")).toEqual({ kind: "posted" });
    expect(await statusOf(associationId, "director_certifications", new Date("2027-01-06T15:00:00Z"))).toEqual({
      kind: "out_of_date",
      reason: "Tasha Brooks's certificate was due January 5, 2027",
    });
    expect(await statusOf(associationId, "director_certifications", new Date("2027-05-11T15:00:00Z"))).toEqual({
      kind: "out_of_date",
      reason:
        "Tasha Brooks's certificate was due January 5, 2027; Marjorie Keane's certificate renewal was due May 10, 2027",
    });

    // Marjorie Keane leaves: her certificates leave the Owner Area, stay in the Workspace, and can't be published or added to.
    clock.set(days(1));
    expect(await refusal(run(recordDirectorLeft, manager, { associationId, directorEntryId: marjorie, leftOn: "2023-01-01" }))).toBe(
      "The last day the director served can't be before they took office, March 9, 2023.",
    );
    await run(recordDirectorLeft, manager, { associationId, directorEntryId: marjorie, leftOn: "2026-11-17" });
    expect(await refusal(run(recordDirectorLeft, manager, { associationId, directorEntryId: marjorie, leftOn: "2026-11-17" }))).toBe(
      "Marjorie Keane is no longer serving.",
    );
    expect(await directorsShown()).toEqual([]);
    expect((await owners(associationId)).director_certifications!.documents).toEqual([]);
    expect(await ownerDocumentFile(database, files, associationId, education.documentVersionId, clock.now())).toBeNull();
    const kept = (await getDirectorEntry(database, associationId, marjorie, clock.now()))!;
    expect(kept.standing).toEqual({ kind: "no_longer_serving", leftOn: "2026-11-17" });
    expect(kept.certificates.map((kept) => kept.ownerArea)).toEqual([
      { kind: "director_left", version: 1, leftOn: "2026-11-17" },
      { kind: "director_left", version: 1, leftOn: "2026-11-17" },
    ]);
    expect(await refusal(certificate(marjorie, "education", "2026-11-01"))).toBe("Marjorie Keane is no longer serving.");

    // Only serving directors count: Tasha Brooks, still pending, with nothing posted.
    expect(await statusOf(associationId, "director_certifications")).toEqual({ kind: "missing" });
    const tashaCertificate = await certificate(tasha, "education", "2026-11-10", "Tasha Brooks: director education certificate");
    await publish(tashaCertificate.documentId);
    expect(await statusOf(associationId, "director_certifications", new Date("2027-01-06T15:00:00Z"))).toEqual({
      kind: "posted",
    });

    // She can serve again later, as a new entry.
    const again = await director("Marjorie Keane", "2026-11-17");
    expect((await getDirectorEntry(database, associationId, again.directorEntryId, clock.now()))!.standing.kind).toBe("pending");
  });

  it("refuses to publish a certificate of a director no longer serving", async () => {
    const { associationId, manager, director, certificate, publish } = await association();
    const { directorEntryId } = await director("Gene Holloway", "2022-03-10");
    const { documentId } = await certificate(directorEntryId, "education", "2022-05-02");
    await run(recordDirectorLeft, manager, { associationId, directorEntryId, leftOn: "2026-11-16" });
    expect(await refusal(publish(documentId))).toBe("Gene Holloway is no longer serving, so their certificates aren't posted.");
  });
});
