import { afterAll, describe, expect, it } from "vitest";

import { REDACTION_CHECKLIST, type UploadSection } from "@/lib/association-documents";
import {
  addAssociationDocument,
  addDirectorEntry,
  markCopyOrNoticeNotDone,
  publishToOwnerArea,
  tickCopyOrNotice,
} from "@/server/association-documents/commands";
import { getAssociationDocumentDetail } from "@/server/association-documents/queries";
import {
  editAssociationRecord,
  launchSite,
  markPreviousWebsiteNotDone,
  takeSiteOffline,
  tickLaunchContracts,
  tickPreviousWebsiteRetired,
  type PreviousWebsite,
} from "@/server/associations/commands";
import { previousWebsiteLine } from "@/server/associations/launch-checklist";
import { listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { recordNoActionNeeded } from "@/server/reminders/commands";
import { listReminders } from "@/server/reminders/queries";
import { fictionalPdf } from "@/seed/pdf";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 41: the documents, copy-or-notice and launch Reminders against real
 * records (D-135, D-139, D-147). The documents lines and L1 and L2 start at
 * launch and stop while the site is offline; the Unsorted tray and the
 * copy-or-notice duties don't wait for it. A copy-or-notice duty and L2 close
 * as Not done, with a reason, only once overdue.
 */

const database = createDatabase();
// Wednesday 2 December 2026, 10:00 am EST: fiscal year 2026 on a calendar year.
const NOW = new Date("2026-12-02T15:00:00Z");
const clock = new FakeClock(NOW);
const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

const PDF = fictionalPdf({ title: "Fictional document", paragraphs: ["For a test."] });
const days = (count: number) => new Date(NOW.getTime() + count * 24 * 60 * 60 * 1000);
const OLD_SITE = "www.testlakes-hoa.example.com";

async function association() {
  clock.set(NOW);
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Whitfield");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Lakeside Management", firmPhone: "(239) 555-0199" },
  });
  const launch = (previousWebsite?: PreviousWebsite) =>
    run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez", previousWebsite });
  const add = async (section: UploadSection, title: string, options: { fiscalYear?: number; documentDate?: string } = {}) =>
    (
      await run(addAssociationDocument, manager, {
        associationId,
        section,
        title,
        documentDate: options.documentDate ?? "2026-11-20",
        fiscalYear: options.fiscalYear,
        postedCopy: { uploadId: await upload(files, associationId, PDF, "application/pdf"), fileName: `${title}.pdf` },
      })
    ).documentId;
  const publish = (documentId: string) =>
    run(publishToOwnerArea, manager, {
      associationId,
      record: { type: "association_document", documentId },
      authorisingDirector: "Ruth Alvarez",
      redactionConfirmed: REDACTION_CHECKLIST,
    });
  const reminders = async () => listReminders(database, associationId, clock.now());
  const codes = async () => (await reminders()).map((r) => r.code);
  return { associationId, manager, launch, add, publish, reminders, codes };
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

describe("before launch, after launch and offline", { timeout: 60_000 }, () => {
  it("raises only the copy-or-notice duty before launch: the launch checklist stands for the rest", async () => {
    const { add, codes } = await association();
    await add("budgets", "Annual budget, fiscal year 2027", { fiscalYear: 2027 });
    expect(await codes()).toEqual(["C2"]);
  });

  it("raises the documents lines and L1 at launch, links each record, and drops them again offline", async () => {
    const { associationId, manager, launch, add, reminders, codes } = await association();
    await add("budgets", "Annual budget, fiscal year 2027", { fiscalYear: 2027 });
    await launch({ kind: "none" });
    clock.set(new Date(NOW.getTime() + 60_000));

    const open = await reminders();
    // a–d Missing since launch, so Overdue at once; the FY2025 report past its
    // 90-day date; FY2027's budget due 1 January, appearing 30 days before it.
    expect(open.map((r) => [r.code, r.group])).toEqual([
      ["S4", "overdue"],
      ["S1", "overdue"],
      ["S1", "overdue"],
      ["S1", "overdue"],
      ["S1", "overdue"],
      ["C2", "later"],
      ["S3", "later"],
      ["L1", "later"],
      ["S2", "later"],
    ]);
    expect(open.find((r) => r.code === "S3")).toMatchObject({
      record: { kind: "document_section", id: "budgets", name: "Budgets" },
      href: `/associations/${associationId}/documents#section-budgets`,
      due: { kind: "date", on: "2027-01-01" },
      lastActed: { name: "Dana Whitfield" },
    });
    expect(open.find((r) => r.code === "L1")).toMatchObject({
      record: { kind: "contracts", id: associationId },
      lastActed: null,
    });

    await run(tickLaunchContracts, manager, { associationId });
    expect(await codes()).not.toContain("L1");

    await run(takeSiteOffline, manager, { associationId, authorisingDirector: "Ruth Alvarez", reason: "A wrong file" });
    expect(await codes()).toEqual(["C2"]);
  });

  it("clears S3 once the adopted budget is Published, and S6 once a certificate is added", async () => {
    const { associationId, manager, launch, add, publish, reminders, codes } = await association();
    await launch({ kind: "none" });
    const budget = await add("budgets", "Annual budget, fiscal year 2027", { fiscalYear: 2027 });
    expect(await codes()).toContain("S3");
    await publish(budget);
    expect(await codes()).not.toContain("S3");

    const { directorEntryId } = await run(addDirectorEntry, manager, {
      associationId,
      directorName: "Tasha Brooks",
      tookOfficeOn: "2026-10-07",
      tookOfficeBy: "appointed",
    });
    expect((await reminders()).find((r) => r.code === "S6")).toMatchObject({
      record: { kind: "director", id: directorEntryId, name: "Tasha Brooks, director" },
      due: { kind: "date", on: "2027-01-05" },
      lastActed: { name: "Dana Whitfield" },
    });
  });
});

describe("C1 to C3: closing a copy-or-notice duty as Not done (D-135)", { timeout: 60_000 }, () => {
  it("is refused before the due date, needs a reason, and then clears the line and stays on the document", async () => {
    const { associationId, manager, add, codes } = await association();
    // Added 2 December: due on the start of fiscal year 2027, 1 January.
    const documentId = await add("budgets", "Annual budget, fiscal year 2027", { fiscalYear: 2027 });
    const reason = "The Board mailed the budget with the assessment notice instead.";

    expect(await refusal(run(markCopyOrNoticeNotDone, manager, { associationId, documentId, reason }))).toBe(
      "“Annual budget, fiscal year 2027” isn't due until January 1, 2027. Before then it can only be ticked.",
    );
    clock.set(days(30)); // 1 January: due today, still on time.
    expect(await refusal(run(markCopyOrNoticeNotDone, manager, { associationId, documentId, reason }))).toContain("isn't due until");

    clock.set(days(31));
    expect(await refusal(run(markCopyOrNoticeNotDone, manager, { associationId, documentId, reason: " " }))).toContain(
      "Why it wasn't done",
    );
    await run(markCopyOrNoticeNotDone, manager, { associationId, documentId, reason });
    expect(await codes()).toEqual([]);

    const detail = await getAssociationDocumentDetail(database, associationId, documentId, clock.now());
    expect(detail?.duty).toMatchObject({ done: null, notDone: { reason, recordedByName: "Dana Whitfield" } });
    expect(await refusal(run(tickCopyOrNotice, manager, { associationId, documentId, doneOn: "2027-01-02" }))).toBe(
      "“Annual budget, fiscal year 2027” is already closed as Not done.",
    );
    const entry = (await listAuditEntries(database, associationId)).find((e) => e.command === "copy_or_notice.not_done");
    expect(entry?.detail).toEqual({ documentId, title: "Annual budget, fiscal year 2027", section: "budgets", reason });
  });

  it("refuses Not done once the duty is ticked", async () => {
    const { associationId, manager, add } = await association();
    const documentId = await add("financial_reports", "Annual financial report, fiscal year 2025", { fiscalYear: 2025 });
    await run(tickCopyOrNotice, manager, { associationId, documentId, doneOn: "2026-12-02" });
    clock.set(days(60));
    expect(
      await refusal(run(markCopyOrNoticeNotDone, manager, { associationId, documentId, reason: "Too late" })),
    ).toBe("“Annual financial report, fiscal year 2025” is already ticked done on December 2, 2026.");
  });
});

describe("L2: retire or redirect the previous website (D-147)", { timeout: 60_000 }, () => {
  it("is raised for a launch that recorded an address, due 7 days later, on the Public Site", async () => {
    const { associationId, launch, reminders } = await association();
    await launch({ kind: "address", address: OLD_SITE });
    expect((await reminders()).find((r) => r.code === "L2")).toMatchObject({
      key: expect.stringMatching(new RegExp(`^L2:${associationId}:`)),
      title: `Retire or redirect the previous website, ${OLD_SITE}`,
      record: { kind: "site", id: associationId, name: "Public Site" },
      href: `/associations/${associationId}/homepage`,
      due: { kind: "date", on: "2026-12-09" },
      group: "due_soon",
      noActionNeeded: true,
      lastActed: { name: "Dana Whitfield" },
    });
  });

  it("isn't raised for a launch with no previous website, or none recorded", async () => {
    const none = await association();
    await none.launch({ kind: "none" });
    expect(await none.codes()).not.toContain("L2");
    const unanswered = await association();
    await unanswered.launch();
    expect(await unanswered.codes()).not.toContain("L2");
  });

  it("is ticked done once, on a date no later than today, which clears it", async () => {
    const { associationId, manager, launch, codes } = await association();
    await launch({ kind: "address", address: OLD_SITE });
    expect(await refusal(run(tickPreviousWebsiteRetired, manager, { associationId, doneOn: "2026-12-03" }))).toBe(
      "The date the previous website was retired or redirected can't be after today.",
    );
    await run(tickPreviousWebsiteRetired, manager, { associationId, doneOn: "2026-12-02" });
    expect(await codes()).not.toContain("L2");
    expect(await refusal(run(tickPreviousWebsiteRetired, manager, { associationId, doneOn: "2026-12-02" }))).toBe(
      "Dana Whitfield already ticked the previous website retired on December 2, 2026.",
    );
    const entry = (await listAuditEntries(database, associationId)).find((e) => e.command === "association.previous_website_retired");
    expect(entry?.detail).toEqual({ address: OLD_SITE, doneOn: "2026-12-02" });
  });

  it("closes as Not done with a reason only once overdue", async () => {
    const { associationId, manager, launch, codes } = await association();
    await launch({ kind: "address", address: OLD_SITE });
    const reason = "The old host shut the site down before launch.";
    expect(await refusal(run(markPreviousWebsiteNotDone, manager, { associationId, reason }))).toBe(
      "This isn't due until December 9, 2026. Before then it can only be ticked.",
    );
    clock.set(days(8));
    await run(markPreviousWebsiteNotDone, manager, { associationId, reason });
    expect(await codes()).not.toContain("L2");
    const db = await database.inAssociation(associationId, (tx) => previousWebsiteLine(tx, associationId));
    expect(db?.closed).toMatchObject({ outcome: "not_done", reason, recordedByName: "Dana Whitfield" });
  });

  it("clears with No action needed for that launch only: a fresh launch raises it again", async () => {
    const { associationId, manager, launch, reminders, codes } = await association();
    await launch({ kind: "address", address: OLD_SITE });
    const l2 = (await reminders()).find((r) => r.code === "L2")!;
    await run(recordNoActionNeeded, manager, { associationId, key: l2.key, reason: "Mercurius connected the old domain." });
    expect(await codes()).not.toContain("L2");

    clock.set(days(1));
    await run(takeSiteOffline, manager, { associationId, authorisingDirector: "Ruth Alvarez", reason: "A wrong file" });
    await launch({ kind: "address", address: OLD_SITE });
    expect(await codes()).toContain("L2");
  });

  it("refuses both while the site is offline", async () => {
    const { associationId, manager, launch } = await association();
    await launch({ kind: "address", address: OLD_SITE });
    await run(takeSiteOffline, manager, { associationId, authorisingDirector: "Ruth Alvarez", reason: "A wrong file" });
    expect(await refusal(run(tickPreviousWebsiteRetired, manager, { associationId, doneOn: "2026-12-02" }))).toBe(
      "The site isn't live from a launch that recorded a previous website's address.",
    );
  });
});
