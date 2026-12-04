import { afterAll, describe, expect, it } from "vitest";

import { REDACTION_CHECKLIST, SECTIONS, type UploadSection } from "@/lib/association-documents";
import {
  addAssociationDocument,
  confirmNoneAsOf,
  publishToOwnerArea,
  type OwnerAreaRecord,
} from "@/server/association-documents/commands";
import { getAssociationDocument, listAssociationDocuments } from "@/server/association-documents/queries";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { ownerAssociationDocuments, ownerDocumentFile } from "@/server/owner-area/association-documents";
import { NEVER_PUBLISHED, type NeverPublishedRecord } from "@/server/owner-area/never-published";
import { fictionalPdf } from "@/seed/pdf";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 17: posting an Association document to the Owner Area (D-085, D-088,
 * D-092, D-094, D-095, D-100, D-159). The Manager uploads a document into one
 * section, with a posted copy and an optional original, and Publishes it after
 * the (5)(g) confirmation, with the typed authorising director. Owners see every
 * section heading in statutory order, with the empty-state wording. The posted
 * copy's accessibility check is a warning in the Workspace only.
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

const ARTICLES = fictionalPdf({ title: "Articles of Incorporation", paragraphs: ["Article I. Name."] });
const SCANNED_MINUTES = fictionalPdf({ title: "Minutes", paragraphs: ["Called to order."], text: false, tagged: false });
const UNTAGGED_FORM = fictionalPdf({ title: "Clubhouse rental form", paragraphs: ["Name: ____"], tagged: false });

async function association({ launch = true } = {}) {
  clock.set(UPLOADED);
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Whitfield");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Lakeside Management", firmPhone: "(239) 555-0199" },
  });
  if (launch) await run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez" });

  const add = async (
    section: UploadSection,
    title: string,
    posted: Uint8Array,
    options: { documentDate?: string; original?: { bytes: Uint8Array; fileName: string } } = {},
  ) =>
    run(addAssociationDocument, manager, {
      associationId,
      section,
      title,
      documentDate: options.documentDate ?? "2004-03-15",
      postedCopy: { uploadId: await upload(files, associationId, posted, "application/pdf"), fileName: `${title}.pdf` },
      original: options.original && {
        uploadId: await upload(files, associationId, options.original.bytes),
        fileName: options.original.fileName,
      },
    });
  const publish = (record: OwnerAreaRecord, overrides: { authorisingDirector?: string; redactionConfirmed?: readonly string[] } = {}) =>
    run(publishToOwnerArea, manager, {
      associationId,
      record,
      authorisingDirector: "Ruth Alvarez",
      redactionConfirmed: REDACTION_CHECKLIST,
      ...overrides,
    });
  return { associationId, manager, add, publish };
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

const owners = (associationId: string) => ownerAssociationDocuments(database, associationId, clock.now());

describe("publishing an Association document", () => {
  it("needs every (5)(g) item confirmed and the director, and records the publisher, time and director", async () => {
    const { associationId, add, publish } = await association();
    const { documentId } = await add("articles", "Articles of Incorporation", ARTICLES);
    const record = { type: "association_document", documentId } as const;

    clock.set(PUBLISHED);
    expect(await refusal(publish(record, { redactionConfirmed: [] }))).toBe(
      "Confirm every item on the (5)(g) checklist: the posted copy contains none of them, or they are redacted.",
    );
    expect(await refusal(publish(record, { redactionConfirmed: REDACTION_CHECKLIST.slice(1) }))).toMatch(/^Confirm every item/);
    expect(await refusal(publish(record, { authorisingDirector: "  " }))).toBe("The authorising director is required.");
    expect((await getAssociationDocument(database, associationId, documentId))!.publication).toBeNull();

    expect(await publish(record)).toEqual({ documentVersionId: expect.any(String), version: 1 });
    expect((await getAssociationDocument(database, associationId, documentId))!.publication).toEqual({
      publishedAt: PUBLISHED,
      publisherName: "Dana Whitfield",
      authorisingDirector: "Ruth Alvarez",
      redactionConfirmed: [...REDACTION_CHECKLIST],
    });
    const [entry] = (await listAuditEntries(database, associationId)).filter((e) => e.command === "owner_area.publish");
    expect(entry).toMatchObject({
      actor: { kind: "manager", name: "Dana Whitfield" },
      occurredAt: PUBLISHED,
      detail: {
        documentId,
        section: "articles",
        title: "Articles of Incorporation",
        authorisingDirector: "Ruth Alvarez",
        redactionConfirmed: [...REDACTION_CHECKLIST],
      },
    });

    expect(await refusal(publish(record))).toBe("“Articles of Incorporation” is already published to the Owner Area.");
  });

  it("publishes nothing before the site launches", async () => {
    const { add, publish } = await association({ launch: false });
    const { documentId } = await add("bylaws", "Bylaws", ARTICLES);
    expect(await refusal(publish({ type: "association_document", documentId }))).toBe(
      "The Public Site hasn't launched yet, so nothing can be published.",
    );
  });

  it.each(Object.keys(NEVER_PUBLISHED) as NeverPublishedRecord[])("refuses %s, with no override", async (type) => {
    const { publish } = await association();
    expect(await refusal(publish({ type, id: crypto.randomUUID() }))).toBe(
      `${NEVER_PUBLISHED[type]} can never be published to the Owner Area.`,
    );
  });

  it("keeps a posted copy only as a PDF, and an original of any type", async () => {
    const { associationId, add } = await association();
    const word = new TextEncoder().encode("PK\u0003\u0004 a Word document");
    expect(await refusal(add("rules", "Rules", word))).toBe("The posted copy: The file must be a PDF file.");

    const { documentId } = await add("rules", "Rules and Regulations", ARTICLES, {
      original: { bytes: word, fileName: "Rules (unredacted).docx" },
    });
    const document = (await getAssociationDocument(database, associationId, documentId))!;
    expect(document.postedCopy).toMatchObject({ contentType: "application/pdf", fileName: "Rules and Regulations.pdf" });
    expect(document.original).toMatchObject({ contentType: "application/octet-stream", fileName: "Rules (unredacted).docx" });
  });
});

describe("the accessibility check (D-159)", () => {
  it("stores a warning on the document that only the Workspace shows, and never blocks Publish", async () => {
    const { associationId, add, publish } = await association();
    const scanned = await add("other_documents", "Approved minutes, Board Meeting", SCANNED_MINUTES);
    const untagged = await add("other_documents", "Clubhouse rental form", UNTAGGED_FORM);
    const fine = await add("articles", "Articles of Incorporation", ARTICLES);
    expect(scanned.accessibility).toEqual({ hasTextLayer: false, tagged: false });
    expect(untagged.accessibility).toEqual({ hasTextLayer: true, tagged: false });
    expect(fine.accessibility).toEqual({ hasTextLayer: true, tagged: true });

    const warningOf = async (documentId: string) =>
      (await getAssociationDocument(database, associationId, documentId))!.accessibilityWarning;
    expect(await warningOf(scanned.documentId)).toMatch(/^This PDF has no text layer/);
    expect(await warningOf(untagged.documentId)).toMatch(/^This PDF isn't tagged/);
    expect(await warningOf(fine.documentId)).toBeNull();

    clock.set(PUBLISHED);
    await publish({ type: "association_document", documentId: scanned.documentId });
    const page = JSON.stringify(await owners(associationId));
    expect(page).toContain("Approved minutes, Board Meeting");
    expect(page).not.toMatch(/text layer|tagged|warning|Accessibility/i);
  });
});

describe("the owner page", () => {
  it("lists every heading in statutory order, with the empty-state wording, and only Published documents", async () => {
    const { associationId, add, publish } = await association();
    expect((await owners(associationId)).map((section) => section.info.heading)).toEqual([
      "Articles of incorporation",
      "Bylaws",
      "Declaration of covenants",
      "Rules",
      "Contracts and bids",
      "Budgets",
      "Financial reports",
      "Insurance policies",
      "Director certifications",
      "Director and officer contracts",
      "Conflict-of-interest documents",
      "Records retention rules",
      "Other documents",
    ]);
    expect(SECTIONS).toHaveLength(13);
    for (const section of await owners(associationId)) {
      expect(section).toMatchObject({ documents: [], noneAsOf: null });
    }

    const base = await add("articles", "Articles of Incorporation", ARTICLES, { documentDate: "2004-03-15" });
    const amendment = await add("articles", "Amendment to the Articles of Incorporation", ARTICLES, {
      documentDate: "2011-06-09",
      original: { bytes: ARTICLES, fileName: "amendment-signed.pdf" },
    });
    await add("bylaws", "Bylaws (not yet published)", ARTICLES);
    clock.set(PUBLISHED);
    await publish({ type: "association_document", documentId: amendment.documentId });
    await publish({ type: "association_document", documentId: base.documentId });

    const [articles, bylaws] = await owners(associationId);
    expect(articles!.documents).toEqual([
      {
        documentVersionId: base.documentVersionId,
        title: "Articles of Incorporation",
        documentDate: "2004-03-15",
        postedOn: "2026-12-03",
        sizeBytes: ARTICLES.length,
      },
      {
        documentVersionId: amendment.documentVersionId,
        title: "Amendment to the Articles of Incorporation",
        documentDate: "2011-06-09",
        postedOn: "2026-12-03",
        sizeBytes: ARTICLES.length,
      },
    ]);
    expect(bylaws).toMatchObject({ documents: [], noneAsOf: null });

    // The posted copy downloads; the original, and anything not Published, never does.
    const downloaded = await ownerDocumentFile(database, files, associationId, amendment.documentVersionId);
    expect(downloaded!.bytes).toEqual(ARTICLES);
    expect(downloaded!.file.fileName).toBe("Amendment to the Articles of Incorporation.pdf");
    const unpublished = (await listAssociationDocuments(database, associationId)).sections
      .find((section) => section.info.section === "bylaws")!.documents[0]!;
    expect(await ownerDocumentFile(database, files, associationId, unpublished.versionId)).toBeNull();
    expect(await ownerDocumentFile(database, files, associationId, unpublished.postedCopy.id)).toBeNull();
    expect(JSON.stringify(await owners(associationId))).not.toMatch(/amendment-signed|Ruth Alvarez|Dana Whitfield/);
  });

  it("shows None as of <date> for a confirmed section until something is posted there", async () => {
    const { associationId, manager, add, publish } = await association();
    clock.set(UPLOADED);
    expect(await run(confirmNoneAsOf, manager, { associationId, section: "conflict_documents" })).toEqual({
      noneAsOf: "2026-12-02",
    });
    expect(await refusal(run(confirmNoneAsOf, manager, { associationId, section: "conflict_documents" }))).toBe(
      "Conflict-of-interest documents is already confirmed as none today.",
    );
    expect(await refusal(run(confirmNoneAsOf, manager, { associationId, section: "bylaws" }))).toBe(
      "Only the rules and the j and k sections can be confirmed as having nothing to post.",
    );

    const sectionOf = async (section: string) => (await owners(associationId)).find((s) => s.info.section === section)!;
    expect(await sectionOf("conflict_documents")).toMatchObject({ documents: [], noneAsOf: "2026-12-02" });
    const checklist = async () => (await listAssociationDocuments(database, associationId)).checklist;
    expect((await checklist()).find((item) => item.section === "conflict_documents")!.status).toEqual({
      kind: "none_as_of",
      date: "2026-12-02",
    });
    expect((await checklist()).find((item) => item.section === "articles")!.status).toEqual({ kind: "missing" });

    clock.set(PUBLISHED);
    const { documentId } = await add("conflict_documents", "Disclosure of interest", ARTICLES);
    await publish({ type: "association_document", documentId });
    expect(await sectionOf("conflict_documents")).toMatchObject({ noneAsOf: null, documents: [{ title: "Disclosure of interest" }] });
    expect((await checklist()).find((item) => item.section === "conflict_documents")!.status).toEqual({ kind: "posted" });
    expect(await refusal(run(confirmNoneAsOf, manager, { associationId, section: "conflict_documents" }))).toBe(
      "Conflict-of-interest documents has a document posted, so it isn't empty.",
    );
  });
});
