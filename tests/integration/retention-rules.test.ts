import { afterAll, describe, expect, it } from "vitest";

import { REDACTION_CHECKLIST } from "@/lib/association-documents";
import {
  addAssociationDocument,
  adoptRetentionRulesDraft,
  publishToOwnerArea,
  replaceAssociationDocument,
  saveRetentionRulesDraft,
} from "@/server/association-documents/commands";
import {
  getAssociationDocumentDetail,
  getRetentionRulesWorkspace,
  listAssociationDocuments,
} from "@/server/association-documents/queries";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { checkPdfAccessibility } from "@/server/files/pdf-accessibility";
import { MemoryTransport } from "@/server/mail/transport";
import { ownerAssociationDocuments, ownerDocumentFile } from "@/server/owner-area/association-documents";
import { fictionalPdf } from "@/seed/pdf";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 20: records retention rules and disposal dates (D-089, D-090;
 * § 720.303(4)(c); L-25).
 *
 * - The Manager starts from the app's draft, built from § 720.303(4)(a), edits
 *   and saves it, and records the Board's adoption: the app makes the rules from
 *   the saved draft. Or the Manager uploads the policy the Board adopted.
 * - Either way the rules record the day the Board adopted them and the typed
 *   director confirming it, so rules without them can't be Published.
 * - Each version shows its earliest lawful disposal date, for information only.
 */

const database = createDatabase();
// Monday 16 November 2026, 2:00 pm EST.
const NOW = new Date("2026-11-16T19:00:00Z");
const clock = new FakeClock(NOW);
const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

const PDF = fictionalPdf({ title: "Records retention policy", paragraphs: ["Adopted by the Board."] });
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
  const postedCopy = async () => ({ uploadId: await upload(files, associationId, PDF, "application/pdf"), fileName: "policy.pdf" });
  const publish = (documentId: string) =>
    run(publishToOwnerArea, manager, {
      associationId,
      record: { type: "association_document", documentId },
      authorisingDirector: "Ruth Alvarez",
      redactionConfirmed: REDACTION_CHECKLIST,
    });
  const saveDraft = (body: string) => run(saveRetentionRulesDraft, manager, { associationId, body });
  const adopt = (draftId: string, adoptedOn = "2026-11-10", adoptionDirector = "Ruth Alvarez") =>
    run(adoptRetentionRulesDraft, manager, { associationId, draftId, adoptedOn, adoptionDirector });
  return { associationId, manager, postedCopy, publish, saveDraft, adopt };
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

const retentionStatus = async (associationId: string) =>
  (await listAssociationDocuments(database, associationId, clock.now())).checklist.find(
    (item) => item.section === "retention_rules",
  )!.status;

describe("the app's draft (D-090)", () => {
  it("is built from § 720.303(4)(a) with the Association's name and its longer retention", async () => {
    const { associationId, manager } = await association();
    const { savedDraft, appDraft, rules } = (await getRetentionRulesWorkspace(database, associationId, clock.now()))!;
    expect(savedDraft).toBeNull();
    expect(rules).toBeNull();
    expect(appDraft).toContain("for at least 7 years after it stops being current");
    expect(appDraft).toContain("Bids received by the Association for work to be performed are kept for at least 1 year from the close of bidding.");

    await run(editAssociationRecord, manager, { associationId, changes: { longerRetentionYears: 10 } });
    expect((await getRetentionRulesWorkspace(database, associationId, clock.now()))!.appDraft).toContain(
      "for at least 10 years, the period the Association's governing documents require, after it stops being current",
    );
  });

  it("is edited and saved; every saved draft is kept, and the latest is the one shown", async () => {
    const { associationId, saveDraft } = await association();
    expect(await refusal(saveDraft("  \n\n "))).toBe("Write the retention rules before saving the draft.");
    await saveDraft("First draft.");
    expect(await refusal(saveDraft("First draft.\n"))).toBe("The draft hasn't changed since it was last saved.");
    const { draftId } = await saveDraft("Second draft.\n\nWith two paragraphs.");

    const { savedDraft } = (await getRetentionRulesWorkspace(database, associationId, clock.now()))!;
    expect(savedDraft).toMatchObject({ id: draftId, body: "Second draft.\n\nWith two paragraphs.", savedByName: "Dana Whitfield" });
    const saved = (await listAuditEntries(database, associationId)).filter((entry) => entry.command === "retention_rules.save_draft");
    expect(saved.map((entry) => entry.detail)).toEqual([
      { draftId: expect.any(String), paragraphs: 1, characters: 12 },
      { draftId, paragraphs: 2, characters: 35 },
    ]);
  });
});

describe("recording the Board's adoption of the draft (D-090)", () => {
  it("needs the adoption date and a director, then makes the rules from the saved draft", async () => {
    const { associationId, saveDraft, adopt } = await association();
    const { draftId: first } = await saveDraft("Rule one.\n\nRule two.");
    const { draftId } = await saveDraft("Rule one.\n\nRule two, edited.");

    expect(await refusal(adopt(first))).toBe(
      "The draft was saved again since you opened it. Check the latest draft, then record its adoption.",
    );
    expect(await refusal(adopt(draftId, ""))).toBe("Enter the date the Board adopted the retention rules.");
    expect(await refusal(adopt(draftId, "2026-11-17"))).toBe("The date the Board adopted the retention rules can't be after today.");
    expect(await refusal(adopt(draftId, "2026-11-10", "  "))).toBe(
      "The director confirming the Board adopted them is required.",
    );

    const { documentId, version } = await adopt(draftId);
    expect(version).toBe(1);
    const detail = (await getAssociationDocumentDetail(database, associationId, documentId, clock.now()))!;
    expect(detail.document).toMatchObject({
      section: "retention_rules",
      title: "Records retention rules",
      documentDate: "2026-11-10",
      adoptionDirector: "Ruth Alvarez",
      madeFromDraft: true,
      accessibilityWarning: null,
      ownerArea: { kind: "not_published" },
    });
    expect(detail.document.postedCopy).toMatchObject({ contentType: "application/pdf", fileName: "Records retention rules 2026-11-10.pdf" });
    expect(await retentionStatus(associationId)).toEqual({ kind: "missing" });
  });

  it("is refused with no saved draft", async () => {
    const { adopt } = await association();
    expect(await refusal(adopt("00000000-0000-4000-8000-000000000000"))).toBe(
      "Save the draft before recording the Board's adoption of it.",
    );
  });

  it("is published like any document, and owners see the rules with the day the Board adopted them", async () => {
    const { associationId, saveDraft, adopt, publish } = await association();
    const { draftId } = await saveDraft("1. Keeping period. Seven years.\n\n2. Bids. One year.");
    const { documentId, documentVersionId } = await adopt(draftId);
    await publish(documentId);

    expect(await retentionStatus(associationId)).toEqual({ kind: "posted" });
    const section = (await ownerAssociationDocuments(database, associationId, clock.now())).find(
      (candidate) => candidate.info.section === "retention_rules",
    )!;
    expect(section.documents.map((document) => [document.title, document.documentDate])).toEqual([
      ["Records retention rules", "2026-11-10"],
    ]);
    const file = (await ownerDocumentFile(database, files, associationId, documentVersionId, clock.now()))!;
    expect(checkPdfAccessibility(file.bytes)).toEqual({ hasTextLayer: true, tagged: true });
    // The words shown, line by line: each paragraph of the draft, then the day the Board adopted it.
    const shown = [...Buffer.from(file.bytes).toString("latin1").matchAll(/\((.*?)\) Tj/g)].map((match) => match[1]).join(" ");
    expect(shown).toBe(
      "Records retention rules 1. Keeping period. Seven years. 2. Bids. One year. " +
        "Adopted by the Board of Directors of Test Lakes Homeowners' Association, Inc. on November 10, 2026.",
    );
  });

  it("makes a new version of the rules once there are some: owners keep the old ones until it is published", async () => {
    const { associationId, saveDraft, adopt, publish } = await association();
    const { documentId } = await adopt((await saveDraft("Old rules.")).draftId, "2026-01-15");
    await publish(documentId);

    clock.set(days(1));
    const next = await adopt((await saveDraft("New rules.")).draftId, "2026-11-16");
    expect(next).toMatchObject({ documentId, version: 2 });
    const { document } = (await getAssociationDocumentDetail(database, associationId, documentId, clock.now()))!;
    expect(document.versions.map((version) => [version.version, version.documentDate, version.publication !== null])).toEqual([
      [2, "2026-11-16", false],
      [1, "2026-01-15", true],
    ]);
    expect(document.ownerArea).toMatchObject({ kind: "shown", version: 1 });
  });
});

describe("an uploaded adopted policy (D-090)", () => {
  it("needs the Board's adoption date and the director confirming it", async () => {
    const { associationId, manager, postedCopy } = await association();
    const add = async (documentDate: string, adoptionDirector: string | null) =>
      run(addAssociationDocument, manager, {
        associationId,
        section: "retention_rules",
        title: "Records retention policy",
        documentDate,
        adoptionDirector,
        postedCopy: await postedCopy(),
      });
    expect(await refusal(add("2026-11-10", null))).toBe("The director confirming the Board adopted them is required.");
    expect(await refusal(add("2026-12-01", "Ruth Alvarez"))).toBe(
      "The date the Board adopted the retention rules can't be after today.",
    );
    const { documentId } = await add("2026-11-10", "Ruth Alvarez");
    expect((await getAssociationDocumentDetail(database, associationId, documentId, clock.now()))!.document).toMatchObject({
      documentDate: "2026-11-10",
      adoptionDirector: "Ruth Alvarez",
      madeFromDraft: false,
    });

    // The section holds one document of rules: new rules replace it.
    expect(await refusal(add("2026-11-10", "Ruth Alvarez"))).toBe(
      "The retention rules are already uploaded. To post new rules, open them and use Replace.",
    );
    expect(
      await refusal(
        run(replaceAssociationDocument, manager, {
          associationId,
          documentId,
          title: "Records retention policy",
          documentDate: "2026-11-12",
          postedCopy: await postedCopy(),
        }),
      ),
    ).toBe("The director confirming the Board adopted them is required.");
  });

  it("is the only section that records an adoption", async () => {
    const { associationId, manager, postedCopy } = await association();
    expect(
      await refusal(
        run(addAssociationDocument, manager, {
          associationId,
          section: "rules",
          title: "Rules",
          documentDate: "2026-11-10",
          adoptionDirector: "Ruth Alvarez",
          postedCopy: await postedCopy(),
        }),
      ),
    ).toBe("Only the retention rules record the Board's adoption.");
  });
});

describe("disposal dates on Association documents (D-089; L-25)", () => {
  it("count 7 years, or the longer setting, from when each version stops being current, and delete nothing", async () => {
    const { associationId, manager, postedCopy, publish } = await association();
    const { documentId } = await run(addAssociationDocument, manager, {
      associationId,
      section: "rules",
      title: "Rules",
      documentDate: "2020-01-15",
      postedCopy: await postedCopy(),
    });
    await publish(documentId);
    const disposals = async () =>
      (await getAssociationDocumentDetail(database, associationId, documentId, clock.now()))!.document.versions.map((version) => version.disposal);
    expect(await disposals()).toEqual([{ kind: "after_currency_ends", years: 7 }]);

    // Replaced on 20 November: the first version stopped being current that day.
    clock.set(days(4));
    await run(replaceAssociationDocument, manager, {
      associationId,
      documentId,
      title: "Rules",
      documentDate: "2026-11-19",
      postedCopy: await postedCopy(),
    });
    expect(await disposals()).toEqual([
      { kind: "after_currency_ends", years: 7 },
      { kind: "on", date: "2033-11-20", from: "2026-11-20", years: 7, counts: "from_end_of_currency" },
    ]);

    await run(editAssociationRecord, manager, { associationId, changes: { longerRetentionYears: 10 } });
    expect((await disposals())[1]).toMatchObject({ date: "2036-11-20", years: 10 });

    // Long past every date, both versions are still there.
    clock.set(days(365 * 12));
    expect(await disposals()).toHaveLength(2);
  });

  it("follow an insurance policy's expiry", async () => {
    const { associationId, manager, postedCopy } = await association();
    const { documentId } = await run(addAssociationDocument, manager, {
      associationId,
      section: "insurance",
      title: "General liability policy",
      documentDate: "2026-06-01",
      expiresOn: "2027-05-31",
      postedCopy: await postedCopy(),
    });
    const { document } = (await getAssociationDocumentDetail(database, associationId, documentId, clock.now()))!;
    expect(document.disposal).toEqual({
      kind: "on",
      date: "2034-06-01",
      from: "2027-06-01",
      years: 7,
      counts: "from_end_of_currency",
    });
  });
});
