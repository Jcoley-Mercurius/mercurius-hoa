import { afterAll, describe, expect, it, vi } from "vitest";

import { CONDOMINIUM_REDACTION_CHECKLIST, REDACTION_CHECKLIST, refileSectionsFor, type UploadSection } from "@/lib/association-documents";
import { describeMercuriusActivity } from "@/lib/mercurius-activity";
import {
  addAssociationDocument,
  confirmNoneAsOf,
  publishToOwnerArea,
  refileAssociationDocument,
} from "@/server/association-documents/commands";
import { listAssociationDocuments } from "@/server/association-documents/queries";
import { editAssociationRecord, launchSite, recordBudget } from "@/server/associations/commands";
import { parcelCountNotes } from "@/server/associations/parcel-count";
import { getAssociationRecord, listAuditEntries, listMercuriusActivity } from "@/server/associations/queries";
import { competitiveBidsFigureNow } from "@/server/bid-requests/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner, READ_ONLY } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { FakeDomainHosting } from "@/server/domains/hosting";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { ownerAssociationDocuments } from "@/server/owner-area/association-documents";
import { listReminders } from "@/server/reminders/queries";
import { recordDeparture } from "@/server/staff-console/addresses";
import { changeGoverningChapter, getAssociationSetup } from "@/server/staff-console/associations";
import { createStaffConsoleDatabase } from "@/server/staff-console/database";
import { addStaffLogin } from "@/server/staff-console/logins";
import { createStaffServices, type SignedInStaff } from "@/server/staff-console/services";
import { fictionalPdf } from "@/seed/pdf";
import { createTestAssociation, invitedManager, PASSWORD, uniqueEmail, upload } from "./support";

/**
 * Ticket #156: Mercurius Staff correct an Association's governing chapter after
 * launch, with a reason, logged as Mercurius activity (D-258). Every Published
 * document and its history stays; documents in a section the new catalog
 * doesn't have are listed for the Manager to re-file; everything that follows
 * the chapter follows the new one (D-260). Boundary case B11, both ways.
 */

vi.setConfig({ testTimeout: 60_000 });

const database = createDatabase();
const staffDatabase = createStaffConsoleDatabase();
afterAll(async () => {
  await database.close();
  await staffDatabase.close();
});

// Wednesday 2 December 2026, 10:00 am EST.
const NOW = new Date("2026-12-02T15:00:00Z");
const PDF = fictionalPdf({ title: "Fictional record", paragraphs: ["For a test."] });
const REASON = "The declaration of condominium was recorded in 1998; it was set up as Chapter 720 by mistake.";

async function launched(governingChapter: "720" | "718") {
  const clock = new FakeClock(NOW);
  const mailer = new MemoryTransport();
  const files = createFileStore();
  const run = createCommandRunner({ database, clock, mailer, files });
  const services = createStaffServices({ database: staffDatabase, clock, mailer, hosting: new FakeDomainHosting() });
  const name = "Sam Staff";
  const email = uniqueEmail("staff", "mercuriusmarketplace.com");
  const staff: SignedInStaff = { id: await addStaffLogin({ name, email, password: PASSWORD }), name, email, twoFactorEnabled: true };

  const { associationId } = await createTestAssociation(run, { governingChapter });
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Whitfield");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Lakeside Management", firmPhone: "(239) 555-0199", declaredParcelCount: 48 },
  });
  await run(recordBudget, manager, { associationId, fiscalYear: 2026, amountCents: 720_000_00 });
  await run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez" });

  const add = async (section: UploadSection, title: string, extra: { expiresOn?: string } = {}) =>
    (
      await run(addAssociationDocument, manager, {
        associationId,
        section,
        title,
        documentDate: "2026-11-20",
        postedCopy: { uploadId: await upload(files, associationId, PDF, "application/pdf"), fileName: `${title}.pdf` },
        ...extra,
      })
    ).documentId;
  const publish = (documentId: string) =>
    run(publishToOwnerArea, manager, {
      associationId,
      record: { type: "association_document", documentId },
      authorisingDirector: "Ruth Alvarez",
      redactionConfirmed: governingChapter === "718" ? CONDOMINIUM_REDACTION_CHECKLIST : REDACTION_CHECKLIST,
    });
  const correct = (to: "720" | "718", reason = REASON) =>
    changeGoverningChapter(services, staff, associationId, { governingChapter: to, reason });
  const refile = (documentId: string, section: string) =>
    run(refileAssociationDocument, manager, { associationId, documentId, section });
  const workspace = () => listAssociationDocuments(database, associationId, clock.now());
  const owners = () => ownerAssociationDocuments(database, associationId, clock.now());
  const reminderCodes = async () => (await listReminders(database, associationId, clock.now())).map((r) => r.code);
  const note = async () => {
    const record = (await getAssociationRecord(database, associationId))!;
    return parcelCountNotes({
      governingChapter: record.governingChapter,
      containsTimeshareUnits: record.containsTimeshareUnits,
      declared: record.declaredParcelCount,
      onRoster: record.rosterParcelCount,
    }).find((n) => n.kind === "website_voluntary");
  };
  return { clock, run, staffDatabase, services, staff, associationId, manager, add, publish, correct, refile, workspace, owners, reminderCodes, note };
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

/**
 * Every version, publication and removal of every document, as the Workspace
 * lists them. Not the disposal dates: those follow the chapter.
 */
async function history(workspace: () => ReturnType<typeof listAssociationDocuments>) {
  const { sections } = await workspace();
  return sections
    .flatMap(({ documents }) => documents)
    .map((document) => ({
      id: document.id,
      title: document.title,
      ownerArea: document.ownerArea,
      versions: document.versions.map((version) => ({ ...version, disposal: undefined })),
    }))
    .toSorted((a, b) => a.id.localeCompare(b.id));
}

describe("B11: a Chapter 720 Association launched in error, corrected to 718", () => {
  it("keeps every Published document and its history, and lists the misfits for re-filing", async () => {
    const world = await launched("720");
    const { add, publish, correct, workspace, owners, associationId } = world;
    const declaration = await add("declaration", "Declaration of Condominium");
    const policy = await add("insurance", "Master insurance policy", { expiresOn: "2027-06-30" });
    await publish(declaration);
    await publish(policy);
    const before = await history(workspace);

    expect(await correct("718")).toEqual({ from: "720", to: "718" });

    // Nothing is lost: the same documents, versions and publish records.
    expect(await history(workspace)).toEqual(before);
    expect((await getAssociationSetup(world.staffDatabase, associationId, NOW))?.governingChapter).toBe("718");

    // The Workspace lists the condominium catalog, then the insurance policy, which it has no section for.
    const { chapter, sections } = await workspace();
    expect(chapter).toBe("718");
    expect(sections.at(-1)).toMatchObject({ info: { section: "insurance" }, documents: [{ id: policy }] });
    expect(sections.filter(({ info }) => info.section === "insurance")).toHaveLength(1);

    // Owners still see both: the policy under its own heading, after the catalog's sections.
    const shown = await owners();
    expect(shown.at(-1)).toMatchObject({ info: { section: "insurance" }, documents: [{ title: "Master insurance policy" }] });
    expect(shown.find((s) => s.info.section === "declaration")?.documents).toMatchObject([{ title: "Declaration of Condominium" }]);
    expect(shown.some((s) => s.info.section === "minutes")).toBe(true);
  });

  it("re-files a misfit into a section of the new catalog, keeping it Published", async () => {
    const { add, publish, correct, refile, workspace, owners, associationId } = await launched("720");
    const declaration = await add("declaration", "Declaration of Condominium");
    const policy = await add("insurance", "Master insurance policy", { expiresOn: "2027-06-30" });
    await publish(policy);
    await correct("718");

    const misfit = (await workspace()).sections.find(({ info }) => info.section === "insurance")!.documents[0]!;
    const offered = refileSectionsFor(misfit, "718").map((info) => info.section);
    expect(offered).toContain("other_documents");
    expect(offered).toContain("minutes");
    for (const section of ["budgets", "financial_reports", "director_certifications", "contracts_and_bids", "insurance"]) {
      expect(offered).not.toContain(section);
    }

    expect(await refusal(refile(policy, "budgets"))).toBe("Choose the section the document belongs in.");
    expect(await refusal(refile(declaration, "other_documents"))).toBe(
      "That document is already in a section of the Association's document catalog.",
    );

    const publication = misfit.ownerArea;
    expect(await refile(policy, "other_documents")).toEqual({ from: "insurance", to: "other_documents" });

    const { sections } = await workspace();
    expect(sections.some(({ info }) => info.section === "insurance")).toBe(false);
    const refiled = sections.find(({ info }) => info.section === "other_documents")!.documents;
    expect(refiled).toMatchObject([{ id: policy, ownerArea: publication, versionId: misfit.versionId }]);
    const shown = await owners();
    expect(shown.some((s) => s.info.section === "insurance")).toBe(false);
    expect(shown.find((s) => s.info.section === "other_documents")?.documents).toMatchObject([
      { title: "Master insurance policy" },
    ]);
    const entry = (await listAuditEntries(database, associationId)).at(-1);
    expect(entry).toMatchObject({
      command: "association_document.refile",
      actor: { kind: "manager", name: "Dana Whitfield" },
      detail: { documentId: policy, title: "Master insurance policy", from: "insurance", to: "other_documents" },
    });

    // Once re-filed it is in the catalog, so it can't be moved again this way.
    expect(await refusal(refile(policy, "minutes"))).toBe(
      "That document is already in a section of the Association's document catalog.",
    );
  });

  it("recalculates the figure, the note, the answers and the Reminders under Chapter 718", async () => {
    const { run, manager, correct, workspace, reminderCodes, note, associationId, clock } = await launched("720");
    await run(confirmNoneAsOf, manager, { associationId, section: "director_officer_contracts" });
    // 48 Parcels: under 100, so voluntary for Chapter 720.
    expect(await note()).toMatchObject({ reasons: ["under_100_parcels"] });
    expect((await competitiveBidsFigureNow(database, associationId, clock.now())).percent).toBe(10);
    const codes = await reminderCodes();
    expect(codes).not.toContain("L3");

    await correct("718");

    // 48 Units: a condominium's website is required from 25, so no note.
    expect(await note()).toBeUndefined();
    expect(await competitiveBidsFigureNow(database, associationId, clock.now())).toMatchObject({
      governingChapter: "718",
      percent: 5,
      thresholdCents: 36_000_00,
    });
    // The condominium launch lines are unticked on a live site.
    expect(await reminderCodes()).toEqual(expect.arrayContaining(["L3", "L4"]));
    // A Chapter 720 "None as of" isn't a condominium's answer, so k needs one again.
    const k = (await workspace()).checklist.find((item) => item.section === "director_officer_contracts");
    expect(k?.status.kind).toBe("missing");
  });

  it("needs a reason, a different chapter, and is logged as Mercurius activity", async () => {
    const { correct, associationId } = await launched("720");
    await expect(correct("718", "   ")).rejects.toThrow("Say why the chapter is being corrected.");
    await expect(correct("718", "x".repeat(501))).rejects.toThrow("Keep the reason to 500 characters.");
    await expect(correct("720")).rejects.toThrow("Chapter 720 already governs the Association.");

    await correct("718");
    const entry = (await listMercuriusActivity(database, associationId))[0]!;
    expect(entry).toMatchObject({
      command: "association.change_chapter",
      actor: { kind: "staff", name: "Sam Staff" },
      detail: { from: "720", to: "718", reason: REASON, timeshareCleared: false },
    });
    expect(describeMercuriusActivity(entry)).toBe(
      `Corrected the governing chapter from Chapter 720 (homeowners' association) to Chapter 718 (condominium association): ${REASON}`,
    );
  });
});

describe("B11 the other way: a condominium corrected to Chapter 720", () => {
  it("keeps its condominium documents Published, lists them for re-filing, and recalculates under Chapter 720", async () => {
    const world = await launched("718");
    const { run, manager, add, publish, correct, refile, workspace, owners, reminderCodes, note, associationId, clock } = world;
    await run(editAssociationRecord, manager, { associationId, changes: { containsTimeshareUnits: true } });
    const minutes = await add("minutes", "Board minutes, 10 November 2026");
    const study = await add("reserve_study", "Structural integrity reserve study");
    await publish(minutes);
    await publish(study);
    expect((await workspace()).sections.find(({ info }) => info.section === "minutes")?.documents[0]?.disposal).toEqual({
      kind: "permanent",
    });
    expect(await note()).toMatchObject({ reasons: ["contains_timeshare_units"] });
    expect(await reminderCodes()).toEqual(expect.arrayContaining(["L3", "L4"]));
    const before = await history(workspace);

    await correct("720", "The community is a homeowners' association: there is no declaration of condominium.");

    expect(await history(workspace)).toEqual(before);
    const record = await getAssociationRecord(database, associationId);
    expect(record).toMatchObject({ governingChapter: "720", containsTimeshareUnits: false });
    const entry = (await listMercuriusActivity(database, associationId))[0]!;
    expect(entry.detail).toMatchObject({ from: "718", to: "720", timeshareCleared: true });
    expect(describeMercuriusActivity(entry)).toContain("“Contains timeshare units” is cleared");

    // The minutes and the reserve study are listed after the Chapter 720 catalog, still shown to owners.
    const { sections } = await workspace();
    expect(sections.slice(-2).map(({ info }) => info.section)).toEqual(["minutes", "reserve_study"]);
    expect((await owners()).slice(-2).map((s) => [s.info.section, s.documents.map((d) => d.title)])).toEqual([
      ["minutes", ["Board minutes, 10 November 2026"]],
      ["reserve_study", ["Structural integrity reserve study"]],
    ]);

    // Retention, the note, the figure and the Reminders follow Chapter 720.
    const kept = sections.find(({ info }) => info.section === "minutes")!.documents[0]!;
    expect(kept.disposal).toEqual({ kind: "after_currency_ends", years: 7 });
    expect(await note()).toMatchObject({ reasons: ["under_100_parcels"] });
    expect((await competitiveBidsFigureNow(database, associationId, clock.now())).percent).toBe(10);
    const codes = await reminderCodes();
    expect(codes).not.toContain("L3");
    expect(codes).not.toContain("L4");

    // Chapter 720 has fewer sections an ordinary document goes into.
    expect(refileSectionsFor(kept, "720").map((info) => info.section)).toEqual([
      "articles",
      "bylaws",
      "declaration",
      "rules",
      "director_officer_contracts",
      "conflict_documents",
      "other_documents",
    ]);
    await refile(minutes, "other_documents");
    expect((await owners()).find((s) => s.info.section === "other_documents")?.documents).toMatchObject([
      { title: "Board minutes, 10 November 2026" },
    ]);
  });

  it("is refused once the Association has left Mercurius HOA", async () => {
    const { correct, associationId, services, staff } = await launched("718");
    await recordDeparture(services, staff, associationId, {
      authorisingDirector: "Ruth Alvarez",
      writtenInstruction: "Letter of 1 December 2026, e-mailed to support",
    });
    await expect(correct("720")).rejects.toThrow(READ_ONLY);
    expect((await getAssociationRecord(database, associationId))?.governingChapter).toBe("718");
  });
});
