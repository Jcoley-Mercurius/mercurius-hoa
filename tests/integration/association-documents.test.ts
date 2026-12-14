import { afterAll, describe, expect, it } from "vitest";

import { REDACTION_CHECKLIST, SECTIONS, type UploadSection } from "@/lib/association-documents";
import {
  addAmendment,
  addAssociationDocument,
  confirmNoneAsOf,
  publishToOwnerArea,
  removeFromOwnerArea,
  replaceAssociationDocument,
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
 *
 * Ticket 18: keeping documents current (D-087, D-094, D-095). Add amendment,
 * Replace (owners see only the current version, "Updated") and Remove from
 * Owner Area (with a reason, history kept), and an insurance policy past its
 * expiry showing Out of date.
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
    options: { documentDate?: string; expiresOn?: string; original?: { bytes: Uint8Array; fileName: string } } = {},
  ) =>
    run(addAssociationDocument, manager, {
      associationId,
      section,
      title,
      documentDate: options.documentDate ?? "2004-03-15",
      expiresOn: options.expiresOn,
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
  const amend = async (baseDocumentId: string, title: string, documentDate: string, posted: Uint8Array = ARTICLES) =>
    run(addAmendment, manager, {
      associationId,
      baseDocumentId,
      title,
      documentDate,
      postedCopy: { uploadId: await upload(files, associationId, posted, "application/pdf"), fileName: `${title}.pdf` },
    });
  const replace = async (
    documentId: string,
    title: string,
    posted: Uint8Array,
    options: { documentDate?: string; expiresOn?: string } = {},
  ) =>
    run(replaceAssociationDocument, manager, {
      associationId,
      documentId,
      title,
      documentDate: options.documentDate ?? "2026-11-20",
      expiresOn: options.expiresOn,
      postedCopy: { uploadId: await upload(files, associationId, posted, "application/pdf"), fileName: `${title}.pdf` },
    });
  const remove = (documentId: string, reason: string) => run(removeFromOwnerArea, manager, { associationId, documentId, reason });
  return { associationId, manager, add, publish, amend, replace, remove };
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
    expect((await getAssociationDocument(database, associationId, documentId, clock.now()))!.publication).toBeNull();

    expect(await publish(record)).toEqual({ documentVersionId: expect.any(String), version: 1 });
    expect((await getAssociationDocument(database, associationId, documentId, clock.now()))!.publication).toEqual({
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
    const document = (await getAssociationDocument(database, associationId, documentId, clock.now()))!;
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
      (await getAssociationDocument(database, associationId, documentId, clock.now()))!.accessibilityWarning;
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
      expect(section).toMatchObject({ documents: [], none: null });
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
        updated: false,
        expiredOn: null,
        posted: { kind: "pdf", sizeBytes: ARTICLES.length },
        amendments: [],
        fiscalYear: null,
        proposed: false,
        certificateKind: null,
      },
      {
        documentVersionId: amendment.documentVersionId,
        title: "Amendment to the Articles of Incorporation",
        documentDate: "2011-06-09",
        postedOn: "2026-12-03",
        updated: false,
        expiredOn: null,
        posted: { kind: "pdf", sizeBytes: ARTICLES.length },
        amendments: [],
        fiscalYear: null,
        proposed: false,
        certificateKind: null,
      },
    ]);
    expect(bylaws).toMatchObject({ documents: [], none: null });

    // The posted copy downloads; the original, and anything not Published, never does.
    const downloaded = await ownerDocumentFile(database, files, associationId, amendment.documentVersionId, clock.now());
    expect(downloaded!.bytes).toEqual(ARTICLES);
    expect(downloaded!.file.fileName).toBe("Amendment to the Articles of Incorporation.pdf");
    const unpublished = (await listAssociationDocuments(database, associationId, clock.now())).sections
      .find((section) => section.info.section === "bylaws")!.documents[0]!;
    expect(await ownerDocumentFile(database, files, associationId, unpublished.versionId, clock.now())).toBeNull();
    expect(await ownerDocumentFile(database, files, associationId, unpublished.postedCopy!.id, clock.now())).toBeNull();
    expect(JSON.stringify(await owners(associationId))).not.toMatch(/amendment-signed|Ruth Alvarez|Dana Whitfield/);
  });

  it("shows None as of <date> for a confirmed section until something is posted there", async () => {
    const { associationId, manager, add, publish } = await association();
    clock.set(UPLOADED);
    expect(await run(confirmNoneAsOf, manager, { associationId, section: "conflict_documents" })).toEqual({
      noneAsOf: "2026-12-02",
      answer: "none_as_of",
      reason: null,
    });
    expect(await refusal(run(confirmNoneAsOf, manager, { associationId, section: "conflict_documents" }))).toBe(
      "Conflict-of-interest documents is already confirmed as none today.",
    );
    expect(await refusal(run(confirmNoneAsOf, manager, { associationId, section: "bylaws" }))).toBe(
      "Only the rules and the j and k sections can be confirmed as having nothing to post.",
    );

    const sectionOf = async (section: string) => (await owners(associationId)).find((s) => s.info.section === section)!;
    expect(await sectionOf("conflict_documents")).toMatchObject({ documents: [], none: { asOf: "2026-12-02" } });
    const checklist = async () => (await listAssociationDocuments(database, associationId, clock.now())).checklist;
    expect((await checklist()).find((item) => item.section === "conflict_documents")!.status).toEqual({
      kind: "none_as_of",
      date: "2026-12-02",
      answer: "none_as_of",
      reason: null,
    });
    expect((await checklist()).find((item) => item.section === "articles")!.status).toEqual({ kind: "missing" });

    clock.set(PUBLISHED);
    const { documentId } = await add("conflict_documents", "Disclosure of interest", ARTICLES);
    await publish({ type: "association_document", documentId });
    expect(await sectionOf("conflict_documents")).toMatchObject({ none: null, documents: [{ title: "Disclosure of interest" }] });
    expect((await checklist()).find((item) => item.section === "conflict_documents")!.status).toEqual({ kind: "posted" });
    expect(await refusal(run(confirmNoneAsOf, manager, { associationId, section: "conflict_documents" }))).toBe(
      "Conflict-of-interest documents has a document posted, so it isn't empty.",
    );
  });
});

describe("keeping documents current (D-087)", () => {
  // Friday 4 December 2026, 11:00 am EST, the day after PUBLISHED.
  const LATER = new Date("2026-12-04T16:00:00Z");
  const DECLARATION = fictionalPdf({ title: "Declaration", paragraphs: ["Article 1. Common areas."] });
  const RULES_2024 = fictionalPdf({ title: "Rules", paragraphs: ["1. Quiet hours are 10 pm to 7 am."] });
  const RULES_2026 = fictionalPdf({ title: "Rules", paragraphs: ["1. Quiet hours are 10 pm to 7 am.", "5. Dogs on a leash."] });

  const workspace = (associationId: string) => listAssociationDocuments(database, associationId, clock.now());
  const statusOf = async (associationId: string, section: string) =>
    (await workspace(associationId)).checklist.find((item) => item.section === section)!.status;
  const ownerSection = async (associationId: string, section: string) =>
    (await owners(associationId)).find((candidate) => candidate.info.section === section)!;

  it("files each amendment under its base document, shown to owners in date order", async () => {
    const { associationId, add, amend, publish } = await association();
    const base = await add("declaration", "Declaration of Covenants", DECLARATION, { documentDate: "2004-04-02" });
    const second = await amend(base.documentId, "Second Amendment to the Declaration", "2019-05-16");
    const first = await amend(base.documentId, "First Amendment to the Declaration", "2009-11-05");

    // An amendment alone isn't the base document: the section stays Missing until the base is posted (D-094).
    clock.set(PUBLISHED);
    await publish({ type: "association_document", documentId: second.documentId });
    await publish({ type: "association_document", documentId: first.documentId });
    expect(await statusOf(associationId, "declaration")).toEqual({ kind: "missing" });
    await publish({ type: "association_document", documentId: base.documentId });
    expect(await statusOf(associationId, "declaration")).toEqual({ kind: "posted" });

    const [owned] = (await ownerSection(associationId, "declaration")).documents;
    expect(owned).toMatchObject({ title: "Declaration of Covenants", postedOn: "2026-12-03", updated: false });
    expect(owned!.amendments.map((amendment) => [amendment.title, amendment.documentDate])).toEqual([
      ["First Amendment to the Declaration", "2009-11-05"],
      ["Second Amendment to the Declaration", "2019-05-16"],
    ]);
    expect((await ownerSection(associationId, "declaration")).documents).toHaveLength(1);

    // The Workspace lists the base, then its amendments in date order.
    const declaration = (await workspace(associationId)).sections.find((section) => section.info.section === "declaration")!;
    expect(declaration.documents.map((document) => [document.title, document.amendsDocumentId])).toEqual([
      ["Declaration of Covenants", null],
      ["First Amendment to the Declaration", base.documentId],
      ["Second Amendment to the Declaration", base.documentId],
    ]);
    const [entry] = (await listAuditEntries(database, associationId)).filter(
      (e) => e.command === "association_document.add_amendment",
    );
    expect(entry!.detail).toMatchObject({ baseDocumentId: base.documentId, baseTitle: "Declaration of Covenants" });
  });

  it("takes amendments only on a base document in the articles, bylaws or declaration", async () => {
    const { add, amend } = await association();
    const rules = await add("rules", "Rules and Regulations", RULES_2024);
    expect(await refusal(amend(rules.documentId, "Amended rules", "2026-01-01"))).toBe(
      "Only the articles, bylaws and declaration take amendments.",
    );
    const bylaws = await add("bylaws", "Bylaws", ARTICLES);
    const amendment = await amend(bylaws.documentId, "First Amendment to the Bylaws", "2015-02-19");
    expect(await refusal(amend(amendment.documentId, "Amendment to the amendment", "2016-01-01"))).toBe(
      "Add an amendment to its base document, not to another amendment.",
    );
    expect(await refusal(amend(crypto.randomUUID(), "Orphan", "2016-01-01"))).toBe("There is no such document.");
  });

  it("replaces a document: owners see only the current version, marked Updated, and every version is kept", async () => {
    const { associationId, add, replace, publish } = await association();
    const v1 = await add("rules", "Rules and Regulations", RULES_2024, { documentDate: "2024-11-16" });
    clock.set(PUBLISHED);
    await publish({ type: "association_document", documentId: v1.documentId });

    clock.set(LATER);
    expect(await replace(v1.documentId, "Rules and Regulations (revised)", RULES_2026, { documentDate: "2026-05-18" })).toEqual({
      documentVersionId: expect.any(String),
      version: 2,
      accessibility: { hasTextLayer: true, tagged: true },
    });

    // Until the new version is Published, owners keep seeing the one before.
    expect((await ownerSection(associationId, "rules")).documents).toMatchObject([
      { documentVersionId: v1.documentVersionId, title: "Rules and Regulations", postedOn: "2026-12-03", updated: false },
    ]);
    const { documentVersionId: v2 } = await publish({ type: "association_document", documentId: v1.documentId });

    expect((await ownerSection(associationId, "rules")).documents).toEqual([
      {
        documentVersionId: v2,
        title: "Rules and Regulations (revised)",
        documentDate: "2026-05-18",
        postedOn: "2026-12-04",
        updated: true,
        expiredOn: null,
        posted: { kind: "pdf", sizeBytes: RULES_2026.length },
        amendments: [],
        fiscalYear: null,
        proposed: false,
        certificateKind: null,
      },
    ]);
    // Only the current version downloads; the earlier one is gone from the Owner Area.
    expect((await ownerDocumentFile(database, files, associationId, v2, clock.now()))!.bytes).toEqual(RULES_2026);
    expect(await ownerDocumentFile(database, files, associationId, v1.documentVersionId, clock.now())).toBeNull();
    expect(JSON.stringify(await owners(associationId))).not.toContain(v1.documentVersionId);

    // Every version stays in the Workspace, with its own publication.
    const document = (await getAssociationDocument(database, associationId, v1.documentId, clock.now()))!;
    expect(document).toMatchObject({ version: 2, title: "Rules and Regulations (revised)", versionId: v2 });
    expect(document.ownerArea).toEqual({ kind: "shown", version: 2, publishedAt: LATER, updated: true });
    expect(document.versions.map((version) => [version.version, version.title, version.publication?.publishedAt])).toEqual([
      [2, "Rules and Regulations (revised)", LATER],
      [1, "Rules and Regulations", PUBLISHED],
    ]);
    const [entry] = (await listAuditEntries(database, associationId)).filter((e) => e.command === "association_document.replace");
    expect(entry!.detail).toMatchObject({
      documentId: v1.documentId,
      version: 2,
      replacedTitle: "Rules and Regulations",
      title: "Rules and Regulations (revised)",
    });

    expect(await refusal(replace(crypto.randomUUID(), "Nothing", RULES_2026))).toBe("There is no such document.");
  });

  it("removes a document from the Owner Area with a reason, keeping its history, until a new version is published", async () => {
    const { associationId, manager, add, replace, publish, remove } = await association();
    await run(confirmNoneAsOf, manager, { associationId, section: "conflict_documents" });
    const disclosure = await add("conflict_documents", "Disclosure of interest", ARTICLES);
    clock.set(PUBLISHED);
    await publish({ type: "association_document", documentId: disclosure.documentId });

    clock.set(LATER);
    expect(await refusal(remove(disclosure.documentId, "  "))).toBe("The reason for removing it is required.");
    expect(await remove(disclosure.documentId, "Posted in the wrong section.")).toEqual({
      documentVersionId: disclosure.documentVersionId,
      version: 1,
    });

    // Owners no longer see it or download it; the earlier "None as of" doesn't come back.
    expect(await ownerSection(associationId, "conflict_documents")).toMatchObject({ documents: [], none: null });
    expect(await ownerDocumentFile(database, files, associationId, disclosure.documentVersionId, clock.now())).toBeNull();
    expect(await statusOf(associationId, "conflict_documents")).toEqual({ kind: "missing" });
    expect(JSON.stringify(await owners(associationId))).not.toMatch(/wrong section/);

    // It is a recorded state, never a deletion.
    const removed = (await getAssociationDocument(database, associationId, disclosure.documentId, clock.now()))!;
    expect(removed.ownerArea).toEqual({
      kind: "removed",
      version: 1,
      removedAt: LATER,
      removedByName: "Dana Whitfield",
      reason: "Posted in the wrong section.",
    });
    expect(removed.publication).toMatchObject({ publishedAt: PUBLISHED });
    const [entry] = (await listAuditEntries(database, associationId)).filter((e) => e.command === "owner_area.remove");
    expect(entry).toMatchObject({
      actor: { name: "Dana Whitfield" },
      occurredAt: LATER,
      detail: { documentId: disclosure.documentId, version: 1, title: "Disclosure of interest", reason: "Posted in the wrong section." },
    });

    expect(await refusal(remove(disclosure.documentId, "Again."))).toBe("That document isn't in the Owner Area.");
    expect(await refusal(publish({ type: "association_document", documentId: disclosure.documentId }))).toBe(
      "This version of “Disclosure of interest” was removed from the Owner Area. To post the document again, replace it with a new version and publish that.",
    );

    // A new version brings it back, Updated.
    await replace(disclosure.documentId, "Disclosure of interest", UNTAGGED_FORM);
    const { documentVersionId } = await publish({ type: "association_document", documentId: disclosure.documentId });
    expect((await ownerSection(associationId, "conflict_documents")).documents).toMatchObject([
      { documentVersionId, updated: true, postedOn: "2026-12-04" },
    ]);
    expect(await statusOf(associationId, "conflict_documents")).toEqual({ kind: "posted" });
  });
});

describe("insurance expiry (D-094, D-095)", () => {
  const POLICY = fictionalPdf({ title: "General liability policy", paragraphs: ["Policy period: twelve months."] });
  // Thursday 24 December 2026, 11:00 pm EST: the expiry date's last hour.
  const LAST_DAY = new Date("2026-12-25T04:00:00Z");
  // Friday 25 December 2026, 9:00 am EST: the day after.
  const DAY_AFTER = new Date("2026-12-25T14:00:00Z");

  it("records an expiry date for an insurance policy, and only for one", async () => {
    const { add } = await association();
    expect(await refusal(add("insurance", "General liability policy", POLICY))).toBe(
      "Enter the date the policy expires: the last day it covers.",
    );
    expect(await refusal(add("insurance", "General liability policy", POLICY, { documentDate: "2025-12-25", expiresOn: "2025-12-24" }))).toBe(
      "The policy can't expire before its document date.",
    );
    expect(await refusal(add("bylaws", "Bylaws", ARTICLES, { expiresOn: "2030-01-01" }))).toBe(
      "Only an insurance policy has an expiry date.",
    );
  });

  it("shows a posted policy past its expiry as Out of date, and Expired to owners, until a renewal replaces it", async () => {
    const { associationId, add, replace, publish } = await association();
    const policy = await add("insurance", "General liability policy", POLICY, {
      documentDate: "2025-12-25",
      expiresOn: "2026-12-24",
    });
    clock.set(PUBLISHED);
    await publish({ type: "association_document", documentId: policy.documentId });

    const insurance = async () => {
      const status = (await listAssociationDocuments(database, associationId, clock.now())).checklist.find(
        (item) => item.section === "insurance",
      )!.status;
      const [shown] = (await owners(associationId)).find((section) => section.info.section === "insurance")!.documents;
      return { status, expiredOn: shown!.expiredOn, updated: shown!.updated };
    };

    clock.set(LAST_DAY);
    expect(await insurance()).toEqual({ status: { kind: "posted" }, expiredOn: null, updated: false });

    clock.set(DAY_AFTER);
    const expired = {
      status: { kind: "out_of_date", reason: "General liability policy expired December 24, 2026" },
      expiredOn: "2026-12-24",
      updated: false,
    };
    expect(await insurance()).toEqual(expired);
    // It stays visible to owners, marked Expired, and downloads.
    expect(await ownerDocumentFile(database, files, associationId, policy.documentVersionId, clock.now())).not.toBeNull();

    // A renewal uploaded but not yet published changes nothing owners see.
    expect(await refusal(replace(policy.documentId, "General liability policy", POLICY, { documentDate: "2026-12-25" }))).toBe(
      "Enter the date the policy expires: the last day it covers.",
    );
    await replace(policy.documentId, "General liability policy", POLICY, { documentDate: "2026-12-25", expiresOn: "2027-12-24" });
    expect(await insurance()).toEqual(expired);

    await publish({ type: "association_document", documentId: policy.documentId });
    expect(await insurance()).toEqual({ status: { kind: "posted" }, expiredOn: null, updated: true });
  });
});
