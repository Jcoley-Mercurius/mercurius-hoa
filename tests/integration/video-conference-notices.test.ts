import { afterAll, describe, expect, it } from "vitest";

import { CONDOMINIUM_REDACTION_CHECKLIST, REDACTION_CHECKLIST } from "@/lib/association-documents";
import {
  addAssociationDocument,
  replaceAssociationDocument,
} from "@/server/association-documents/commands";
import { getAssociationDocument } from "@/server/association-documents/queries";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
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
  publishNoticeRecording,
  withdrawNotice,
  type MeetingDetails,
} from "@/server/notices/commands";
import { getNotice } from "@/server/notices/queries";
import { ownerAssociationDocuments, ownerDocumentFile } from "@/server/owner-area/association-documents";
import { listReminders } from "@/server/reminders/queries";
import { loadPublicNotices } from "@/server/site/public-site";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket #153: video-conference Notices for both chapters (D-265, D-272;
 * § 718.112(2)(b)5., (c)1., (d)2.; § 718.111(12)(g)2.f). A Notice held by video
 * conference can't be Published without its meeting link, conference telephone
 * number and physical address (B12). A condominium's recording is asked for by
 * Reminder N8 until it is Published under Meeting recordings; a Chapter 720
 * Association's is optional, goes under Other documents and raises nothing.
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
/** The day after the meeting. */
const AFTER = new Date("2026-12-15T15:00:00Z");
const DIRECTOR = "Avery Director";
const LINK = "https://meet.example.com/mangrove-board";
const PHONE = "(239) 555-0142, meeting ID 812 5550 0142";
const VIDEO: Partial<MeetingDetails> = { videoConference: true, meetingLink: LINK, conferencePhone: PHONE };

async function association(governingChapter: "720" | "718") {
  clock.set(R);
  const { associationId } = await createTestAssociation(run, { governingChapter });
  const manager = await invitedManager({ run, mailer }, associationId, "Test Manager");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Mangrove Point", firmName: "Test Firm", firmPhone: "(239) 555-0100", declaredParcelCount: 48 },
  });
  await run(launchSite, manager, { associationId, authorisingDirector: DIRECTOR });
  return { associationId, manager, checklist: governingChapter === "718" ? CONDOMINIUM_REDACTION_CHECKLIST : REDACTION_CHECKLIST };
}

async function boardMeeting(associationId: string, manager: Actor, details: Partial<MeetingDetails> = VIDEO) {
  const { noticeId } = await run(createNotice, manager, {
    associationId,
    meetingType: "board_meeting",
    details: { meetingKind: "regular", ...MEETING, authorisingDirector: DIRECTOR, ...details },
  });
  await run(addAgendaItem, manager, { associationId, noticeId, title: "Pool deck resurfacing" });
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

const recordingCodes = async (associationId: string) =>
  (await listReminders(database, associationId, clock.now())).filter((reminder) => reminder.code === "N8");

describe("B12: a Notice held by video conference (D-272)", () => {
  for (const chapter of ["718", "720"] as const) {
    it(`can't be Published without the link, telephone number and physical address (Chapter ${chapter})`, async () => {
      const { associationId, manager } = await association(chapter);
      // The draft saves without them: only Publish is refused.
      const noticeId = await boardMeeting(associationId, manager, { videoConference: true, meetingLink: LINK });
      expect(await refusal(run(publishNotice, manager, { associationId, noticeId }))).toBe(
        "This meeting is held by video conference, so its Notice must give the meeting link, a conference telephone number and the physical address. Add the conference telephone number before publishing.",
      );
      await run(editNotice, manager, { associationId, noticeId, changes: { meetingLink: "", conferencePhone: "" } });
      expect(await refusal(run(publishNotice, manager, { associationId, noticeId }))).toMatch(
        /Add the meeting link and conference telephone number before publishing\.$/,
      );
      // The physical address is the place, always required.
      expect(await refusal(run(editNotice, manager, { associationId, noticeId, changes: { place: " " } }))).toBe(
        "The physical address is required.",
      );

      await run(editNotice, manager, { associationId, noticeId, changes: { meetingLink: LINK, conferencePhone: PHONE } });
      await run(publishNotice, manager, { associationId, noticeId });
      const [shown] = await loadPublicNotices(database, associationId);
      expect(shown).toMatchObject({ videoConference: true, meetingLink: LINK, conferencePhone: PHONE, place: MEETING.place });
    });
  }

  it("keeps no link or number once it isn't held by video conference, and a correction says so", async () => {
    const { associationId, manager } = await association("718");
    const noticeId = await boardMeeting(associationId, manager);
    await run(publishNotice, manager, { associationId, noticeId });
    await run(editNotice, manager, { associationId, noticeId, changes: { videoConference: false } });
    const notice = await getNotice(database, associationId, noticeId);
    expect(notice).toMatchObject({ videoConference: false, meetingLink: null, conferencePhone: null });
    expect(notice!.unpublishedChanges).toEqual(["videoConference", "meetingLink", "conferencePhone"]);
  });

  it("refuses a meeting link that isn't a web address, and adds https:// to one typed without it", async () => {
    const { associationId, manager } = await association("720");
    expect(
      await refusal(
        run(createNotice, manager, {
          associationId,
          meetingType: "board_meeting",
          details: { ...MEETING, videoConference: true, meetingLink: "javascript:alert(1)" },
        }),
      ),
    ).toBe("The meeting link must be a web address, such as https://example.com/meeting.");
    const noticeId = await boardMeeting(associationId, manager, { ...VIDEO, meetingLink: "meet.example.com/board" });
    expect((await getNotice(database, associationId, noticeId))!.meetingLink).toBe("https://meet.example.com/board");
  });
});

describe("a condominium's recording (§ 718.111(12)(g)2.f, D-265)", () => {
  it("is asked for by N8 after the meeting, due in 30 days, until it is Published as a link", async () => {
    const { associationId, manager, checklist } = await association("718");
    const noticeId = await boardMeeting(associationId, manager);
    await run(publishNotice, manager, { associationId, noticeId });
    expect(await recordingCodes(associationId)).toEqual([]);
    expect(
      await refusal(
        run(publishNoticeRecording, manager, {
          associationId,
          noticeId,
          link: LINK,
          authorisingDirector: DIRECTOR,
          redactionConfirmed: checklist,
        }),
      ),
    ).toBe("The meeting hasn't started yet, so there is no recording to publish.");

    clock.set(AFTER);
    const [reminder] = await recordingCodes(associationId);
    expect(reminder).toMatchObject({
      key: `N8:${noticeId}`,
      title: "Publish the recording of this video-conference meeting",
      due: { kind: "date", on: "2027-01-13" },
      noActionNeeded: false,
    });

    const publish = (details: { link?: string; uploadId?: string; redactionConfirmed?: readonly string[] }) =>
      run(publishNoticeRecording, manager, {
        associationId,
        noticeId,
        authorisingDirector: DIRECTOR,
        redactionConfirmed: checklist,
        ...details,
      });
    expect(await refusal(publish({}))).toBe("Give the recording: a link to it, or its file, but not both.");
    expect(await refusal(publish({ link: LINK, redactionConfirmed: [] }))).toMatch(/^Confirm every item on the/);
    const { documentId } = await publish({ link: "https://video.example.com/board-2026-12-14" });

    expect(await recordingCodes(associationId)).toEqual([]);
    const document = await getAssociationDocument(database, associationId, documentId, clock.now());
    expect(document).toMatchObject({
      section: "recordings",
      noticeId,
      title: "Recording: Board Meeting, Monday, December 14, 2026, 7:00 PM",
      documentDate: "2026-12-14",
      postedCopy: null,
      postedLink: "https://video.example.com/board-2026-12-14",
      accessibilityWarning: null,
      ownerArea: { kind: "shown" },
    });
    expect((await getNotice(database, associationId, noticeId))!.recording).toMatchObject({ documentId, posted: true });

    const recordings = (await ownerAssociationDocuments(database, associationId, clock.now())).find(
      (section) => section.info.section === "recordings",
    )!;
    expect(recordings.documents).toMatchObject([
      { title: document!.title, posted: { kind: "link", link: "https://video.example.com/board-2026-12-14" } },
    ]);
    expect(await ownerDocumentFile(database, files, associationId, document!.versionId, clock.now())).toBeNull();

    expect(await refusal(publish({ link: LINK }))).toBe(
      "This meeting's recording is already filed. To post another version, open it and use Replace.",
    );

    // Shown through 14 December 2027 on the Association's calendar, past its year from the 15th (D-276).
    clock.set(new Date("2027-12-15T04:59:00Z")); // 14 December, 11:59 pm EST
    expect((await getAssociationDocument(database, associationId, documentId, clock.now()))!.ownerArea).toMatchObject({
      kind: "shown",
    });
    clock.set(new Date("2027-12-15T05:01:00Z")); // 15 December, 12:01 am EST
    expect((await getAssociationDocument(database, associationId, documentId, clock.now()))!.ownerArea).toEqual({
      kind: "past_year",
      version: 1,
      lastDayShown: "2027-12-14",
    });
  });

  it("is Published as its file, of any type, and replaced with a link", async () => {
    const { associationId, manager, checklist } = await association("718");
    const noticeId = await boardMeeting(associationId, manager);
    await run(publishNotice, manager, { associationId, noticeId });
    clock.set(AFTER);
    const video = new TextEncoder().encode("\u0000\u0000\u0000\u0018ftypmp42 a short recording");
    const { documentId } = await run(publishNoticeRecording, manager, {
      associationId,
      noticeId,
      uploadId: await upload(files, associationId, video, "video/mp4"),
      fileName: "board-2026-12-14.mp4",
      authorisingDirector: DIRECTOR,
      redactionConfirmed: checklist,
    });
    const document = await getAssociationDocument(database, associationId, documentId, clock.now());
    expect(document!.postedCopy).toMatchObject({ fileName: "board-2026-12-14.mp4", contentType: "application/octet-stream" });
    expect(document!.accessibilityWarning).toBeNull();
    const downloaded = await ownerDocumentFile(database, files, associationId, document!.versionId, clock.now());
    expect(downloaded!.bytes).toEqual(video);

    await run(replaceAssociationDocument, manager, {
      associationId,
      documentId,
      title: document!.title,
      documentDate: "2026-12-14",
      postedLink: LINK,
    });
    // Owners keep the file until the link is Published.
    expect(await recordingCodes(associationId)).toEqual([]);
    expect((await getAssociationDocument(database, associationId, documentId, clock.now()))!.postedLink).toBe(LINK);
  });

  it("leaves the Owner Area, and N8 goes, 12 months after the meeting (L-40)", async () => {
    const { associationId, manager, checklist } = await association("718");
    const noticeId = await boardMeeting(associationId, manager);
    await run(publishNotice, manager, { associationId, noticeId });

    clock.set(new Date("2027-12-14T15:00:00Z"));
    expect(await recordingCodes(associationId)).toHaveLength(1);
    await run(publishNoticeRecording, manager, {
      associationId,
      noticeId,
      link: LINK,
      authorisingDirector: DIRECTOR,
      redactionConfirmed: checklist,
    });
    const shown = async () =>
      (await ownerAssociationDocuments(database, associationId, clock.now())).find(
        (section) => section.info.section === "recordings",
      )!.documents;
    expect(await shown()).toHaveLength(1);

    clock.set(new Date("2027-12-15T15:00:00Z"));
    expect(await shown()).toEqual([]);
    expect(await recordingCodes(associationId)).toEqual([]);
  });

  it("is uploaded in Meeting recordings for a meeting the app never noticed, as a link", async () => {
    const { associationId, manager } = await association("718");
    const { documentId } = await run(addAssociationDocument, manager, {
      associationId,
      section: "recordings",
      title: "Recording: Board Meeting, October 12, 2026",
      documentDate: "2026-10-12",
      postedLink: LINK,
    });
    expect(await getAssociationDocument(database, associationId, documentId, clock.now())).toMatchObject({ postedLink: LINK, noticeId: null });
    expect(
      await refusal(
        run(addAssociationDocument, manager, {
          associationId,
          section: "minutes",
          title: "Minutes",
          documentDate: "2026-10-12",
          postedLink: LINK,
        }),
      ),
    ).toBe("Only a meeting recording is posted as a link.");
  });

  it("isn't asked for a meeting not held by video conference, or a withdrawn Notice", async () => {
    const { associationId, manager, checklist } = await association("718");
    const inPerson = await boardMeeting(associationId, manager, {});
    await run(publishNotice, manager, { associationId, noticeId: inPerson });
    const withdrawn = await boardMeeting(associationId, manager);
    await run(publishNotice, manager, { associationId, noticeId: withdrawn });
    await run(withdrawNotice, manager, { associationId, noticeId: withdrawn, reason: "The Board will meet in January." });
    clock.set(AFTER);
    expect(await recordingCodes(associationId)).toEqual([]);
    expect(
      await refusal(
        run(publishNoticeRecording, manager, {
          associationId,
          noticeId: inPerson,
          link: LINK,
          authorisingDirector: DIRECTOR,
          redactionConfirmed: checklist,
        }),
      ),
    ).toBe("Only a published Notice of a meeting held by video conference has a recording.");
  });
});

describe("a Chapter 720 Association's recording (D-265, L-38)", () => {
  it("raises no Reminder, and may be Published under Other documents", async () => {
    const { associationId, manager, checklist } = await association("720");
    const noticeId = await boardMeeting(associationId, manager);
    await run(publishNotice, manager, { associationId, noticeId });
    clock.set(new Date("2027-02-01T15:00:00Z"));
    expect(await recordingCodes(associationId)).toEqual([]);

    const { documentId } = await run(publishNoticeRecording, manager, {
      associationId,
      noticeId,
      link: LINK,
      authorisingDirector: DIRECTOR,
      redactionConfirmed: checklist,
    });
    expect(await getAssociationDocument(database, associationId, documentId, clock.now())).toMatchObject({
      section: "other_documents",
      noticeId,
      postedLink: LINK,
      ownerArea: { kind: "shown" },
    });
    const sections = await ownerAssociationDocuments(database, associationId, clock.now());
    expect(sections.map((section) => section.info.section)).not.toContain("recordings");
    expect(sections.find((section) => section.info.section === "other_documents")!.documents).toHaveLength(1);
  });

  it("keeps Other documents a PDF otherwise", async () => {
    const { associationId, manager } = await association("720");
    expect(
      await refusal(
        run(addAssociationDocument, manager, {
          associationId,
          section: "other_documents",
          title: "Newsletter",
          documentDate: "2026-11-01",
          postedLink: LINK,
        }),
      ),
    ).toBe("Only a meeting recording is posted as a link.");
  });
});
