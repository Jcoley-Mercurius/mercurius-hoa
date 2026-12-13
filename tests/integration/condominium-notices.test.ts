import { afterAll, describe, expect, it } from "vitest";

import { CONDOMINIUM_REDACTION_CHECKLIST } from "@/lib/association-documents";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import {
  addAgendaItem,
  createNotice,
  publishNotice,
  uploadNoticeAffidavit,
  type AgendaItemDetails,
} from "@/server/notices/commands";
import { getDutyChecklist, getNotice } from "@/server/notices/queries";
import { ownerAssociationDocuments } from "@/server/owner-area/association-documents";
import { loadPublicNotices } from "@/server/site/public-site";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket #152: a condominium's notice duties, affidavits and quarterly Board
 * Meetings (D-264, D-267, D-273 to D-275; § 718.112(2)(c)–(e),
 * § 718.111(12)(g)2.r). Chapter 720 behaves as before.
 */

const database = createDatabase();
const files = createFileStore();
// Monday 16 November 2026, 2:00 pm EST.
const R = new Date("2026-11-16T19:00:00Z");
const clock = new FakeClock(R);
const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

/** Monday 14 December 2026 at 7:00 pm EST. */
const MEETING = { meetingDate: "2026-12-14", startTime: "19:00", place: "Clubhouse, 1 Mangrove Way" };
const DIRECTOR = "Avery Director";
const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

async function association(governingChapter: "720" | "718", declaredParcelCount = 48) {
  clock.set(R);
  const { associationId } = await createTestAssociation(run, { governingChapter });
  const manager = await invitedManager({ run, mailer }, associationId, "Test Manager");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Mangrove Point", firmName: "Test Firm", firmPhone: "(239) 555-0100", declaredParcelCount },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: DIRECTOR });
  return { associationId, manager };
}

async function boardMeeting(associationId: string, manager: Actor, items: AgendaItemDetails[]) {
  const { noticeId } = await run(createNotice, manager, {
    associationId,
    meetingType: "board_meeting",
    details: { meetingKind: "regular", ...MEETING, authorisingDirector: DIRECTOR },
  });
  for (const item of items) await run(addAgendaItem, manager, { associationId, noticeId, ...item });
  return noticeId;
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  if (!(error instanceof CommandRefused)) throw new Error(`Expected a refusal, got ${String(error)}`);
  return error.message;
}

describe("a condominium's notice duties (D-264)", () => {
  it("lists the 14-day mailing and posting and the affidavit for a special assessment", async () => {
    const { associationId, manager } = await association("718");
    const noticeId = await boardMeeting(associationId, manager, [
      { title: "Garage repair", assessment: "special", assessmentNature: "$1,250 per unit to repair the garage" },
    ]);
    const { websiteDeadline } = await run(publishNotice, manager, { associationId, noticeId });
    expect(websiteDeadline).toEqual(new Date("2026-12-01T00:00:00Z"));

    const checklist = await getDutyChecklist(database, associationId, noticeId, clock.now());
    expect(checklist!.lines.map((line) => [line.duty, line.citation])).toEqual([
      ["fourteen_day", "§ 718.112(2)(c)1."],
      ["affidavit", "§ 718.112(2)(c)1.; § 718.111(12)(g)2.r"],
    ]);
  });

  it("makes a proposed annual budget a 14-day meeting, printed on the Notices Page", async () => {
    const { associationId, manager } = await association("718");
    const noticeId = await boardMeeting(associationId, manager, [{ title: "Adopt the 2027 budget", proposedBudget: true }]);
    await run(publishNotice, manager, { associationId, noticeId });
    const checklist = await getDutyChecklist(database, associationId, noticeId, clock.now());
    expect(checklist!.lines.map((line) => line.duty)).toEqual(["board_posting", "budget_notice", "affidavit"]);
    const [notice] = await loadPublicNotices(database, associationId);
    expect(notice!.agenda[0]).toMatchObject({ proposedBudget: true });
  });

  it("refuses the budget flag and the Owner questions item in Chapter 720", async () => {
    const { associationId, manager } = await association("720", 120);
    const { noticeId } = await run(createNotice, manager, {
      associationId,
      meetingType: "board_meeting",
      details: { meetingKind: "regular", ...MEETING },
    });
    expect(await refusal(run(addAgendaItem, manager, { associationId, noticeId, title: "Budget", proposedBudget: true }))).toMatch(
      /^The Proposed annual budget flag is for a condominium's meetings/,
    );
    expect(await refusal(run(addAgendaItem, manager, { associationId, noticeId, title: "", kind: "owner_questions" }))).toMatch(
      /^An Owner questions item is for a condominium's Board Meeting/,
    );
  });
});

describe("a condominium's affidavit (§ 718.111(12)(g)2.r, D-275)", () => {
  const affidavitUpload = async (associationId: string) => ({
    uploadId: await upload(files, associationId, pdf("Affidavit of notice"), "application/pdf"),
    fileName: "affidavit.pdf",
  });

  it("is kept for a Board Meeting and Published under Affidavits as it is uploaded", async () => {
    const { associationId, manager } = await association("718");
    const noticeId = await boardMeeting(associationId, manager, [{ title: "Pet rule", parcelUseRuleChange: true }]);
    await run(publishNotice, manager, { associationId, noticeId });

    const upload = (details: { signedOn?: string; redactionConfirmed?: readonly string[] }) =>
      affidavitUpload(associationId).then((file) =>
        run(uploadNoticeAffidavit, manager, {
          associationId,
          noticeId,
          ...file,
          authorisingDirector: DIRECTOR,
          redactionConfirmed: CONDOMINIUM_REDACTION_CHECKLIST,
          ...details,
        }),
      );
    expect(await refusal(upload({ signedOn: "" }))).toBe("Enter the date the affidavit was signed.");
    expect(await refusal(upload({ signedOn: "2026-11-17" }))).toBe("The date the affidavit was signed can't be after today.");
    expect(await refusal(upload({ signedOn: "2026-11-16", redactionConfirmed: [] }))).toMatch(/^Confirm every item on the/);

    const { version, documentId } = await upload({ signedOn: "2026-11-16" });
    expect(version).toBe(1);
    expect(documentId).not.toBeNull();

    const sections = await ownerAssociationDocuments(database, associationId, clock.now());
    expect(sections.find((section) => section.info.section === "affidavits")!.documents).toMatchObject([
      { title: "Affidavit of notice: Board Meeting, Monday, December 14, 2026, 7:00 PM", documentDate: "2026-11-16" },
    ]);
    const checklist = await getDutyChecklist(database, associationId, noticeId, clock.now());
    expect(checklist!.lines.find((line) => line.duty === "affidavit")!.status).toMatchObject({ outcome: "uploaded" });
    const notice = await getNotice(database, associationId, noticeId);
    expect(notice!.affidavits).toMatchObject([{ version: 1, associationDocumentId: documentId }]);
  });

  it("waits for the Notice to be published", async () => {
    const { associationId, manager } = await association("718");
    const noticeId = await boardMeeting(associationId, manager, [{ title: "Call to order" }]);
    const file = await affidavitUpload(associationId);
    expect(
      await refusal(
        run(uploadNoticeAffidavit, manager, {
          associationId,
          noticeId,
          ...file,
          signedOn: "2026-11-16",
          authorisingDirector: DIRECTOR,
          redactionConfirmed: CONDOMINIUM_REDACTION_CHECKLIST,
        }),
      ),
    ).toBe("Publish the Notice first. Its affidavit is evidence of the notice given.");
  });

  it("stays a Members' Meeting's only, and never Published, in Chapter 720", async () => {
    const { associationId, manager } = await association("720", 120);
    const noticeId = await boardMeeting(associationId, manager, [{ title: "Call to order" }]);
    const file = await affidavitUpload(associationId);
    expect(await refusal(run(uploadNoticeAffidavit, manager, { associationId, noticeId, ...file }))).toBe(
      "Only a Members' Meeting Notice has an affidavit (§ 720.306(5)).",
    );
  });
});

describe("Owner questions and the quarterly warning (§ 718.112(2)(c), D-267, D-274)", () => {
  it("takes its default title, and clears the warning", async () => {
    const { associationId, manager } = await association("718");
    const noticeId = await boardMeeting(associationId, manager, [{ title: "Call to order" }]);
    expect((await getNotice(database, associationId, noticeId))!.ownerQuestionsWarning).toMatchObject({
      id: "2026-Q4",
      name: "October to December 2026",
    });

    await run(addAgendaItem, manager, { associationId, noticeId, title: "", kind: "owner_questions" });
    const notice = await getNotice(database, associationId, noticeId);
    expect(notice!.agenda.at(-1)).toMatchObject({ kind: "owner_questions", title: "Unit Owners' questions to the Board" });
    expect(notice!.ownerQuestionsWarning).toBeNull();
  });

  it("warns without refusing, and the audit records it", async () => {
    const { associationId, manager } = await association("718");
    const noticeId = await boardMeeting(associationId, manager, [{ title: "Call to order" }]);
    await run(publishNotice, manager, { associationId, noticeId });
    const entry = (await listAuditEntries(database, associationId)).at(-1);
    expect(entry).toMatchObject({ command: "notice.publish", detail: { ownerQuestionsWarning: "2026-Q4" } });
  });

  it("doesn't warn a condominium of 10 Units, or a Chapter 720 Association", async () => {
    for (const [chapter, count] of [
      ["718", 10],
      ["720", 120],
    ] as const) {
      const { associationId, manager } = await association(chapter, count);
      const noticeId = await boardMeeting(associationId, manager, [{ title: "Call to order" }]);
      expect((await getNotice(database, associationId, noticeId))!.ownerQuestionsWarning).toBeNull();
    }
  });

  it("refuses an Owner questions item on a Unit Owners' Meeting", async () => {
    const { associationId, manager } = await association("718");
    const { noticeId } = await run(createNotice, manager, {
      associationId,
      meetingType: "members_meeting",
      details: { meetingKind: "annual", ...MEETING },
    });
    expect(await refusal(run(addAgendaItem, manager, { associationId, noticeId, title: "", kind: "owner_questions" }))).toMatch(
      /^An Owner questions item goes on a Board Meeting's agenda/,
    );
  });
});
