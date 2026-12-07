import { PDFDocument } from "pdf-lib";
import { afterAll, describe, expect, it } from "vitest";

import { editAssociationRecord, launchSite, type AssociationRecordChanges } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import {
  addAgendaItem,
  createNotice,
  editNotice,
  publishNotice,
  uploadNoticeAffidavit,
  withdrawNotice,
} from "@/server/notices/commands";
import { markNoticeDutyNotDone, tickNoticeDuty } from "@/server/notices/duty-commands";
import { exportMailingList, printNotice } from "@/server/notices/exports";
import { getDutyChecklist } from "@/server/notices/queries";
import type { PdfRenderer } from "@/server/pdf/renderer";
import { addOwnerToParcel, addParcel, recordEmailConsent } from "@/server/roster/commands";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 28: the notice duty checklist, printable Notice and mailing list
 * (D-079, D-129, D-135; L-5, L-14, L-15). After Publish a Notice lists its
 * duties outside the app, set by the notice settings; each line is ticked
 * "done on <date>" or, once overdue, closed as Not done with a reason. The
 * printable Notice and the mailing list are exported and logged.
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
/** 48 hours before: Saturday 12 December at 7:00 pm EST. */
const FORTY_EIGHT_HOURS = new Date("2026-12-13T00:00:00Z");
const DIRECTOR = "Avery Director";

/** A renderer that keeps the page it was given and prints a one-page PDF. */
function fakeRenderer() {
  const pages: string[] = [];
  const renderer: PdfRenderer = {
    async render(html) {
      pages.push(html);
      const document = await PDFDocument.create();
      document.addPage();
      return document.save();
    },
  };
  return { renderer, pages };
}

async function association(changes: AssociationRecordChanges = {}) {
  clock.set(R);
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Test Manager");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Test Firm", firmPhone: "(239) 555-0100", ...changes },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: DIRECTOR });
  return { associationId, manager };
}

async function published(associationId: string, manager: Actor, meetingType: "board_meeting" | "members_meeting") {
  const { noticeId } = await run(createNotice, manager, {
    associationId,
    meetingType,
    details: { meetingKind: meetingType === "board_meeting" ? "regular" : "annual", ...MEETING, authorisingDirector: DIRECTOR },
  });
  await run(addAgendaItem, manager, { associationId, noticeId, title: "Call to order" });
  return noticeId;
}

const checklist = (associationId: string, noticeId: string) => getDutyChecklist(database, associationId, noticeId, clock.now());
const lines = async (associationId: string, noticeId: string) =>
  (await checklist(associationId, noticeId))!.lines.map(({ duty, status }) => [duty, status.outcome]);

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

describe("the checklist follows the notice settings (D-079)", () => {
  it("starts at Publish", async () => {
    const { associationId, manager } = await association();
    const noticeId = await published(associationId, manager, "board_meeting");
    expect(await checklist(associationId, noticeId)).toBeNull();
    await run(publishNotice, manager, { associationId, noticeId });
    expect(await lines(associationId, noticeId)).toEqual([["board_posting", "open"]]);
  });

  it("asks for physical posting when the (2)(c)1 rule isn't adopted, and the hyperlinked e-mail once it is (L-5)", async () => {
    const { associationId, manager } = await association();
    const noticeId = await published(associationId, manager, "board_meeting");
    await run(publishNotice, manager, { associationId, noticeId });
    const [posting] = (await checklist(associationId, noticeId))!.lines;
    expect(posting!.dueAt).toEqual(FORTY_EIGHT_HOURS);

    await run(editAssociationRecord, manager, { associationId, changes: { websiteNoticeRuleAdoptedOn: "2026-10-01" } });
    expect(await lines(associationId, noticeId)).toEqual([["hyperlinked_email", "open"]]);
  });

  it("follows the bylaws' own Board Meeting rule in place of the statutory lines", async () => {
    const { associationId, manager } = await association({
      boardMeetingBylawsOwnRule: true,
      boardMeetingBylawsRuleSummary: "Posted on the clubhouse board 72 hours ahead.",
    });
    const noticeId = await published(associationId, manager, "board_meeting");
    await run(publishNotice, manager, { associationId, noticeId });
    const [line] = (await checklist(associationId, noticeId))!.lines;
    expect(line).toMatchObject({ duty: "bylaws_rule", text: "Follow your bylaws' notice rule: Posted on the clubhouse board 72 hours ahead." });
  });

  it("gives a Members' Meeting its actual notice and affidavit lines, the affidavit met by uploading it (L-14, L-15)", async () => {
    const { associationId, manager } = await association();
    const noticeId = await published(associationId, manager, "members_meeting");
    await run(publishNotice, manager, { associationId, noticeId });
    expect(await lines(associationId, noticeId)).toEqual([
      ["actual_notice", "open"],
      ["affidavit", "open"],
    ]);
    expect(await refusal(run(tickNoticeDuty, manager, { associationId, noticeId, duty: "affidavit", doneOn: "2026-11-16" }))).toBe(
      "The affidavit line is met by uploading the signed affidavit.",
    );
    const uploadId = await upload(files, associationId, new TextEncoder().encode("%PDF-1.4\n%%EOF\n"), "application/pdf");
    await run(uploadNoticeAffidavit, manager, { associationId, noticeId, uploadId });
    expect(await lines(associationId, noticeId)).toEqual([
      ["actual_notice", "open"],
      ["affidavit", "uploaded"],
    ]);
  });
});

describe("ticking a line done (D-079)", () => {
  it("records the date and who ticked it, once, and writes an audit entry", async () => {
    const { associationId, manager } = await association();
    const noticeId = await published(associationId, manager, "board_meeting");
    await run(publishNotice, manager, { associationId, noticeId });
    const tick = (doneOn: string) => run(tickNoticeDuty, manager, { associationId, noticeId, duty: "board_posting", doneOn });

    expect(await refusal(tick("2026-11-17"))).toBe("The date it was done can't be after today.");
    expect(await refusal(tick("16/11/2026"))).toBe("Enter the date it was done.");
    expect(await refusal(run(tickNoticeDuty, manager, { associationId, noticeId, duty: "fourteen_day", doneOn: "2026-11-16" }))).toBe(
      "This Notice has no such notice duty.",
    );

    expect(await tick("2026-11-16")).toEqual({ doneOn: "2026-11-16" });
    const [line] = (await checklist(associationId, noticeId))!.lines;
    expect(line!.status).toMatchObject({ outcome: "done", doneOn: "2026-11-16", recordedBy: "Test Manager", noticeVersion: 1 });
    expect(await lastAudit(associationId)).toMatchObject({
      command: "notice_duty.done",
      detail: { noticeId, duty: "board_posting", doneOn: "2026-11-16", noticeVersion: 1 },
    });
    expect(await refusal(tick("2026-11-16"))).toBe("This line is already ticked done on November 16, 2026.");
  });

  it("keeps the version it was ticked against through a correction", async () => {
    const { associationId, manager } = await association();
    const noticeId = await published(associationId, manager, "board_meeting");
    await run(publishNotice, manager, { associationId, noticeId });
    await run(tickNoticeDuty, manager, { associationId, noticeId, duty: "board_posting", doneOn: "2026-11-16" });
    await run(editNotice, manager, { associationId, noticeId, changes: { place: "Clubhouse, Card Room" } });
    await run(publishNotice, manager, { associationId, noticeId });
    const list = (await checklist(associationId, noticeId))!;
    expect(list.latest.version).toBe(2);
    expect(list.lines[0]!.status).toMatchObject({ outcome: "done", noticeVersion: 1 });
  });

  it("is refused on a draft and on a withdrawn Notice", async () => {
    const { associationId, manager } = await association();
    const noticeId = await published(associationId, manager, "board_meeting");
    const tick = () => run(tickNoticeDuty, manager, { associationId, noticeId, duty: "board_posting", doneOn: "2026-11-16" });
    expect(await refusal(tick())).toBe("There is no such published Notice.");
    await run(publishNotice, manager, { associationId, noticeId });
    await run(withdrawNotice, manager, { associationId, noticeId, reason: "The Board will meet in January instead." });
    expect(await refusal(tick())).toBe("This Notice was withdrawn, so its notice duties no longer apply.");
  });
});

describe("closing an overdue line as Not done (D-135)", () => {
  it("is refused before the due time, needs a reason, and closes the line", async () => {
    const { associationId, manager } = await association();
    const noticeId = await published(associationId, manager, "board_meeting");
    await run(publishNotice, manager, { associationId, noticeId });
    const notDone = (reason: string) => run(markNoticeDutyNotDone, manager, { associationId, noticeId, duty: "board_posting", reason });

    clock.set(FORTY_EIGHT_HOURS);
    expect(await refusal(notDone("Forgot."))).toBe(
      "This line isn't due until December 12, 2026 at 7:00 PM EST. Before then it can only be ticked.",
    );
    clock.set(new Date(FORTY_EIGHT_HOURS.getTime() + 1000));
    expect((await checklist(associationId, noticeId))!.lines[0]!.status).toEqual({ outcome: "open", overdue: true });
    expect(await refusal(notDone("  "))).toBe("Why it wasn't done is required.");
    await notDone("The clubhouse noticeboard was being replaced.");
    expect((await checklist(associationId, noticeId))!.lines[0]!.status).toMatchObject({
      outcome: "not_done",
      reason: "The clubhouse noticeboard was being replaced.",
    });
    expect(await lastAudit(associationId)).toMatchObject({
      command: "notice_duty.not_done",
      detail: { noticeId, duty: "board_posting", reason: "The clubhouse noticeboard was being replaced." },
    });
    expect(
      await refusal(run(tickNoticeDuty, manager, { associationId, noticeId, duty: "board_posting", doneOn: "2026-12-13" })),
    ).toBe("This line is already closed as Not done.");
  });
});

describe("the printable Notice and the mailing list (D-079, D-129)", () => {
  it("prints the latest published version, and logs it", async () => {
    const { associationId, manager } = await association();
    const noticeId = await published(associationId, manager, "board_meeting");
    const { renderer, pages } = fakeRenderer();
    expect(await refusal(run(printNotice(renderer), manager, { associationId, noticeId }))).toBe(
      "There is no such published Notice.",
    );
    await run(publishNotice, manager, { associationId, noticeId });
    const { fileName, bytes } = await run(printNotice(renderer), manager, { associationId, noticeId });
    expect(fileName).toBe("Notice 2026-12-14 v1.pdf");
    expect(bytes.length).toBeGreaterThan(0);
    expect(pages[0]).toContain("Notice of Board Meeting");
    expect(pages[0]).toContain("Call to order");
    // Never who published or authorised it (D-010).
    expect(pages[0]).not.toContain(DIRECTOR);
    expect(pages[0]).not.toContain("Test Manager");
    expect(await lastAudit(associationId)).toMatchObject({
      command: "notice.print",
      detail: { noticeId, noticeVersion: 1, pageCount: 1 },
    });
  });

  it("exports every owner's mailing address, with consented e-mails only when asked, and logs which", async () => {
    const { associationId, manager } = await association();
    const { parcelId: a2 } = await run(addParcel, manager, {
      associationId,
      parcelIdentification: "A2",
      propertyAddress: "2 Heron Way",
      owner: { name: "Rita Osprey", mailingAddress: "PO Box 12, Fort Myers, FL 33901" },
    });
    const { ownerId: abe } = await run(addParcel, manager, {
      associationId,
      parcelIdentification: "A1",
      propertyAddress: "1 Heron Way",
      owner: { name: "Abe Egret", mailingAddress: "1 Heron Way, Fort Myers, FL 33901" },
    });
    await run(addOwnerToParcel, manager, { associationId, parcelId: a2, owner: { ownerId: abe } });
    await run(recordEmailConsent, manager, {
      associationId,
      ownerId: abe,
      address: "abe@example.com",
      consentedOn: "2026-11-01",
      consentSource: "Signed consent form",
    });
    const noticeId = await published(associationId, manager, "members_meeting");
    await run(publishNotice, manager, { associationId, noticeId });

    const { renderer, pages } = fakeRenderer();
    const plain = await run(exportMailingList(renderer), manager, { associationId, noticeId, includeEmails: false });
    expect(plain.fileName).toBe("Mailing list 2026-12-14.pdf");
    expect(pages[0]).toContain("Abe Egret");
    expect(pages[0]).toContain("PO Box 12, Fort Myers, FL 33901");
    // Abe holds both Parcels and is listed once.
    expect(pages[0]!.split("Abe Egret")).toHaveLength(2);
    expect(pages[0]).toContain("A1, A2");
    expect(pages[0]).not.toContain("abe@example.com");
    expect(pages[0]!.indexOf("Abe Egret")).toBeLessThan(pages[0]!.indexOf("Rita Osprey"));
    expect(await lastAudit(associationId)).toMatchObject({
      command: "notice.mailing_list",
      detail: { noticeId, includeEmails: false, owners: 2, emails: 0 },
    });

    const withEmails = await run(exportMailingList(renderer), manager, { associationId, noticeId, includeEmails: true });
    expect(withEmails.fileName).toBe("Mailing list 2026-12-14 with e-mails.pdf");
    expect(pages[1]).toContain("abe@example.com");
    expect(await lastAudit(associationId)).toMatchObject({
      command: "notice.mailing_list",
      detail: { noticeId, includeEmails: true, owners: 2, emails: 1 },
    });
  });

  it("refuses both for a withdrawn Notice", async () => {
    const { associationId, manager } = await association();
    const noticeId = await published(associationId, manager, "board_meeting");
    await run(publishNotice, manager, { associationId, noticeId });
    await run(withdrawNotice, manager, { associationId, noticeId, reason: "Cancelled." });
    const { renderer } = fakeRenderer();
    const message = "This Notice was withdrawn, so there is nothing to post or mail.";
    expect(await refusal(run(printNotice(renderer), manager, { associationId, noticeId }))).toBe(message);
    expect(
      await refusal(run(exportMailingList(renderer), manager, { associationId, noticeId, includeEmails: false })),
    ).toBe(message);
  });
});
