import { afterAll, describe, expect, it } from "vitest";

import { wordsFor } from "@/lib/words";
import { agendaStatements, PETITION_SPEAKING_RIGHT } from "@/lib/agenda";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { createCommandRunner, type Actor } from "@/server/commands/command";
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
  publishNotice,
  removeAgendaDocument,
  type AgendaItemDetails,
} from "@/server/notices/commands";
import { getNotice, workingDeadline } from "@/server/notices/queries";
import { loadPublicNotices } from "@/server/site/public-site";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 06: Board Meeting agenda flags and emergency meetings (D-076, D-078,
 * L-24). The strictest flag sets the deadline and the required statements print
 * on the Notice; a conflict item needs its description, disclosure and documents;
 * a closed session is noticed with its subject; an emergency has a reason that
 * never leaves the Workspace and no deadline.
 */

const database = createDatabase();
const files = createFileStore();
// R: Monday 16 November 2026, 2:00 pm EST.
const R = new Date("2026-11-16T19:00:00Z");
const clock = new FakeClock(R);
const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

/**
 * Monday 14 December 2026 at 6:30 pm EST. 14 days before is Monday 30 November at
 * 6:30 pm; 48 hours before is Saturday 12 December at 6:30 pm.
 */
const MEETING = { meetingDate: "2026-12-14", startTime: "18:30", place: "Clubhouse, 1 Heron Way" };
const FOURTEEN_DAYS = new Date("2026-11-30T23:30:00Z");
const FORTY_EIGHT_HOURS = new Date("2026-12-12T23:30:00Z");
/** Tuesday 1 December: a day late for 14 days, well ahead of 48 hours. */
const BETWEEN = new Date("2026-12-01T15:00:00Z");

const PDF = new TextEncoder().encode("%PDF-1.4\n1 0 obj << >> endobj\n%%EOF\n");

async function association() {
  clock.set(R);
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Test Manager");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Test Firm", firmPhone: "(239) 555-0100" },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: "Avery Director" });
  return { associationId, manager };
}

async function draft(associationId: string, manager: Actor, details: { meetingKind?: "emergency"; emergencyReason?: string } = {}) {
  const { noticeId } = await run(createNotice, manager, {
    associationId,
    meetingType: "board_meeting",
    details: { ...MEETING, authorisingDirector: "Avery Director", ...details },
  });
  await run(addAgendaItem, manager, { associationId, noticeId, title: "Call to order" });
  return noticeId;
}

async function contract(associationId: string, title = "Proposed pressure-washing contract") {
  return { uploadId: await upload(files, associationId, PDF, "application/pdf"), title };
}

const CONFLICT: AgendaItemDetails = {
  title: "Pressure-washing contract with Gulf Coast Clean LLC",
  description: "Award the 2027 pressure-washing of the common sidewalks to Gulf Coast Clean LLC for $8,400.",
  kind: "manager_conflict",
  conflictDisclosure: "The Manager's brother-in-law owns Gulf Coast Clean LLC.",
};

async function lastAudit(associationId: string) {
  return (await listAuditEntries(database, associationId)).at(-1);
}

describe("flags on Board Meeting Agenda Items (D-076)", () => {
  it("sets a 14-day deadline from a special assessment, checked at Publish", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    expect(workingDeadline((await getNotice(database, associationId, noticeId))!, R)).toMatchObject({
      period: "48 hours",
      websiteDeadline: FORTY_EIGHT_HOURS,
    });

    await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      title: "Special assessment for the seawall repair",
      assessment: "special",
      assessmentNature: "A one-time special assessment of $1,250 per parcel to repair the seawall at the north lake.",
    });
    expect(workingDeadline((await getNotice(database, associationId, noticeId))!, R)).toEqual({
      period: "14 days",
      websiteDeadline: FOURTEEN_DAYS,
      late: false,
      lateWarning: false,
      noticedEarlier: false,
      setBy: ["special_assessment"],
      deliveryDeadline: null,
      mayNeedFourteenDays: false,
    });

    // A day after the 14-day deadline, though days before 48 hours: late.
    clock.set(BETWEEN);
    await expect(run(publishNotice, manager, { associationId, noticeId })).rejects.toThrow(
      "This Notice is late: the calculated deadline was",
    );
    const published = await run(publishNotice, manager, { associationId, noticeId, acknowledgeLate: true });
    expect(published).toEqual({ version: 1, websiteDeadline: FOURTEEN_DAYS, late: true });
  });

  it("prints each flagged item's required statements on the published Notice", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    const nature = "The 2027 regular quarterly assessment of $640 per parcel.";
    await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      title: "Adopt the 2027 budget and regular assessment",
      assessment: "regular",
      assessmentNature: nature,
    });
    await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      title: "Amend the rule on parking commercial vehicles in driveways",
      parcelUseRuleChange: true,
    });
    await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      title: "Install speed humps on Egret Run",
      petitionReceivedOn: "2026-11-02",
    });
    clock.set(new Date("2026-11-20T15:00:00Z"));
    await run(publishNotice, manager, { associationId, noticeId });

    const [notice] = await loadPublicNotices(database, associationId);
    const statements = notice!.agenda.map((item) => agendaStatements(item, wordsFor("720")));
    expect(statements).toEqual([
      [],
      [{ label: "Assessment", text: `Assessments will be considered. Nature of the assessments: ${nature}` }],
      [{ label: "Parcel-use rules", text: "An amendment to rules regarding parcel use will be considered." }],
      [{ label: "Owner petition", text: PETITION_SPEAKING_RIGHT }],
    ]);
    // The Notices Page has no use for when the petition was received.
    expect(JSON.stringify(notice)).not.toContain("2026-11-02");
  });

  it("keeps a petition item's received date for its 60-day 'place by' date", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    await expect(
      run(addAgendaItem, manager, { associationId, noticeId, title: "Speed humps", petitionReceivedOn: " " }),
    ).rejects.toThrow("Give the date the owners' petition was received.");
    await expect(
      run(addAgendaItem, manager, { associationId, noticeId, title: "Speed humps", petitionReceivedOn: "2026-02-30" }),
    ).rejects.toThrow("The date the petition was received must be a date such as 2026-11-02.");

    const { agendaItemId } = await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      title: "Speed humps",
      petitionReceivedOn: "2026-11-02",
    });
    const item = (await getNotice(database, associationId, noticeId))!.agenda.find((other) => other.id === agendaItemId);
    expect(item).toMatchObject({ petitionReceivedOn: "2026-11-02" });
  });

  it("refuses an Assessment flag without the nature of the assessment", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    await expect(
      run(addAgendaItem, manager, { associationId, noticeId, title: "Seawall", assessment: "special", assessmentNature: " " }),
    ).rejects.toThrow("State the nature of the assessment.");
  });

  it("makes a flag changed on a published Notice a correction, checked against the new deadline", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    const { agendaItemId } = await run(addAgendaItem, manager, { associationId, noticeId, title: "Parking rule" });
    clock.set(BETWEEN);
    await run(publishNotice, manager, { associationId, noticeId });

    await run(editAgendaItem, manager, {
      associationId,
      noticeId,
      agendaItemId,
      title: "Parking rule",
      parcelUseRuleChange: true,
    });
    expect((await getNotice(database, associationId, noticeId))?.unpublishedChanges).toEqual(["agenda"]);
    expect(await lastAudit(associationId)).toMatchObject({
      command: "notice.edit_agenda_item",
      detail: { changes: { parcelUseRuleChange: { from: false, to: true } } },
    });
    const correction = await run(publishNotice, manager, { associationId, noticeId, acknowledgeLate: true });
    expect(correction).toEqual({ version: 2, websiteDeadline: FOURTEEN_DAYS, late: true });

    // Discarding puts the flag back as published.
    await run(editAgendaItem, manager, { associationId, noticeId, agendaItemId, title: "Parking rule" });
    await run(discardNoticeChanges, manager, { associationId, noticeId });
    const item = (await getNotice(database, associationId, noticeId))!.agenda.find((other) => other.id === agendaItemId);
    expect(item?.parcelUseRuleChange).toBe(true);
  });
});

describe("a Manager conflict item (§ 468.4335(3))", () => {
  it("can't be saved without its description, disclosure and attached contracts", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    const documents = [await contract(associationId)];

    await expect(
      run(addAgendaItem, manager, { associationId, noticeId, ...CONFLICT, description: "", documents }),
    ).rejects.toThrow("Describe the proposed activity in the item's description (§ 468.4335(3)).");
    await expect(
      run(addAgendaItem, manager, { associationId, noticeId, ...CONFLICT, conflictDisclosure: " ", documents }),
    ).rejects.toThrow("Disclose the possible conflict of interest (§ 468.4335(3)).");
    await expect(run(addAgendaItem, manager, { associationId, noticeId, ...CONFLICT })).rejects.toThrow(
      "Attach a copy of every contract and transactional document for the proposed activity (§ 468.4335(3)).",
    );
    await expect(
      run(addAgendaItem, manager, {
        associationId,
        noticeId,
        ...CONFLICT,
        documents: [{ uploadId: await upload(files, associationId, new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), title: "Photo" }],
      }),
    ).rejects.toThrow("Photo: The file must be a PDF file.");

    const { agendaItemId, documentIds } = await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      ...CONFLICT,
      documents,
    });
    const item = (await getNotice(database, associationId, noticeId))!.agenda.find((other) => other.id === agendaItemId);
    expect(item).toMatchObject({
      kind: "manager_conflict",
      description: CONFLICT.description,
      conflictDisclosure: CONFLICT.conflictDisclosure,
      documents: [{ id: documentIds[0], title: "Proposed pressure-washing contract" }],
    });
    const stored = await database.inAssociation(associationId, (tx) => files.read(tx, item!.documents[0]!.fileId));
    expect(stored?.file.contentType).toBe("application/pdf");
  });

  it("keeps at least one document, and an item becomes one only with documents attached", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    const { agendaItemId } = await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      title: CONFLICT.title,
      description: CONFLICT.description,
    });
    const toConflict = { associationId, noticeId, agendaItemId, ...CONFLICT };
    await expect(run(editAgendaItem, manager, toConflict)).rejects.toThrow("Attach a copy of every contract");

    const first = await run(attachAgendaDocument, manager, {
      associationId,
      noticeId,
      agendaItemId,
      ...(await contract(associationId, "Proposed contract")),
    });
    await run(editAgendaItem, manager, toConflict);
    await expect(
      run(removeAgendaDocument, manager, { associationId, noticeId, agendaItemId, documentId: first.documentId }),
    ).rejects.toThrow("A Manager conflict item keeps at least one contract or transactional document.");

    const second = await run(attachAgendaDocument, manager, {
      associationId,
      noticeId,
      agendaItemId,
      ...(await contract(associationId, "Vendor's insurance certificate")),
    });
    await run(removeAgendaDocument, manager, { associationId, noticeId, agendaItemId, documentId: first.documentId });
    expect(await lastAudit(associationId)).toMatchObject({
      command: "notice.remove_agenda_document",
      detail: { documentId: first.documentId, title: "Proposed contract" },
    });
    const item = (await getNotice(database, associationId, noticeId))!.agenda.find((other) => other.id === agendaItemId);
    expect(item?.documents.map((document) => document.id)).toEqual([second.documentId]);
  });

  it("prints its description and disclosure on the Notice, and the Notices Page carries no documents", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    await run(addAgendaItem, manager, { associationId, noticeId, ...CONFLICT, documents: [await contract(associationId)] });
    clock.set(new Date("2026-12-01T15:00:00Z"));
    await run(publishNotice, manager, { associationId, noticeId });

    const [notice] = await loadPublicNotices(database, associationId);
    const item = notice!.agenda[1]!;
    expect(item.description).toBe(CONFLICT.description);
    expect(agendaStatements(item, wordsFor("720"))).toEqual([{ label: "Possible conflict of interest", text: CONFLICT.conflictDisclosure }]);
    expect(JSON.stringify(notice)).not.toContain("Proposed pressure-washing contract");
  });
});

describe("a closed session (L-24)", () => {
  it("is noticed with its subject named, and its documents are never on the Notices Page", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    await expect(
      run(addAgendaItem, manager, { associationId, noticeId, title: "Litigation update", kind: "closed_session" }),
    ).rejects.toThrow("Say what the closed session is for");

    const { agendaItemId } = await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      title: "Litigation update: Heron Reach HOA v. Bayside Paving",
      kind: "closed_session",
      closedSessionSubject: "attorney_litigation",
    });
    await run(attachAgendaDocument, manager, {
      associationId,
      noticeId,
      agendaItemId,
      ...(await contract(associationId, "Counsel's privileged memorandum")),
    });
    clock.set(new Date("2026-12-01T15:00:00Z"));
    await run(publishNotice, manager, { associationId, noticeId });

    const [notice] = await loadPublicNotices(database, associationId);
    const item = notice!.agenda[1]!;
    expect(item.title).toBe("Litigation update: Heron Reach HOA v. Bayside Paving");
    expect(agendaStatements(item, wordsFor("720"))).toEqual([
      { label: "Closed session", text: "A meeting with the Association's attorney about proposed or pending litigation." },
    ]);
    expect(JSON.stringify(notice)).not.toContain("privileged memorandum");
  });
});

describe("an emergency Board Meeting (D-078)", () => {
  const REASON = "A burst water main has flooded the clubhouse; the Board must approve emergency repairs.";

  it("requires a reason, carries no deadline, and never shows the reason publicly", async () => {
    const { associationId, manager } = await association();
    await expect(draft(associationId, manager, { meetingKind: "emergency", emergencyReason: "  " })).rejects.toThrow(
      "Give the reason for meeting in an emergency.",
    );
    const noticeId = await draft(associationId, manager, { meetingKind: "emergency", emergencyReason: REASON });
    await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      title: "Special assessment for the clubhouse repairs",
      assessment: "special",
      assessmentNature: "A one-time special assessment of $300 per parcel.",
    });
    expect(workingDeadline((await getNotice(database, associationId, noticeId))!, R)).toEqual({
      period: null,
      websiteDeadline: null,
      late: false,
      lateWarning: false,
      noticedEarlier: false,
      setBy: [],
      deliveryDeadline: null,
      mayNeedFourteenDays: false,
      none: "emergency",
    });

    // Two hours before it starts: no late warning to acknowledge.
    clock.set(new Date("2026-12-14T21:30:00Z"));
    expect(await run(publishNotice, manager, { associationId, noticeId })).toEqual({
      version: 1,
      websiteDeadline: null,
      late: false,
    });

    const notice = await getNotice(database, associationId, noticeId);
    expect(notice).toMatchObject({ meetingKind: "emergency", emergencyReason: REASON });
    expect(notice?.versions[0]).toMatchObject({ emergencyReason: REASON, websiteDeadline: null, late: false });

    const [shown] = await loadPublicNotices(database, associationId);
    expect(shown?.meetingKind).toBe("emergency");
    expect(JSON.stringify(shown)).not.toContain("burst water main");
  });

  it("turns a published regular Notice into an emergency only with a reason, as a recorded correction", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    clock.set(new Date("2026-11-20T15:00:00Z"));
    await run(publishNotice, manager, { associationId, noticeId });

    clock.set(new Date("2026-12-14T15:00:00Z"));
    await expect(run(editNotice, manager, { associationId, noticeId, changes: { meetingKind: "emergency" } })).rejects.toThrow(
      "Give the reason for meeting in an emergency.",
    );
    await run(editNotice, manager, {
      associationId,
      noticeId,
      changes: { meetingKind: "emergency", emergencyReason: REASON },
    });
    expect(await lastAudit(associationId)).toMatchObject({
      command: "notice.edit",
      detail: {
        changes: { meetingKind: { from: "regular", to: "emergency" }, emergencyReason: { from: null, to: REASON } },
      },
    });
    expect((await getNotice(database, associationId, noticeId))?.unpublishedChanges).toEqual(["meetingKind"]);

    // On the meeting's morning, past the 48-hour deadline, an emergency is not late.
    expect(await run(publishNotice, manager, { associationId, noticeId })).toEqual({
      version: 2,
      websiteDeadline: null,
      late: false,
    });
    expect(await lastAudit(associationId)).toMatchObject({
      command: "notice.publish",
      detail: { version: 2, changes: ["meetingKind"], emergencyReason: REASON, websiteDeadline: null, late: false },
    });
    const versions = (await getNotice(database, associationId, noticeId))!.versions;
    expect(versions.map((version) => [version.content.meetingKind, version.emergencyReason])).toEqual([
      ["regular", null],
      ["emergency", REASON],
    ]);
  });

  it("drops the reason when the meeting goes back to regular", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager, { meetingKind: "emergency", emergencyReason: REASON });
    await run(editNotice, manager, { associationId, noticeId, changes: { meetingKind: "regular" } });
    expect(await getNotice(database, associationId, noticeId)).toMatchObject({
      meetingKind: "regular",
      emergencyReason: null,
    });
  });
});
