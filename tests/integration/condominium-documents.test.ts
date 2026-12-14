import { strFromU8, strToU8, unzipSync } from "fflate";
import { afterAll, describe, expect, it } from "vitest";

import { CONDOMINIUM_REDACTION_CHECKLIST, REDACTION_CHECKLIST, type UploadSection } from "@/lib/association-documents";
import {
  addAssociationDocument,
  confirmNoneAsOf,
  publishToOwnerArea,
  saveRetentionRulesDraft,
} from "@/server/association-documents/commands";
import {
  getAssociationDocumentDetail,
  getRetentionRulesWorkspace,
  listAssociationDocuments,
} from "@/server/association-documents/queries";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { ownerAssociationDocuments } from "@/server/owner-area/association-documents";
import { exportRecords } from "@/server/records-export/export";
import { zipStream } from "@/server/records-export/zip";
import { listReminders } from "@/server/reminders/queries";
import { fictionalPdf } from "@/seed/pdf";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket #151: a condominium's document catalog, retention and redaction
 * checklist (D-262, D-266, D-268; L-39). The Owner Area lists § 718.111(12)(g)2.
 * a–l and o–r in statutory order; "None exists" or "Not applicable", with a
 * reason, is open to k, l, o, p and q only; a record is posted within 30 days of
 * its date (S12); Publishing confirms the (c)5 checklist; a condominium has no
 * Insurance and no Records retention rules section.
 */

const database = createDatabase();
// Wednesday 2 December 2026, 10:00 am EST.
const NOW = new Date("2026-12-02T15:00:00Z");
const clock = new FakeClock(NOW);
const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

const PDF = fictionalPdf({ title: "Fictional record", paragraphs: ["For a test."] });
const days = (count: number) => new Date(NOW.getTime() + count * 24 * 60 * 60 * 1000);

async function condominium({ launch = true } = {}) {
  clock.set(NOW);
  const { associationId } = await createTestAssociation(run, { governingChapter: "718" });
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Whitfield");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Lakeside Management", firmPhone: "(239) 555-0199" },
  });
  if (launch) await run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez" });
  const add = async (section: UploadSection, title: string, documentDate = "2026-11-20") =>
    (
      await run(addAssociationDocument, manager, {
        associationId,
        section,
        title,
        documentDate,
        postedCopy: { uploadId: await upload(files, associationId, PDF, "application/pdf"), fileName: `${title}.pdf` },
      })
    ).documentId;
  const publish = (documentId: string, redactionConfirmed: readonly string[] = CONDOMINIUM_REDACTION_CHECKLIST) =>
    run(publishToOwnerArea, manager, {
      associationId,
      record: { type: "association_document", documentId },
      authorisingDirector: "Ruth Alvarez",
      redactionConfirmed,
    });
  const confirm = (section: UploadSection, answer?: "none_exists" | "not_applicable" | "none_as_of", reason?: string) =>
    run(confirmNoneAsOf, manager, { associationId, section, answer, reason });
  const reminders = async () => listReminders(database, associationId, clock.now());
  return { associationId, manager, add, publish, confirm, reminders };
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

describe("a condominium's catalog (D-266)", () => {
  it("shows owners a–l and o–r in statutory order, each Not yet posted while empty", async () => {
    const { associationId } = await condominium();
    const sections = await ownerAssociationDocuments(database, associationId, clock.now());
    expect(sections.map((s) => s.info.section)).toEqual([
      "declaration",
      "bylaws",
      "articles",
      "rules",
      "minutes",
      "recordings",
      "contracts_and_bids",
      "other_bid_summaries",
      "budgets",
      "financial_reports",
      "director_certifications",
      "director_officer_contracts",
      "conflict_documents",
      "inspection_reports",
      "reserve_study",
      "building_permits",
      "affidavits",
      "other_documents",
    ]);
    const letters = sections.flatMap((s) => (s.info.citation ? [s.info.citation.slice(-1)] : []));
    expect([...new Set(letters)]).toEqual([..."abcdefghijklopqr"]);
    for (const section of sections) {
      expect(section.info.section === "insurance" || section.info.section === "retention_rules").toBe(false);
      if (!section.info.generated) expect(section).toMatchObject({ documents: [], none: null });
    }
  });

  it("refuses a Chapter 720 section, in the command and in the database", async () => {
    const { add } = await condominium();
    await expect(add("insurance", "Property policy")).rejects.toThrow();
    await expect(add("retention_rules", "Retention policy")).rejects.toThrow();
  });

  it("checks the approved minutes, and the five sections that may be None, on the launch checklist", async () => {
    const { associationId } = await condominium({ launch: false });
    const listing = await listAssociationDocuments(database, associationId, clock.now());
    expect(listing.chapter).toBe("718");
    expect(listing.checklist.map((item) => item.section)).toEqual([
      "declaration",
      "bylaws",
      "articles",
      "rules",
      "minutes",
      "budgets",
      "financial_reports",
      "director_certifications",
      "director_officer_contracts",
      "conflict_documents",
      "inspection_reports",
      "reserve_study",
      "building_permits",
    ]);
  });
});

describe("a condominium's None exists or Not applicable (D-266)", () => {
  it("takes an answer and a reason for k, l, o, p and q, and shows owners both", async () => {
    const { associationId, confirm } = await condominium();
    expect(await confirm("building_permits", "not_applicable", "No construction since turnover.")).toEqual({
      noneAsOf: "2026-12-02",
      answer: "not_applicable",
      reason: "No construction since turnover.",
    });
    expect(await confirm("reserve_study", "none_exists", "The building is two storeys: no study is required.")).toMatchObject({
      answer: "none_exists",
    });

    const owners = await ownerAssociationDocuments(database, associationId, clock.now());
    expect(owners.find((s) => s.info.section === "building_permits")).toMatchObject({
      documents: [],
      none: { asOf: "2026-12-02", answer: "not_applicable", reason: "No construction since turnover." },
    });
    const listing = await listAssociationDocuments(database, associationId, clock.now());
    expect(listing.checklist.find((item) => item.section === "reserve_study")!.status).toEqual({
      kind: "none_as_of",
      date: "2026-12-02",
      answer: "none_exists",
      reason: "The building is two storeys: no study is required.",
    });
  });

  it("refuses it for any other section, without a reason, or as None as of", async () => {
    const { confirm } = await condominium();
    const five =
      "Only director and officer contracts, conflict-of-interest documents, inspection reports, the structural integrity reserve study and building permits can be answered as having nothing to post.";
    expect(await refusal(confirm("rules", "none_exists", "We have none."))).toBe(five);
    expect(await refusal(confirm("minutes", "none_exists", "No meetings yet."))).toBe(five);
    expect(await refusal(confirm("inspection_reports", "none_exists", "  "))).toBe("The reason is required.");
    expect(await refusal(confirm("inspection_reports", "none_as_of"))).toBe("Choose “None exists” or “Not applicable”.");
    expect(await refusal(confirm("inspection_reports"))).toBe("Choose “None exists” or “Not applicable”.");
    expect(await refusal(confirm("inspection_reports", "none_exists", "x".repeat(501)))).toBe(
      "Keep the reason to 500 characters.",
    );
  });

  it("is confirmed again with a new answer the same day, but not with the same one", async () => {
    const { confirm } = await condominium();
    await confirm("conflict_documents", "none_exists", "No conflicts disclosed.");
    expect(await refusal(confirm("conflict_documents", "none_exists", "No conflicts disclosed."))).toBe(
      "Conflict-of-interest documents is already confirmed as none today.",
    );
    expect(await confirm("conflict_documents", "not_applicable", "No director has an interest.")).toMatchObject({
      answer: "not_applicable",
    });
  });
});

describe("publishing a condominium's record (D-268)", () => {
  it("confirms the (c)5 checklist, not the (5)(g) one", async () => {
    const { add, publish } = await condominium();
    const documentId = await add("declaration", "Declaration of condominium");
    expect(await refusal(publish(documentId, REDACTION_CHECKLIST))).toBe(
      "Confirm every item on the (c)5 checklist: the posted copy contains none of them, or they are redacted.",
    );
    expect(await publish(documentId)).toBeDefined();
  });
});

describe("a condominium's summary of another bid (D-262)", () => {
  it("is shown for 12 months from the day the bid was received, then is past its year on its page", async () => {
    const { associationId, add, publish } = await condominium();
    const documentId = await add("other_bid_summaries", "Bid summary: Gulf Coast Roofing", "2026-11-20");
    await publish(documentId);
    const ownerArea = async () =>
      (await getAssociationDocumentDetail(database, associationId, documentId, clock.now()))!.document.ownerArea;

    clock.set(new Date("2027-11-21T04:59:00Z")); // 20 November 2027, 11:59 pm EST
    expect(await ownerArea()).toMatchObject({ kind: "shown", version: 1 });
    clock.set(new Date("2027-11-21T05:01:00Z")); // 21 November 2027, 12:01 am EST
    expect(await ownerArea()).toEqual({ kind: "past_year", version: 1, lastDayShown: "2027-11-20" });
  });
});

describe("a condominium's 30-day posting deadline (S12; L-39)", () => {
  it("raises each record not yet Published, due 30 days from its date, and clears once Published", async () => {
    const { add, publish, reminders } = await condominium();
    const minutes = await add("minutes", "Board meeting minutes", "2026-11-20");
    const s12 = async () => (await reminders()).filter((r) => r.code === "S12");

    expect(await s12()).toMatchObject([
      {
        record: { kind: "association_document", id: minutes, name: "Board meeting minutes" },
        due: { kind: "date", on: "2026-12-20" },
      },
    ]);
    clock.set(days(19));
    expect(await s12()).toHaveLength(1);

    clock.set(NOW);
    await publish(minutes);
    expect(await s12()).toEqual([]);
  });

  it("doesn't raise for Other documents", async () => {
    const { add, reminders } = await condominium();
    await add("other_documents", "Pool hours");
    expect((await reminders()).filter((r) => r.code === "S12")).toEqual([]);
  });

  it("is overdue at launch for a record whose 30 days ran out before it", async () => {
    const { associationId, manager, add, reminders } = await condominium({ launch: false });
    await add("bylaws", "Bylaws", "2004-03-15");
    await run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez" });
    const [line] = (await reminders()).filter((r) => r.code === "S12");
    expect(line?.due).toEqual({ kind: "instant", at: NOW });
  });
});

describe("a condominium's retention rules (D-266)", () => {
  it("has no records retention rules section", async () => {
    const { associationId, manager } = await condominium();
    expect(await getRetentionRulesWorkspace(database, associationId, clock.now())).toBeNull();
    expect(await refusal(run(saveRetentionRulesDraft, manager, { associationId, body: "Kept for seven years." }))).toBe(
      "A condominium has no records retention rules section (§ 718.111(12)(g)2.).",
    );
  });
});

describe("a condominium's records export", () => {
  it("holds its condominium sections and its None answers with their reasons", async () => {
    const { associationId, manager, add, confirm } = await condominium();
    await add("inspection_reports", "Milestone inspection, phase one");
    await confirm("building_permits", "not_applicable", "No construction since turnover.");

    const exported = await run(exportRecords, manager, { associationId, includeContacts: false });
    const archive = await new Response(
      zipStream(exported.documents.map((d) => ({ path: d.path, content: strToU8(d.text), compress: true })), { modified: NOW }),
    ).arrayBuffer();
    const entries = unzipSync(new Uint8Array(archive));
    const text = (path: string) => strFromU8(entries[path] ?? new Uint8Array());

    expect(text("documents/documents.csv")).toContain("inspection_reports");
    const none = text("documents/none-confirmed.csv");
    expect(none.split("\r\n")[0]).toContain("answer");
    expect(none.split("\r\n")[0]).toContain("reason");
    expect(none).toContain("building_permits");
    expect(none).toContain("not_applicable");
    expect(none).toContain("No construction since turnover.");
  });
});
