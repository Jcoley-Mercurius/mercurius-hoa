import { afterAll, describe, expect, it } from "vitest";

import { REDACTION_CHECKLIST } from "@/lib/association-documents";
import {
  addAssociationDocument,
  addDirectorEntry,
  MAX_UNSORTED_FILES,
  publishBatchToOwnerArea,
  publishToOwnerArea,
  sortUnsortedFile,
  uploadUnsorted,
  type OwnerAreaRecord,
  type Placement,
} from "@/server/association-documents/commands";
import { getAssociationDocument, listAssociationDocuments } from "@/server/association-documents/queries";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { ownerAssociationDocuments } from "@/server/owner-area/association-documents";
import { fictionalPdf } from "@/seed/pdf";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 21: Upload several, the Unsorted tray and batch Publish (D-141,
 * D-142, D-159). Files go into a Workspace-only Unsorted tray, before or after
 * launch. The Manager sorts each into one section as a base document, an
 * amendment, a fiscal year's budget or report, or a director's certificate,
 * with its title and date; an unsorted file is never Published. A batch Publish
 * is one (5)(g) confirmation for every document left ticked, recorded and
 * audited per document.
 */

const database = createDatabase();
// Wednesday 2 December 2026, 10:00 am EST.
const UPLOADED = new Date("2026-12-02T15:00:00Z");
// Thursday 3 December 2026, 9:30 am EST.
const PUBLISHED = new Date("2026-12-03T14:30:00Z");
const clock = new FakeClock(UPLOADED);
const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

const TAGGED = fictionalPdf({ title: "Bylaws", paragraphs: ["Section 1. Annual meeting."] });
const SCAN = fictionalPdf({ title: "Scan", paragraphs: ["Scanned page."], text: false, tagged: false });
const WORD = new TextEncoder().encode("PK\u0003\u0004 a Word document");

async function association({ launch = true } = {}) {
  clock.set(UPLOADED);
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Whitfield");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Lakeside Management", firmPhone: "(239) 555-0199" },
  });
  if (launch) await run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez" });

  const uploadSeveral = async (...chosen: { bytes: Uint8Array; fileName: string }[]) =>
    (
      await run(uploadUnsorted, manager, {
        associationId,
        files: await Promise.all(
          chosen.map(async ({ bytes, fileName }) => ({ uploadId: await upload(files, associationId, bytes), fileName })),
        ),
      })
    ).unsortedFileIds;
  const sort = async (
    unsortedFileId: string,
    placement: Placement,
    title: string,
    options: { documentDate?: string; expiresOn?: string; redacted?: Uint8Array } = {},
  ) =>
    run(sortUnsortedFile, manager, {
      associationId,
      unsortedFileId,
      placement,
      title,
      documentDate: options.documentDate ?? "2004-03-15",
      expiresOn: options.expiresOn,
      postedCopy: options.redacted && {
        uploadId: await upload(files, associationId, options.redacted, "application/pdf"),
        fileName: `${title} (redacted).pdf`,
      },
    });
  const add = async (title: string) =>
    (
      await run(addAssociationDocument, manager, {
        associationId,
        section: "other_documents",
        title,
        documentDate: "2026-11-01",
        postedCopy: { uploadId: await upload(files, associationId, TAGGED, "application/pdf"), fileName: `${title}.pdf` },
      })
    ).documentId;
  const publishBatch = (documentIds: string[], overrides: { redactionConfirmed?: readonly string[] } = {}) =>
    run(publishBatchToOwnerArea, manager, {
      associationId,
      documentIds,
      authorisingDirector: "Ruth Alvarez",
      redactionConfirmed: REDACTION_CHECKLIST,
      ...overrides,
    });
  const workspace = () => listAssociationDocuments(database, associationId, clock.now());
  return { associationId, manager, uploadSeveral, sort, add, publishBatch, workspace };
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

describe("Upload several and the Unsorted tray (D-141)", { timeout: 30_000 }, () => {
  it("keeps files of any type in the tray before launch, each audited, with a PDF's accessibility check", async () => {
    const { associationId, uploadSeveral, workspace } = await association({ launch: false });
    const ids = await uploadSeveral(
      { bytes: TAGGED, fileName: "bylaws.pdf" },
      { bytes: SCAN, fileName: "scan_0042.pdf" },
      { bytes: WORD, fileName: "rules.docx" },
    );
    expect(ids).toHaveLength(3);

    const { unsorted, sections } = await workspace();
    expect(unsorted.map((file) => [file.file.fileName, file.isPdf, file.accessibilityWarning !== null])).toEqual([
      ["bylaws.pdf", true, false],
      ["rules.docx", false, false],
      ["scan_0042.pdf", true, true],
    ]);
    // Nothing is a document yet.
    expect(sections.flatMap((section) => section.documents)).toEqual([]);

    const entries = (await listAuditEntries(database, associationId)).filter(
      (entry) => entry.command === "association_document.upload_unsorted",
    );
    expect(entries.map((entry) => (entry.detail as { file: { fileName: string } }).file.fileName).toSorted()).toEqual([
      "bylaws.pdf",
      "rules.docx",
      "scan_0042.pdf",
    ]);
  });

  it("refuses an empty choice, and more files than the limit", async () => {
    const { manager, associationId } = await association();
    expect(await refusal(run(uploadUnsorted, manager, { associationId, files: [] }))).toBe("Choose the files to upload.");
    const many = Array.from({ length: MAX_UNSORTED_FILES + 1 }, (_, index) => ({ uploadId: `x${index}` }));
    expect(await refusal(run(uploadUnsorted, manager, { associationId, files: many }))).toBe(
      `Upload at most ${MAX_UNSORTED_FILES} files at a time.`,
    );
  });
});

describe("sorting an unsorted file (D-141)", { timeout: 30_000 }, () => {
  it("sorts a PDF into a section as a base document, then an amendment, each leaving the tray", async () => {
    const { associationId, uploadSeveral, sort, workspace } = await association();
    const [bylaws, amendment] = await uploadSeveral(
      { bytes: TAGGED, fileName: "bylaws.pdf" },
      { bytes: TAGGED, fileName: "bylaws-amendment.pdf" },
    );
    const base = await sort(bylaws!, { kind: "document", section: "bylaws" }, "Bylaws");
    const amended = await sort(amendment!, { kind: "amendment", baseDocumentId: base.documentId }, "First Amendment to the Bylaws", {
      documentDate: "2012-05-01",
    });

    const document = (await getAssociationDocument(database, associationId, amended.documentId, clock.now()))!;
    expect(document).toMatchObject({
      section: "bylaws",
      amendsDocumentId: base.documentId,
      title: "First Amendment to the Bylaws",
      documentDate: "2012-05-01",
      postedCopy: { fileName: "bylaws-amendment.pdf", contentType: "application/pdf" },
      original: null,
      publication: null,
    });
    expect((await workspace()).unsorted).toEqual([]);
  });

  it("sorts into a fiscal year, and under a director's entry, by the section's own rules", async () => {
    const { associationId, manager, uploadSeveral, sort } = await association();
    const [budget, report, certificate] = await uploadSeveral(
      { bytes: TAGGED, fileName: "budget.pdf" },
      { bytes: TAGGED, fileName: "report.pdf" },
      { bytes: TAGGED, fileName: "certificate.pdf" },
    );
    const { documentId } = await sort(budget!, { kind: "document", section: "budgets", fiscalYear: 2026 }, "2026 Budget", {
      documentDate: "2025-11-15",
    });
    expect((await getAssociationDocument(database, associationId, documentId, clock.now()))!.fiscalYear).toBe(2026);
    expect(
      await refusal(sort(report!, { kind: "document", section: "financial_reports", fiscalYear: 2026 }, "2026 Report")),
    ).toBe("Fiscal year 2026 hasn't ended, so it has no financial report yet.");
    expect(await refusal(sort(certificate!, { kind: "document", section: "director_certifications" }, "Certificate"))).toBe(
      "Add a director certificate from the director's entry under Director certifications.",
    );

    const { directorEntryId } = await run(addDirectorEntry, manager, {
      associationId,
      directorName: "Ruth Alvarez",
      tookOfficeOn: "2026-10-01",
      tookOfficeBy: "elected",
    });
    const sorted = await sort(
      certificate!,
      { kind: "certificate", directorEntryId, certificateKind: "education" },
      "Ruth Alvarez: director education certificate",
      { documentDate: "2026-11-20" },
    );
    expect((await getAssociationDocument(database, associationId, sorted.documentId, clock.now()))!).toMatchObject({
      section: "director_certifications",
      directorEntryId,
      certificateKind: "education",
    });
  });

  it("gives a sorted file the accessibility check from its upload, or checks the redacted copy posted in its place", async () => {
    const { associationId, uploadSeveral, sort } = await association();
    const [scan, minutes] = await uploadSeveral(
      { bytes: SCAN, fileName: "scan_0042.pdf" },
      { bytes: SCAN, fileName: "minutes-unredacted.pdf" },
    );
    const scanned = await sort(scan!, { kind: "document", section: "other_documents" }, "Pool rules", { documentDate: "2019-04-01" });
    expect(scanned.accessibility).toEqual({ hasTextLayer: false, tagged: false });
    expect((await getAssociationDocument(database, associationId, scanned.documentId, clock.now()))!.accessibilityWarning).not.toBeNull();

    const redacted = await sort(minutes!, { kind: "document", section: "other_documents" }, "Approved minutes", {
      documentDate: "2026-10-01",
      redacted: TAGGED,
    });
    expect(redacted.accessibility).toEqual({ hasTextLayer: true, tagged: true });
    const document = (await getAssociationDocument(database, associationId, redacted.documentId, clock.now()))!;
    expect(document.accessibilityWarning).toBeNull();
    expect(document.postedCopy!.fileName).toBe("Approved minutes (redacted).pdf");
    expect(document.original).toMatchObject({ fileName: "minutes-unredacted.pdf" });
  });

  it("needs a PDF posted copy for a file that isn't a PDF, keeping the file as the original", async () => {
    const { associationId, uploadSeveral, sort } = await association();
    const [rules] = await uploadSeveral({ bytes: WORD, fileName: "rules.docx" });
    expect(await refusal(sort(rules!, { kind: "document", section: "rules" }, "Rules"))).toBe(
      "“rules.docx” isn't a PDF. Choose the posted copy: a PDF of it, for owners to download.",
    );
    const { documentId } = await sort(rules!, { kind: "document", section: "rules" }, "Rules and Regulations", { redacted: TAGGED });
    expect((await getAssociationDocument(database, associationId, documentId, clock.now()))!.original).toMatchObject({ fileName: "rules.docx" });
  });

  it("sorts a file once, and records the sort in the audit log", async () => {
    const { associationId, uploadSeveral, sort } = await association();
    const [file] = await uploadSeveral({ bytes: TAGGED, fileName: "declaration.pdf" });
    const { documentId } = await sort(file!, { kind: "document", section: "declaration" }, "Declaration of Covenants");
    expect(await refusal(sort(file!, { kind: "document", section: "declaration" }, "Declaration again"))).toBe(
      "“declaration.pdf” is already sorted.",
    );
    const [entry] = (await listAuditEntries(database, associationId)).filter(
      (e) => e.command === "association_document.sort_unsorted",
    );
    expect(entry!.detail).toMatchObject({ documentId, unsortedFileId: file, section: "declaration", title: "Declaration of Covenants" });
  });
});

describe("an unsorted file is never Published (D-141)", { timeout: 30_000 }, () => {
  it("is refused by name, whether asked for as an unsorted file or by its id as a document, alone or in a batch", async () => {
    const { associationId, manager, uploadSeveral, publishBatch } = await association();
    const [scan] = await uploadSeveral({ bytes: SCAN, fileName: "scan_0042.pdf" });
    const refused =
      "“scan_0042.pdf” can never be published while it is unsorted. Sort it into a section first, then publish the document.";
    const publish = (record: OwnerAreaRecord) =>
      run(publishToOwnerArea, manager, {
        associationId,
        record,
        authorisingDirector: "Ruth Alvarez",
        redactionConfirmed: REDACTION_CHECKLIST,
      });
    expect(await refusal(publish({ type: "unsorted_file", id: scan! }))).toBe(refused);
    expect(await refusal(publish({ type: "association_document", documentId: scan! }))).toBe(refused);
    expect(await refusal(publishBatch([scan!]))).toBe(refused);
    expect((await ownerAssociationDocuments(database, associationId, clock.now())).flatMap((s) => s.documents)).toEqual([]);
  });
});

describe("batch Publish (D-142)", { timeout: 30_000 }, () => {
  it("lists every document waiting, and publishes the ticked ones with one confirmation recorded per document", async () => {
    const { associationId, add, publishBatch, workspace } = await association();
    const minutes = await add("Approved minutes");
    const newsletter = await add("Newsletter");
    const form = await add("Clubhouse rental form");
    expect((await workspace()).waitingToPublish.map((document) => document.title)).toEqual([
      "Approved minutes",
      "Clubhouse rental form",
      "Newsletter",
    ]);

    clock.set(PUBLISHED);
    expect(await refusal(publishBatch([minutes, form], { redactionConfirmed: REDACTION_CHECKLIST.slice(1) }))).toMatch(
      /^Confirm every item on the \(5\)\(g\) checklist/,
    );
    expect(await refusal(publishBatch([]))).toBe("Tick at least one document to publish.");

    // The newsletter is left unticked.
    const { batchId, published } = await publishBatch([minutes, form]);
    expect(published.map((entry) => entry.documentId)).toEqual([minutes, form]);
    for (const documentId of [minutes, form]) {
      expect((await getAssociationDocument(database, associationId, documentId, clock.now()))!.publication).toEqual({
        publishedAt: PUBLISHED,
        publisherName: "Dana Whitfield",
        authorisingDirector: "Ruth Alvarez",
        redactionConfirmed: [...REDACTION_CHECKLIST],
      });
    }
    expect((await getAssociationDocument(database, associationId, newsletter, clock.now()))!.publication).toBeNull();
    expect((await workspace()).waitingToPublish.map((document) => document.title)).toEqual(["Newsletter"]);

    const entries = (await listAuditEntries(database, associationId)).filter((e) => e.command === "owner_area.publish_batch");
    expect(entries.map((entry) => entry.detail)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ documentId: minutes, title: "Approved minutes", batchId, batchSize: 2 }),
        expect.objectContaining({ documentId: form, title: "Clubhouse rental form", batchId, batchSize: 2 }),
      ]),
    );
    expect(entries).toHaveLength(2);

    const owners = await ownerAssociationDocuments(database, associationId, clock.now());
    expect(owners.flatMap((section) => section.documents.map((document) => document.title)).toSorted()).toEqual([
      "Approved minutes",
      "Clubhouse rental form",
    ]);
  });

  it("publishes none if any ticked document can't be published", async () => {
    const { associationId, add, publishBatch } = await association();
    const minutes = await add("Approved minutes");
    const form = await add("Clubhouse rental form");
    await publishBatch([form]);
    expect(await refusal(publishBatch([minutes, form]))).toBe("“Clubhouse rental form” is already published to the Owner Area.");
    expect((await getAssociationDocument(database, associationId, minutes, clock.now()))!.publication).toBeNull();
  });

  it("publishes nothing before the site launches", async () => {
    const { add, publishBatch } = await association({ launch: false });
    const minutes = await add("Approved minutes");
    expect(await refusal(publishBatch([minutes]))).toBe("The Public Site hasn't launched yet, so nothing can be published.");
  });
});
