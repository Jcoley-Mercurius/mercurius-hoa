import { afterAll, describe, expect, it } from "vitest";

import { REDACTION_CHECKLIST } from "@/lib/association-documents";
import {
  addAssociationDocument,
  addPreviousWebsiteBidList,
  publishBatchToOwnerArea,
  publishToOwnerArea,
  replaceAssociationDocument,
} from "@/server/association-documents/commands";
import { listAssociationDocuments } from "@/server/association-documents/queries";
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
  editNotice,
  publishNotice,
  recordPreviousWebsitePosting,
} from "@/server/notices/commands";
import { getNotice, listNotices, workingDeadline } from "@/server/notices/queries";
import { ownerAssociationDocuments, ownerDocumentFile } from "@/server/owner-area/association-documents";
import { ownerBidLists } from "@/server/owner-area/bid-lists";
import { loadPublicNotices } from "@/server/site/public-site";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 70: bringing an Association across from its previous website (D-144,
 * D-145). An upcoming meeting already noticed there is re-entered as a new
 * Notice; the Manager may record when it was first posted there, with optional
 * evidence that is never Published. The late check still runs on the publish
 * time here, and the Workspace notes the earlier posting in place of the late
 * warning when that posting was by the deadline (D-236); the Notices Page shows
 * only the publish time here. A list of bids
 * from the old site within the past year is uploaded into section e and leaves
 * the Owner Area 12 months after bidding closed.
 */

const database = createDatabase();
const files = createFileStore();
// R: Monday 16 November 2026, 2:00 pm EST.
const R = new Date("2026-11-16T19:00:00Z");
const clock = new FakeClock(R);
const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

/** Monday 14 December 2026 at 6:30 pm EST: due on the website by Saturday the 12th at 6:30 pm (23:30Z). */
const MEETING = { meetingDate: "2026-12-14", startTime: "18:30", place: "Clubhouse, 1 Heron Way" };
const DEADLINE = new Date("2026-12-12T23:30:00Z");
/** Sunday 13 December, 10:00 am EST: after the deadline. */
const LATE = new Date("2026-12-13T15:00:00Z");
/** As the Manager records it: Tuesday 10 November 2026 at 9:15 am, Eastern. */
const FIRST_POSTED = { firstPostedOn: "2026-11-10", firstPostedTime: "09:15" };
const FIRST_POSTED_AT = new Date("2026-11-10T14:15:00Z");

const DIRECTOR = "Avery Director";
const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

async function association() {
  clock.set(R);
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Test Manager");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Test Firm", firmPhone: "(239) 555-0100" },
  });
  await run(launchSite, manager, {
    associationId,
    authorisingDirector: DIRECTOR,
    previousWebsite: { kind: "address", address: "https://testlakes.example.com" },
  });
  return { associationId, manager };
}

/** A Board Meeting Notice re-entered from the previous website, with one plain item. */
async function reentered(associationId: string, manager: Actor) {
  const { noticeId } = await run(createNotice, manager, {
    associationId,
    meetingType: "board_meeting",
    details: { ...MEETING, authorisingDirector: DIRECTOR },
  });
  await run(addAgendaItem, manager, { associationId, noticeId, title: "Call to order" });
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

async function lastAudit(associationId: string) {
  return (await listAuditEntries(database, associationId)).at(-1);
}

describe("a meeting noticed earlier on the previous website (D-144)", () => {
  it("is published late without a warning to acknowledge, and the late check still records late", async () => {
    const { associationId, manager } = await association();
    const noticeId = await reentered(associationId, manager);
    await run(recordPreviousWebsitePosting, manager, { associationId, noticeId, ...FIRST_POSTED });

    clock.set(LATE);
    const before = (await getNotice(database, associationId, noticeId))!;
    expect(before.firstPostedOnPreviousWebsite).toEqual(FIRST_POSTED_AT);
    expect(workingDeadline(before, LATE)).toMatchObject({
      websiteDeadline: DEADLINE,
      late: true,
      lateWarning: false,
      noticedEarlier: true,
    });

    const published = await run(publishNotice, manager, { associationId, noticeId });
    expect(published).toEqual({ version: 1, websiteDeadline: DEADLINE, late: true });
    expect(await lastAudit(associationId)).toMatchObject({
      command: "notice.publish",
      detail: { late: true, noticedEarlierOnPreviousWebsite: FIRST_POSTED_AT.toISOString() },
    });
    expect((await lastAudit(associationId))?.detail).not.toHaveProperty("lateWarningAcknowledged");

    const [summary] = await listNotices(database, associationId);
    expect(summary).toMatchObject({ firstPostedOnPreviousWebsite: FIRST_POSTED_AT, published: { late: true } });
  });

  it("posted there after the deadline too, a late Publish still needs its warning acknowledged (D-236)", async () => {
    const { associationId, manager } = await association();
    const noticeId = await reentered(associationId, manager);
    clock.set(LATE);
    // Sunday 13 December at 9:00 am EST: on the old site, but after the deadline as well.
    await run(recordPreviousWebsitePosting, manager, {
      associationId,
      noticeId,
      firstPostedOn: "2026-12-13",
      firstPostedTime: "09:00",
    });

    const before = (await getNotice(database, associationId, noticeId))!;
    expect(before.firstPostedOnPreviousWebsite).toEqual(new Date("2026-12-13T14:00:00Z"));
    expect(workingDeadline(before, LATE)).toMatchObject({
      websiteDeadline: DEADLINE,
      late: true,
      lateWarning: true,
      noticedEarlier: false,
    });

    expect(await refusal(run(publishNotice, manager, { associationId, noticeId }))).toMatch(/^This Notice is late/);
    await run(publishNotice, manager, { associationId, noticeId, acknowledgeLate: true });
    expect((await lastAudit(associationId))?.detail).toMatchObject({ late: true, lateWarningAcknowledged: true });
    expect((await lastAudit(associationId))?.detail).not.toHaveProperty("noticedEarlierOnPreviousWebsite");
  });

  it("without the record, a late Publish still needs its warning acknowledged", async () => {
    const { associationId, manager } = await association();
    const noticeId = await reentered(associationId, manager);
    clock.set(LATE);
    expect(await refusal(run(publishNotice, manager, { associationId, noticeId }))).toMatch(/^This Notice is late/);
    await run(publishNotice, manager, { associationId, noticeId, acknowledgeLate: true });
    expect((await lastAudit(associationId))?.detail).toMatchObject({ late: true, lateWarningAcknowledged: true });
  });

  it("shows only the publish time here on the Notices Page", async () => {
    const { associationId, manager } = await association();
    const noticeId = await reentered(associationId, manager);
    const { evidenceFileId } = await run(recordPreviousWebsitePosting, manager, {
      associationId,
      noticeId,
      ...FIRST_POSTED,
      evidence: { uploadId: await upload(files, associationId, png, "image/png"), fileName: "Old site.png" },
    });
    clock.set(LATE);
    await run(publishNotice, manager, { associationId, noticeId });

    const [shown] = await loadPublicNotices(database, associationId);
    expect(shown).toMatchObject({ noticeId, firstPublishedAt: LATE });
    const page = JSON.stringify(shown);
    expect(page).not.toContain(FIRST_POSTED_AT.toISOString());
    expect(page).not.toContain(evidenceFileId!);
    expect(page).not.toContain("previous website");
  });

  it("keeps each record as a version, with optional evidence, and audits it", async () => {
    const { associationId, manager } = await association();
    const noticeId = await reentered(associationId, manager);

    const first = await run(recordPreviousWebsitePosting, manager, { associationId, noticeId, ...FIRST_POSTED });
    expect(first).toEqual({ version: 1, firstPostedAt: FIRST_POSTED_AT, evidenceFileId: null });
    expect(await lastAudit(associationId)).toMatchObject({
      command: "notice.record_previous_website_posting",
      detail: { noticeId, version: 1, firstPostedAt: FIRST_POSTED_AT.toISOString() },
    });

    // A correction, now with a PDF of the old page: the next version, the first kept.
    const second = await run(recordPreviousWebsitePosting, manager, {
      associationId,
      noticeId,
      firstPostedOn: "2026-11-09",
      firstPostedTime: "16:00",
      evidence: { uploadId: await upload(files, associationId, pdf("Old notice"), "application/pdf"), fileName: "Old notice.pdf" },
    });
    expect(second.version).toBe(2);
    expect(await lastAudit(associationId)).toMatchObject({
      detail: { version: 2, evidence: { fileId: second.evidenceFileId, fileName: "Old notice.pdf", contentType: "application/pdf" } },
    });

    const notice = (await getNotice(database, associationId, noticeId))!;
    expect(
      notice.previousWebsitePostings.map((posting) => [posting.version, posting.firstPostedAt, posting.evidence, posting.recorder.name]),
    ).toEqual([
      [1, FIRST_POSTED_AT, null, "Test Manager"],
      [2, new Date("2026-11-09T21:00:00Z"), { fileId: second.evidenceFileId, fileName: "Old notice.pdf" }, "Test Manager"],
    ]);
    // The latest counts.
    expect(notice.firstPostedOnPreviousWebsite).toEqual(new Date("2026-11-09T21:00:00Z"));
    // It isn't part of what the Notice says.
    expect(notice.unpublishedChanges).toEqual([]);
  });

  it("refuses a time that isn't before both now and the meeting, and evidence that isn't a screenshot or PDF", async () => {
    const { associationId, manager } = await association();
    const noticeId = await reentered(associationId, manager);
    const record = (firstPostedOn: string, firstPostedTime: string) =>
      run(recordPreviousWebsitePosting, manager, { associationId, noticeId, firstPostedOn, firstPostedTime });

    expect(await refusal(record("", "09:00"))).toBe("Enter the date it was first posted on the previous website.");
    expect(await refusal(record("2026-11-10", "9 am"))).toBe(
      "Enter the time it was first posted on the previous website, such as 09:00.",
    );
    // R is 2:00 pm on 16 November.
    expect(await refusal(record("2026-11-16", "14:01"))).toBe(
      "The time it was first posted on the previous website can't be in the future.",
    );
    await record("2026-11-16", "14:00");

    // Moved earlier than the recorded posting? Then a new record must come before the meeting.
    await run(editNotice, manager, { associationId, noticeId, changes: { meetingDate: "2026-11-10", startTime: "09:00" } });
    expect(await refusal(record("2026-11-10", "09:00"))).toBe(
      "It was posted on the previous website before the meeting, so the time must be before the meeting starts.",
    );

    expect(
      await refusal(
        run(recordPreviousWebsitePosting, manager, {
          associationId,
          noticeId,
          firstPostedOn: "2026-11-01",
          firstPostedTime: "09:00",
          evidence: { uploadId: await upload(files, associationId, new TextEncoder().encode("PK\u0003\u0004 a Word document")) },
        }),
      ),
    ).toMatch(/^The evidence: /);
    expect(await refusal(run(recordPreviousWebsitePosting, manager, { associationId, noticeId: "nope", ...FIRST_POSTED }))).toBe(
      "There is no such Notice.",
    );
  });

  it("keeps its evidence an Official Record that can never be Published (D-092)", async () => {
    const { associationId, manager } = await association();
    const noticeId = await reentered(associationId, manager);
    const { evidenceFileId } = await run(recordPreviousWebsitePosting, manager, {
      associationId,
      noticeId,
      ...FIRST_POSTED,
      evidence: { uploadId: await upload(files, associationId, pdf("Old notice"), "application/pdf") },
    });

    expect(
      await refusal(
        run(publishToOwnerArea, manager, {
          associationId,
          record: { type: "previous_website_evidence", id: evidenceFileId! },
          authorisingDirector: DIRECTOR,
          redactionConfirmed: REDACTION_CHECKLIST,
        }),
      ),
    ).toBe("Evidence of posting on the previous website can never be published to the Owner Area.");
    // Nor can it be passed off as an Association document.
    expect(
      await refusal(
        run(publishToOwnerArea, manager, {
          associationId,
          record: { type: "association_document", documentId: evidenceFileId! },
          authorisingDirector: DIRECTOR,
          redactionConfirmed: REDACTION_CHECKLIST,
        }),
      ),
    ).toBe("There is no such document.");
  });
});

describe("a list of bids from the previous website (D-145)", () => {
  /** Bidding closed Tuesday 31 March 2026: shown through 31 March 2027. */
  const CLOSED = "2026-03-31";
  const TITLE = "Bids received (from the previous website), bidding closed March 31, 2026";
  const LAST_DAY = new Date("2027-03-31T16:00:00Z");
  const DAY_AFTER = new Date("2027-04-01T16:00:00Z");

  async function uploaded(associationId: string, manager: Actor, biddingClosedOn = CLOSED) {
    return run(addPreviousWebsiteBidList, manager, {
      associationId,
      biddingClosedOn,
      postedCopy: { uploadId: await upload(files, associationId, pdf("Old bids"), "application/pdf"), fileName: "bids.pdf" },
    });
  }
  const publish = (associationId: string, manager: Actor, documentId: string) =>
    run(publishToOwnerArea, manager, {
      associationId,
      record: { type: "association_document", documentId },
      authorisingDirector: DIRECTOR,
      redactionConfirmed: REDACTION_CHECKLIST,
    });
  const sectionE = async (associationId: string) =>
    (await ownerAssociationDocuments(database, associationId, clock.now())).find(
      (section) => section.info.section === "contracts_and_bids",
    )!;

  it("is uploaded into section e under its title, and audited", async () => {
    const { associationId, manager } = await association();
    const { documentId, documentVersionId } = await uploaded(associationId, manager);
    expect(await lastAudit(associationId)).toMatchObject({
      command: "association_document.add_previous_website_bid_list",
      detail: { documentId, section: "contracts_and_bids", biddingClosedOn: CLOSED, title: TITLE, documentDate: CLOSED },
    });
    const { sections } = await listAssociationDocuments(database, associationId, clock.now());
    const [listed] = sections.find((section) => section.info.section === "contracts_and_bids")!.documents;
    expect(listed).toMatchObject({ id: documentId, versionId: documentVersionId, title: TITLE, biddingClosedOn: CLOSED });
  });

  it("is in the Owner Area's section e until 12 months after bidding closed, and gone the day after", async () => {
    const { associationId, manager } = await association();
    const { documentId, documentVersionId } = await uploaded(associationId, manager);
    await publish(associationId, manager, documentId);

    expect((await sectionE(associationId)).documents).toMatchObject([{ documentVersionId, title: TITLE, documentDate: CLOSED }]);
    // It isn't a Bid List: nothing is re-created from it.
    expect(await ownerBidLists(database, associationId, clock.now())).toEqual([]);

    clock.set(LAST_DAY);
    expect((await sectionE(associationId)).documents).toHaveLength(1);
    expect(await ownerDocumentFile(database, files, associationId, documentVersionId, clock.now())).not.toBeNull();

    clock.set(DAY_AFTER);
    expect((await sectionE(associationId)).documents).toEqual([]);
    expect(await ownerDocumentFile(database, files, associationId, documentVersionId, clock.now())).toBeNull();
    // The Workspace keeps it, saying why owners no longer see it.
    const { sections } = await listAssociationDocuments(database, associationId, clock.now());
    const [kept] = sections.find((section) => section.info.section === "contracts_and_bids")!.documents;
    expect(kept!.ownerArea).toEqual({ kind: "past_year", version: 1, lastDayShown: "2027-03-31" });
  });

  it("can't be Published once its 12 months are over", async () => {
    const { associationId, manager } = await association();
    const { documentId } = await uploaded(associationId, manager);
    clock.set(DAY_AFTER);
    expect(await refusal(publish(associationId, manager, documentId))).toBe(
      `“${TITLE}” is more than 12 months after bidding closed, so it is no longer posted (§ 720.303(4)(b)1.e).`,
    );
    expect(
      await refusal(
        run(publishBatchToOwnerArea, manager, {
          associationId,
          documentIds: [documentId],
          authorisingDirector: DIRECTOR,
          redactionConfirmed: REDACTION_CHECKLIST,
        }),
      ),
    ).toMatch(/is more than 12 months after bidding closed/);
  });

  it("refuses a close date that is missing, in the future, or more than 12 months ago", async () => {
    const { associationId, manager } = await association();
    expect(await refusal(uploaded(associationId, manager, ""))).toBe("Enter the date bidding closed.");
    // R is 16 November 2026.
    expect(await refusal(uploaded(associationId, manager, "2026-11-17"))).toBe("The date bidding closed can't be after today.");
    expect(await refusal(uploaded(associationId, manager, "2025-11-15"))).toBe(
      "Bidding closed more than 12 months ago, so the list would already have left the Owner Area (§ 720.303(4)(b)1.e).",
    );
    // Exactly 12 months ago, today is its last day.
    await uploaded(associationId, manager, "2025-11-16");
    await uploaded(associationId, manager, "2026-11-16");
  });

  it("keeps its title and date when its file is replaced", async () => {
    const { associationId, manager } = await association();
    const { documentId } = await uploaded(associationId, manager);
    await run(replaceAssociationDocument, manager, {
      associationId,
      documentId,
      title: "Something else",
      documentDate: "2020-01-01",
      postedCopy: { uploadId: await upload(files, associationId, pdf("Old bids, corrected"), "application/pdf") },
    });
    expect(await lastAudit(associationId)).toMatchObject({
      command: "association_document.replace",
      detail: { version: 2, title: TITLE, documentDate: CLOSED },
    });
  });

  it("is the only document that goes into section e", async () => {
    const { associationId, manager } = await association();
    expect(
      await refusal(
        run(addAssociationDocument, manager, {
          associationId,
          section: "contracts_and_bids",
          title: "A contract",
          documentDate: "2026-01-01",
          postedCopy: { uploadId: await upload(files, associationId, pdf("Contract"), "application/pdf") },
        }),
      ),
    ).toBe("Choose the section the document belongs in.");
  });
});
