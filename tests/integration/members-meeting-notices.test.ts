import { afterAll, describe, expect, it } from "vitest";

import { REDACTION_CHECKLIST } from "@/lib/association-documents";
import { publishToOwnerArea } from "@/server/association-documents/commands";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import {
  addAgendaItem,
  attachAgendaDocument,
  createNotice,
  discardNoticeChanges,
  editAgendaItem,
  editNotice,
  publishAgendaDocument,
  publishNotice,
  removeAgendaDocument,
  uploadNoticeAffidavit,
  withdrawNotice,
  type MeetingDetails,
} from "@/server/notices/commands";
import { getNotice, workingDeadline } from "@/server/notices/queries";
import { ownerMeetingDocuments } from "@/server/owner-area/meeting-documents";
import { arrangeNotices, loadPublicNotices } from "@/server/site/public-site";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 24: Members' Meeting Notices (D-075, D-077, D-079, D-080, D-092;
 * § 720.306(4), (5), (7); L-12, L-13, L-15). An annual or special meeting goes on
 * the website 14 days ahead, with the bylaws' delivery deadline beside it; a
 * special one needs its purposes; an adjourned one links its original meeting,
 * warns under 48 hours and needs no Notice once announced. The signed affidavit
 * is kept in the Workspace and never Published. Its Agenda Item documents are
 * posted by default, each with its own 7-day deadline.
 */

const database = createDatabase();
const files = createFileStore();
// R: Monday 16 November 2026, 2:00 pm EST.
const R = new Date("2026-11-16T19:00:00Z");
const clock = new FakeClock(R);
const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

/** Monday 14 December 2026 at 7:00 pm EST. */
const MEETING = { meetingDate: "2026-12-14", startTime: "19:00", place: "Clubhouse, 1 Heron Way" };
/** 14 days before: Monday 30 November at 7:00 pm EST. */
const FOURTEEN_DAYS = new Date("2026-12-01T00:00:00Z");
/** 7 days before: Monday 7 December at 7:00 pm EST. */
const SEVEN_DAYS = new Date("2026-12-08T00:00:00Z");
/** 48 hours before: Saturday 12 December at 7:00 pm EST. */
const FORTY_EIGHT_HOURS = new Date("2026-12-13T00:00:00Z");

const DIRECTOR = "Avery Director";
const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

async function association(settings: { membersMeetingNoticeDays?: number; membersMeetingBylawsOwnRule?: boolean } = {}) {
  clock.set(R);
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Test Manager");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Test Firm", firmPhone: "(239) 555-0100", ...settings },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: DIRECTOR });
  return { associationId, manager };
}

/** A Members' Meeting draft with one plain item. */
async function draft(associationId: string, manager: Actor, details: Partial<MeetingDetails> = {}) {
  const { noticeId } = await run(createNotice, manager, {
    associationId,
    meetingType: "members_meeting",
    details: { meetingKind: "annual", ...MEETING, authorisingDirector: DIRECTOR, ...details },
  });
  await run(addAgendaItem, manager, { associationId, noticeId, title: "Call to order" });
  return noticeId;
}

async function document(associationId: string, title: string) {
  return { uploadId: await upload(files, associationId, pdf(title), "application/pdf"), title };
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  if (!(error instanceof CommandRefused)) throw new Error(`Expected a refusal, got ${String(error)}`);
  return error.message;
}

async function lastAudit(associationId: string) {
  return (await listAuditEntries(database, associationId)).at(-1);
}

describe("drafting a Members' Meeting Notice (D-075)", () => {
  it("must say whether it is annual, special or adjourned, and can't be an emergency", async () => {
    const { associationId, manager } = await association();
    const create = (meetingKind?: MeetingDetails["meetingKind"]) =>
      run(createNotice, manager, { associationId, meetingType: "members_meeting", details: { ...MEETING, meetingKind } });
    const question = "Say whether the Members' Meeting is annual, special or adjourned.";
    expect(await refusal(create())).toBe(question);
    expect(await refusal(create("emergency"))).toBe(question);
    expect(await refusal(create("regular"))).toBe(question);

    // And a Board Meeting takes none of a Members' Meeting's kinds.
    expect(
      await refusal(
        run(createNotice, manager, { associationId, meetingType: "board_meeting", details: { ...MEETING, meetingKind: "annual" } }),
      ),
    ).toBe("A Board Meeting is either regular or an emergency.");
  });

  it("takes no Board Meeting flags on its items (§ 720.303(2)(c)2, (2)(d))", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    const problem =
      "The Assessment, Parcel-use rule change and Owner petition flags are for a Board Meeting's agenda (§ 720.303(2)(c)2, (2)(d)).";
    expect(
      await refusal(
        run(addAgendaItem, manager, {
          associationId,
          noticeId,
          title: "Seawall repair",
          assessment: "special",
          assessmentNature: "$1,250 per parcel",
        }),
      ),
    ).toBe(problem);
    expect(
      await refusal(run(addAgendaItem, manager, { associationId, noticeId, title: "Parking rules", parcelUseRuleChange: true })),
    ).toBe(problem);
    expect(
      await refusal(
        run(addAgendaItem, manager, { associationId, noticeId, title: "Petitioned item", petitionReceivedOn: "2026-11-02" }),
      ),
    ).toBe(problem);
  });
});

describe("an annual Members' Meeting's deadlines (D-077, L-12)", () => {
  it("is due on the website 14 days ahead, and shows the bylaws' delivery deadline beside it", async () => {
    const { associationId, manager } = await association({ membersMeetingNoticeDays: 30 });
    const noticeId = await draft(associationId, manager);

    const notice = (await getNotice(database, associationId, noticeId))!;
    const deadline = workingDeadline(notice, R);
    expect(deadline).toMatchObject({ period: "14 days", websiteDeadline: FOURTEEN_DAYS, late: false });
    // 30 days before 7:00 pm EST on 14 December is 7:00 pm EST on 14 November.
    expect(deadline.deliveryDeadline).toEqual(new Date("2026-11-15T00:00:00Z"));

    expect(await run(publishNotice, manager, { associationId, noticeId })).toEqual({
      version: 1,
      websiteDeadline: FOURTEEN_DAYS,
      late: false,
    });
    const [shown] = await loadPublicNotices(database, associationId);
    expect(shown).toMatchObject({ meetingType: "members_meeting", meetingKind: "annual", purposes: null });
  });

  it("warns under 14 days, and publishes once the warning is acknowledged (D-025)", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    clock.set(new Date("2026-12-04T15:00:00Z"));
    expect(await refusal(run(publishNotice, manager, { associationId, noticeId }))).toBe(
      "This Notice is late: the calculated deadline was November 30, 2026 at 7:00 PM EST. Acknowledge the late warning to publish it.",
    );
    expect(await run(publishNotice, manager, { associationId, noticeId, acknowledgeLate: true })).toMatchObject({
      late: true,
      websiteDeadline: FOURTEEN_DAYS,
    });
  });
});

describe("a special Members' Meeting's purposes (§ 720.306(4))", () => {
  it("can't be published without its purposes, and prints them once stated", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager, { meetingKind: "special" });
    expect(await refusal(run(publishNotice, manager, { associationId, noticeId }))).toBe(
      "State the purposes of the special meeting before publishing. The notice must include them (§ 720.306(4)).",
    );

    const purposes = "To vote on amending the Declaration's parking restrictions.";
    await run(editNotice, manager, { associationId, noticeId, changes: { purposes } });
    await run(publishNotice, manager, { associationId, noticeId });

    const [shown] = await loadPublicNotices(database, associationId);
    expect(shown).toMatchObject({ meetingKind: "special", purposes });
    expect((await lastAudit(associationId))?.detail).toMatchObject({ noticeId, version: 1 });
  });

  it("is a correction when the purposes change, and can be discarded back", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager, { meetingKind: "special", purposes: "To elect a director." });
    await run(publishNotice, manager, { associationId, noticeId });

    await run(editNotice, manager, { associationId, noticeId, changes: { purposes: "To fill a vacancy on the Board." } });
    expect((await getNotice(database, associationId, noticeId))!.unpublishedChanges).toEqual(["purposes"]);
    await run(discardNoticeChanges, manager, { associationId, noticeId });
    expect((await getNotice(database, associationId, noticeId))!).toMatchObject({
      purposes: "To elect a director.",
      unpublishedChanges: [],
    });

    // Turning it into an annual meeting drops the purposes: a correction of both.
    await run(editNotice, manager, { associationId, noticeId, changes: { meetingKind: "annual" } });
    const corrected = (await getNotice(database, associationId, noticeId))!;
    expect(corrected).toMatchObject({ meetingKind: "annual", purposes: null });
    expect(corrected.unpublishedChanges).toEqual(["meetingKind", "purposes"]);
    await run(publishNotice, manager, { associationId, noticeId });
    const [shown] = await loadPublicNotices(database, associationId);
    expect(shown).toMatchObject({ meetingKind: "annual", purposes: null });
    expect(shown!.previousVersions[0]).toMatchObject({ meetingKind: "special", purposes: "To elect a director." });
  });

  it("keeps purposes off every other kind of meeting", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager, { purposes: "Ignored on an annual meeting." });
    expect((await getNotice(database, associationId, noticeId))!.purposes).toBeNull();
  });
});

describe("an adjourned Members' Meeting (D-077, § 720.306(7), L-13)", () => {
  /** The annual meeting of 30 November, published, and an adjourned meeting continuing it on 14 December. */
  async function adjourned(details: Partial<MeetingDetails> = {}) {
    const { associationId, manager } = await association();
    const original = await draft(associationId, manager, { meetingDate: "2026-11-30" });
    await run(publishNotice, manager, { associationId, noticeId: original, acknowledgeLate: true });
    const noticeId = await draft(associationId, manager, { meetingKind: "adjourned", ...details });
    return { associationId, manager, original, noticeId };
  }

  it("names the meeting it continues: another Members' Meeting, needed to publish", async () => {
    const { associationId, manager, original, noticeId } = await adjourned();
    expect(await refusal(run(publishNotice, manager, { associationId, noticeId }))).toBe(
      "Choose the Notice of the meeting that was adjourned before publishing.",
    );

    const board = await run(createNotice, manager, { associationId, meetingType: "board_meeting", details: MEETING });
    const continuing = (adjournedFromNoticeId: string) =>
      run(editNotice, manager, { associationId, noticeId, changes: { adjournedFromNoticeId } });
    expect(await refusal(continuing(board.noticeId))).toBe(
      "An adjourned Members' Meeting continues a Members' Meeting. Choose that meeting's Notice.",
    );
    expect(await refusal(continuing(noticeId))).toBe("A meeting can't be adjourned from itself.");
    expect(await refusal(continuing(crypto.randomUUID()))).toBe("There is no such Notice for the adjourned meeting.");

    await continuing(original);
    expect(await run(publishNotice, manager, { associationId, noticeId })).toEqual({
      version: 1,
      websiteDeadline: FORTY_EIGHT_HOURS,
      late: false,
    });

    // The Notices Page links the two both ways, and says which meeting it continues.
    const page = arrangeNotices(await loadPublicNotices(database, associationId), R, "America/New_York");
    const byId = new Map(page.upcoming.map((shown) => [shown.noticeId, shown]));
    expect(byId.get(noticeId)!.adjournedFrom?.noticeId).toBe(original);
    expect(byId.get(noticeId)!.related.map((related) => related.noticeId)).toEqual([original]);
    expect(byId.get(original)!.related.map((related) => related.noticeId)).toEqual([noticeId]);
  });

  it("warns as late only under 48 hours, with a note under 14 days", async () => {
    const { associationId, manager, original, noticeId } = await adjourned();
    await run(editNotice, manager, { associationId, noticeId, changes: { adjournedFromNoticeId: original } });

    // Ten days ahead: on time, but (4)(b)1.l's 14 days may also apply (L-13).
    const tenDaysAhead = new Date("2026-12-04T15:00:00Z");
    expect(workingDeadline((await getNotice(database, associationId, noticeId))!, tenDaysAhead)).toMatchObject({
      period: "48 hours",
      late: false,
      mayNeedFourteenDays: true,
      deliveryDeadline: null,
    });

    clock.set(new Date("2026-12-13T15:00:00Z"));
    expect(await refusal(run(publishNotice, manager, { associationId, noticeId }))).toMatch(/^This Notice is late/);
    expect(await run(publishNotice, manager, { associationId, noticeId, acknowledgeLate: true })).toMatchObject({ late: true });
  });

  it("has no deadline once announced before adjournment, and may still be published", async () => {
    const { associationId, manager, original, noticeId } = await adjourned();
    await run(editNotice, manager, {
      associationId,
      noticeId,
      changes: { adjournedFromNoticeId: original, announcedBeforeAdjournment: true },
    });
    clock.set(new Date("2026-12-14T15:00:00Z"));
    expect(workingDeadline((await getNotice(database, associationId, noticeId))!, clock.now())).toMatchObject({
      period: null,
      none: "announced_before_adjournment",
    });
    expect(await run(publishNotice, manager, { associationId, noticeId })).toEqual({
      version: 1,
      websiteDeadline: null,
      late: false,
    });
    const shown = (await loadPublicNotices(database, associationId)).find((notice) => notice.noticeId === noticeId);
    expect(shown).toMatchObject({ announcedBeforeAdjournment: true, adjournedFromNoticeId: original });
  });

  it("drops the link and the announcement if it stops being adjourned", async () => {
    const { associationId, manager, original, noticeId } = await adjourned({ announcedBeforeAdjournment: true });
    await run(editNotice, manager, { associationId, noticeId, changes: { adjournedFromNoticeId: original } });
    await run(editNotice, manager, { associationId, noticeId, changes: { meetingKind: "annual" } });
    expect((await getNotice(database, associationId, noticeId))!).toMatchObject({
      meetingKind: "annual",
      adjournedFromNoticeId: null,
      announcedBeforeAdjournment: false,
    });
  });
});

describe("the notice affidavit (D-079, D-092, L-15)", () => {
  it("is kept in versions on a Members' Meeting Notice, and recorded in the audit log", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    await run(publishNotice, manager, { associationId, noticeId });

    const first = await run(uploadNoticeAffidavit, manager, {
      associationId,
      noticeId,
      uploadId: await upload(files, associationId, pdf("Affidavit of mailing"), "application/pdf"),
      fileName: "Affidavit of mailing.pdf",
    });
    expect(first.version).toBe(1);
    expect((await lastAudit(associationId))).toMatchObject({
      command: "notice.upload_affidavit",
      detail: { noticeId, version: 1, fileId: first.fileId, fileName: "Affidavit of mailing.pdf" },
    });
    // A signed replacement is the next version; the first is kept.
    const second = await run(uploadNoticeAffidavit, manager, {
      associationId,
      noticeId,
      uploadId: await upload(files, associationId, pdf("Affidavit of mailing, signed"), "application/pdf"),
    });
    const notice = (await getNotice(database, associationId, noticeId))!;
    expect(notice.affidavits.map((affidavit) => [affidavit.version, affidavit.fileId, affidavit.uploader.name])).toEqual([
      [1, first.fileId, "Test Manager"],
      [2, second.fileId, "Test Manager"],
    ]);
    // It isn't part of what the Notice says.
    expect(notice.unpublishedChanges).toEqual([]);

    // A withdrawn Notice's affidavit can still be kept.
    await run(withdrawNotice, manager, { associationId, noticeId, reason: "Moved to January." });
    expect(
      (
        await run(uploadNoticeAffidavit, manager, {
          associationId,
          noticeId,
          uploadId: await upload(files, associationId, pdf("Affidavit 3"), "application/pdf"),
        })
      ).version,
    ).toBe(3);
  });

  it("can never be Published, by any route (D-092)", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    await run(publishNotice, manager, { associationId, noticeId });
    const { affidavitId } = await run(uploadNoticeAffidavit, manager, {
      associationId,
      noticeId,
      uploadId: await upload(files, associationId, pdf("Affidavit of mailing"), "application/pdf"),
    });

    expect(
      await refusal(
        run(publishToOwnerArea, manager, {
          associationId,
          record: { type: "notice_affidavit", id: affidavitId },
          authorisingDirector: DIRECTOR,
          redactionConfirmed: REDACTION_CHECKLIST,
        }),
      ),
    ).toBe("A Notice's affidavit can never be published to the Owner Area.");
    expect(await ownerMeetingDocuments(database, associationId, R)).toEqual([]);
    const [shown] = await loadPublicNotices(database, associationId);
    expect(JSON.stringify(shown)).not.toContain(affidavitId);
  });

  it("is only for a Members' Meeting, and only a PDF", async () => {
    const { associationId, manager } = await association();
    const { noticeId: board } = await run(createNotice, manager, { associationId, meetingType: "board_meeting", details: MEETING });
    const affidavit = (noticeId: string, bytes = pdf("Affidavit")) =>
      upload(files, associationId, bytes, "application/pdf").then((uploadId) =>
        run(uploadNoticeAffidavit, manager, { associationId, noticeId, uploadId }),
      );
    expect(await refusal(affidavit(board))).toBe("Only a Members' Meeting Notice has an affidavit (§ 720.306(5)).");

    const members = await draft(associationId, manager);
    expect(await refusal(affidavit(members, new TextEncoder().encode("PK\u0003\u0004 a Word document")))).toBe(
      "The affidavit: The file must be a PDF file.",
    );
    expect(await refusal(run(uploadNoticeAffidavit, manager, { associationId, noticeId: members, uploadId: "" }))).toBe(
      "Choose the signed affidavit's PDF to upload.",
    );
  });

  it("is refused by the database on a Board Meeting Notice", async () => {
    const { associationId, manager } = await association();
    const { noticeId } = await run(createNotice, manager, { associationId, meetingType: "board_meeting", details: MEETING });
    const fileId = (
      await run(uploadNoticeAffidavit, manager, {
        associationId,
        noticeId: await draft(associationId, manager),
        uploadId: await upload(files, associationId, pdf("Affidavit"), "application/pdf"),
      })
    ).fileId;
    await expect(
      database.inAssociation(associationId, (tx) =>
        tx
          .insertInto("noticeAffidavit")
          .values({
            id: crypto.randomUUID(),
            associationId,
            noticeId,
            version: 1,
            fileId,
            uploadedAt: R,
            uploaderId: manager.id,
            uploaderName: manager.name,
          })
          .execute(),
      ),
    ).rejects.toThrow(/Only a Members' Meeting Notice has an affidavit/);
  });
});

describe("a Members' Meeting's Agenda Item documents (D-080, § 720.303(4)(b)1.l, § 720.306(1)(e))", () => {
  it("are posted by default and never in a Board Packet, each with its own 7-day deadline", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    const { agendaItemId, documentIds } = await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      title: "Adopt the proposed budget",
      documents: [await document(associationId, "Proposed budget")],
    });
    const documentId = documentIds[0]!;
    const [attached] = (await getNotice(database, associationId, noticeId))!.agenda.find((item) => item.id === agendaItemId)!
      .documents;
    expect(attached).toMatchObject({ posted: true, inBoardPacket: false });
    // There is no Board Packet to choose: the setting is fixed, so asking for it changes nothing.
    const { documentId: reserveStudy } = await run(attachAgendaDocument, manager, {
      associationId,
      noticeId,
      agendaItemId,
      ...(await document(associationId, "Reserve study")),
      inBoardPacket: true,
    });
    const documents = (await getNotice(database, associationId, noticeId))!.agenda.find((item) => item.id === agendaItemId)!
      .documents;
    expect(documents.find((shown) => shown.id === reserveStudy)).toMatchObject({ posted: true, inBoardPacket: false });

    await run(publishNotice, manager, { associationId, noticeId });
    // Ten days ahead: on time against the document's own 7 days, though the Notice's 14 have passed.
    clock.set(new Date("2026-12-04T15:00:00Z"));
    const post = (acknowledgeLate?: boolean) =>
      run(publishAgendaDocument, manager, {
        associationId,
        noticeId,
        agendaItemId,
        documentId,
        authorisingDirector: DIRECTOR,
        redactionConfirmed: REDACTION_CHECKLIST,
        acknowledgeLate,
      });
    expect(await post()).toMatchObject({ version: 1, websiteDeadline: SEVEN_DAYS, late: false });
    const [meeting] = await ownerMeetingDocuments(database, associationId, clock.now());
    expect(meeting!.items.flatMap((item) => item.documents.map((shown) => shown.title))).toEqual(["Proposed budget"]);
  });

  it("warns when a document is posted under 7 days ahead", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    const { agendaItemId, documentIds } = await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      title: "Adopt the proposed budget",
      documents: [await document(associationId, "Proposed budget")],
    });
    await run(publishNotice, manager, { associationId, noticeId });
    clock.set(new Date("2026-12-10T15:00:00Z"));
    const input = {
      associationId,
      noticeId,
      agendaItemId,
      documentId: documentIds[0]!,
      authorisingDirector: DIRECTOR,
      redactionConfirmed: REDACTION_CHECKLIST,
    };
    expect(await refusal(run(publishAgendaDocument, manager, input))).toBe(
      "“Proposed budget” is late: its calculated deadline was December 7, 2026 at 7:00 PM EST. Acknowledge the late warning to post it.",
    );
    expect(await run(publishAgendaDocument, manager, { ...input, acknowledgeLate: true })).toMatchObject({
      websiteDeadline: SEVEN_DAYS,
      late: true,
    });
  });

  it("puts a governing-document amendment on only with its full text, always posted, keeping one", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    const amendment = { associationId, noticeId, title: "Amend the parking rules in the Declaration" } as const;
    expect(await refusal(run(addAgendaItem, manager, { ...amendment, kind: "governing_document_amendment" }))).toMatch(
      /^Attach the full text of the proposed amendment/,
    );

    const { agendaItemId, documentIds } = await run(addAgendaItem, manager, {
      ...amendment,
      kind: "governing_document_amendment",
      documents: [await document(associationId, "Full text of the amendment")],
    });
    // Always posted: asking for otherwise changes nothing.
    const { documentId: summary } = await run(attachAgendaDocument, manager, {
      associationId,
      noticeId,
      agendaItemId,
      ...(await document(associationId, "Summary")),
      posted: false,
    });
    const item = (await getNotice(database, associationId, noticeId))!.agenda.find((entry) => entry.id === agendaItemId)!;
    expect(item.documents.find((shown) => shown.id === summary)).toMatchObject({ posted: true, inBoardPacket: false });
    await run(removeAgendaDocument, manager, { associationId, noticeId, agendaItemId, documentId: summary });
    expect(
      await refusal(run(removeAgendaDocument, manager, { associationId, noticeId, agendaItemId, documentId: documentIds[0]! })),
    ).toBe("A governing-document amendment item keeps its full-text document. Replace it with a new version instead.");

    // A plain item turned into an amendment needs its document too.
    const { agendaItemId: plain } = await run(addAgendaItem, manager, { associationId, noticeId, title: "New business" });
    expect(
      await refusal(
        run(editAgendaItem, manager, { associationId, noticeId, agendaItemId: plain, title: "New business", kind: "governing_document_amendment" }),
      ),
    ).toMatch(/^Attach the full text of the proposed amendment/);

    expect(await run(publishNotice, manager, { associationId, noticeId })).toMatchObject({ version: 1 });
  });
});
