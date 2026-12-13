import { afterAll, describe, expect, it } from "vitest";

import { editAssociationRecord, launchSite, takeSiteOffline } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import {
  addAgendaItem,
  createNotice,
  editAgendaItem,
  editNotice,
  moveAgendaItem,
  publishNotice,
  removeAgendaItem,
} from "@/server/notices/commands";
import { getNotice, listNotices } from "@/server/notices/queries";
import { arrangeNotices, loadPublicNotices } from "@/server/site/public-site";
import { createTestAssociation, invitedManager } from "./support";

/**
 * Ticket 04: a Manager drafts a Board Meeting Notice and publishes it to the
 * Notices Page (D-010, D-025, D-075, D-077, D-081).
 */

const database = createDatabase();
// R: Monday 16 November 2026, 2:00 pm EST.
const R = new Date("2026-11-16T19:00:00Z");
const clock = new FakeClock(R);
const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock, mailer });

afterAll(() => database.close());

/** The meeting the tests notice: Monday 23 November 2026 at 6:30 pm EST, due Saturday the 21st at 6:30 pm. */
const MEETING = { meetingDate: "2026-11-23", startTime: "18:30", place: "Clubhouse, 1 Heron Way" };
const DEADLINE = "2026-11-21T23:30:00.000Z";

async function association({ launched = true } = {}) {
  clock.set(R);
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Test Manager");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Test Firm", firmPhone: "(239) 555-0100" },
  });
  if (launched) await run(launchSite, manager, { associationId, authorisingDirector: "Avery Director" });
  return { associationId, manager };
}

async function draft(associationId: string, manager: Actor, items = ["Call to order", "Adjournment"]) {
  const { noticeId } = await run(createNotice, manager, {
    associationId,
    meetingType: "board_meeting",
    details: { ...MEETING, authorisingDirector: "Avery Director" },
  });
  const itemIds: string[] = [];
  for (const title of items) {
    itemIds.push((await run(addAgendaItem, manager, { associationId, noticeId, title })).agendaItemId);
  }
  return { noticeId, itemIds };
}

/** An Agenda Item with no kind or flags, as the Notices Page carries it (D-076). */
const PLAIN_ITEM = {
  kind: "business",
  closedSessionSubject: null,
  assessment: null,
  assessmentNature: null,
  parcelUseRuleChange: false,
  ownerPetition: false,
  proposedBudget: false,
  conflictDisclosure: null,
  documentsPosted: false,
};

async function lastAudit(associationId: string) {
  return (await listAuditEntries(database, associationId)).at(-1);
}

describe("drafting a Board Meeting Notice (D-075)", () => {
  it("keeps the meeting's details and an ordered agenda that edits freely", async () => {
    const { associationId, manager } = await association();
    const { noticeId } = await run(createNotice, manager, {
      associationId,
      meetingType: "board_meeting",
      details: { ...MEETING, remoteJoining: "  ", otherInformation: "Light refreshments." },
    });
    const call = await run(addAgendaItem, manager, { associationId, noticeId, title: "Call to order" });
    const minutes = await run(addAgendaItem, manager, { associationId, noticeId, title: "Approval of minutes" });
    const pool = await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      title: "Pool resurfacing",
      description: "Discussion of the two quotes received.",
    });
    const close = await run(addAgendaItem, manager, { associationId, noticeId, title: "Adjournment" });

    await run(moveAgendaItem, manager, { associationId, noticeId, agendaItemId: pool.agendaItemId, direction: "up" });
    await run(removeAgendaItem, manager, { associationId, noticeId, agendaItemId: minutes.agendaItemId });
    await run(editAgendaItem, manager, {
      associationId,
      noticeId,
      agendaItemId: pool.agendaItemId,
      title: "Pool resurfacing contract",
      description: "Discussion of the two quotes received.",
    });
    await run(editNotice, manager, {
      associationId,
      noticeId,
      changes: { remoteJoining: "Zoom meeting 812 5550 0142", authorisingDirector: "Avery Director" },
    });

    const notice = await getNotice(database, associationId, noticeId);
    expect(notice).toMatchObject({
      meetingType: "board_meeting",
      meetingKind: "regular",
      ...MEETING,
      remoteJoining: "Zoom meeting 812 5550 0142",
      otherInformation: "Light refreshments.",
      authorisingDirector: "Avery Director",
      published: null,
      timeZone: "America/New_York",
      siteStatus: "live",
    });
    expect(notice?.agenda.map((item) => [item.position, item.title])).toEqual([
      [1, "Call to order"],
      [2, "Pool resurfacing contract"],
      [3, "Adjournment"],
    ]);
    expect(notice?.agenda.map((item) => item.id)).toEqual([call.agendaItemId, pool.agendaItemId, close.agendaItemId]);

    const audit = await listAuditEntries(database, associationId);
    expect(audit.filter((e) => e.command.startsWith("notice.")).map((e) => e.command)).toEqual([
      "notice.create",
      "notice.add_agenda_item",
      "notice.add_agenda_item",
      "notice.add_agenda_item",
      "notice.add_agenda_item",
      "notice.move_agenda_item",
      "notice.remove_agenda_item",
      "notice.edit_agenda_item",
      "notice.edit",
    ]);
    expect(audit.at(-1)?.detail).toEqual({
      noticeId,
      changes: {
        remoteJoining: { from: null, to: "Zoom meeting 812 5550 0142" },
        authorisingDirector: { from: null, to: "Avery Director" },
      },
    });
  });

  it("refuses moves past either end and a date or time that isn't one", async () => {
    const { associationId, manager } = await association();
    const { noticeId, itemIds } = await draft(associationId, manager);
    await expect(
      run(moveAgendaItem, manager, { associationId, noticeId, agendaItemId: itemIds[0]!, direction: "up" }),
    ).rejects.toThrow('"Call to order" is already first.');
    await expect(
      run(moveAgendaItem, manager, { associationId, noticeId, agendaItemId: itemIds[1]!, direction: "down" }),
    ).rejects.toThrow('"Adjournment" is already last.');
    await expect(
      run(editNotice, manager, { associationId, noticeId, changes: { meetingDate: "2026-02-30" } }),
    ).rejects.toThrow("The meeting's date must be a date such as 2026-11-23.");
    await expect(
      run(editNotice, manager, { associationId, noticeId, changes: { startTime: "6:30 pm" } }),
    ).rejects.toThrow("The start time must be a time such as 18:30.");
    await expect(run(editNotice, manager, { associationId, noticeId, changes: { place: " " } })).rejects.toThrow(
      "The place is required.",
    );
  });
});

describe("publishing on time (D-010, D-081)", () => {
  it("records the publisher, the time and the typed director, and shows the Notice under Upcoming", async () => {
    const { associationId, manager } = await association();
    const { noticeId } = await draft(associationId, manager, ["Call to order", "Pool resurfacing", "Adjournment"]);

    clock.set(new Date("2026-11-17T15:00:00Z"));
    const published = await run(publishNotice, manager, { associationId, noticeId });
    expect(published).toEqual({ version: 1, websiteDeadline: new Date(DEADLINE), late: false });

    // The Workspace keeps the publication record (D-010).
    const notice = await getNotice(database, associationId, noticeId);
    expect(notice?.published).toEqual({
      version: 1,
      publishedAt: new Date("2026-11-17T15:00:00Z"),
      publisher: { id: manager.id, name: "Test Manager" },
      authorisingDirector: "Avery Director",
      emergencyReason: null,
      websiteDeadline: new Date(DEADLINE),
      late: false,
    });
    expect((await listNotices(database, associationId)).map((n) => [n.id, n.published?.version])).toEqual([
      [noticeId, 1],
    ]);
    expect((await lastAudit(associationId))?.detail).toEqual({
      noticeId,
      version: 1,
      authorisingDirector: "Avery Director",
      websiteDeadline: DEADLINE,
      late: false,
    });

    // The Public Site gets the meeting and its agenda, and nothing about who published it.
    const notices = await loadPublicNotices(database, associationId);
    expect(notices).toEqual([
      {
        noticeId,
        version: 1,
        meetingType: "board_meeting",
        meetingKind: "regular",
        ...MEETING,
        videoConference: false,
        meetingLink: null,
        conferencePhone: null,
        remoteJoining: null,
        otherInformation: null,
        purposes: null,
        adjournedFromNoticeId: null,
        announcedBeforeAdjournment: false,
        publishedAt: new Date("2026-11-17T15:00:00Z"),
        firstPublishedAt: new Date("2026-11-17T15:00:00Z"),
        previousVersions: [],
        withdrawal: null,
        relatedNoticeId: null,
        agenda: [
          { position: 1, title: "Call to order", description: null, ...PLAIN_ITEM },
          { position: 2, title: "Pool resurfacing", description: null, ...PLAIN_ITEM },
          { position: 3, title: "Adjournment", description: null, ...PLAIN_ITEM },
        ],
      },
    ]);
    expect(JSON.stringify(notices)).not.toMatch(/Test Manager|Avery Director|"late"|lateWarning|deadline/i);

    const arranged = arrangeNotices(notices, clock.now(), "America/New_York");
    expect(arranged.upcoming.map((n) => n.noticeId)).toEqual([noticeId]);
    expect(arranged.past).toEqual([]);
    expect(arranged.next?.noticeId).toBe(noticeId);
  });

  it("is never edited in place: changes wait in the working copy, and Publish needs one (D-011)", async () => {
    const { associationId, manager } = await association();
    const { noticeId } = await draft(associationId, manager);
    await run(publishNotice, manager, { associationId, noticeId });

    await expect(run(publishNotice, manager, { associationId, noticeId })).rejects.toThrow(
      "Nothing on this Notice has changed since version 1 was published.",
    );
    await run(editNotice, manager, { associationId, noticeId, changes: { place: "Somewhere else" } });
    expect((await loadPublicNotices(database, associationId)).map((n) => n.place)).toEqual([MEETING.place]);
    expect((await getNotice(database, associationId, noticeId))?.versions.map((v) => v.content.place)).toEqual([
      MEETING.place,
    ]);
  });
});

describe("a late Publish (D-025, D-077)", () => {
  it("asks for the warning to be acknowledged, then succeeds with the warning recorded", async () => {
    const { associationId, manager } = await association();
    const { noticeId } = await draft(associationId, manager);

    // Sunday 22 November at 7:00 am EST: the 6:30 pm Saturday deadline has passed.
    clock.set(new Date("2026-11-22T12:00:00Z"));
    const auditBefore = (await listAuditEntries(database, associationId)).length;
    await expect(run(publishNotice, manager, { associationId, noticeId })).rejects.toThrow(
      "This Notice is late: the calculated deadline was November 21, 2026 at 6:30 PM EST. " +
        "Acknowledge the late warning to publish it.",
    );
    expect((await getNotice(database, associationId, noticeId))?.published).toBeNull();
    expect(await listAuditEntries(database, associationId)).toHaveLength(auditBefore);

    expect(await run(publishNotice, manager, { associationId, noticeId, acknowledgeLate: true })).toEqual({
      version: 1,
      websiteDeadline: new Date(DEADLINE),
      late: true,
    });

    // The warning stays on the Notice in the Workspace...
    expect((await getNotice(database, associationId, noticeId))?.published).toMatchObject({
      publishedAt: new Date("2026-11-22T12:00:00Z"),
      websiteDeadline: new Date(DEADLINE),
      late: true,
    });
    expect((await lastAudit(associationId))?.detail).toMatchObject({ late: true, lateWarningAcknowledged: true });

    // ...and never reaches the Notices Page.
    const notices = await loadPublicNotices(database, associationId);
    expect(notices.map((n) => n.noticeId)).toEqual([noticeId]);
    expect(JSON.stringify(notices)).not.toMatch(/"late"|lateWarning|deadline|Avery Director/i);
  });
});

describe("the one refusal: the Public Site isn't live (D-075)", () => {
  it("refuses Publish before launch and while offline, recording nothing", async () => {
    const { associationId, manager } = await association({ launched: false });
    const { noticeId } = await draft(associationId, manager);
    const auditBefore = (await listAuditEntries(database, associationId)).length;

    await expect(run(publishNotice, manager, { associationId, noticeId, acknowledgeLate: true })).rejects.toThrow(
      "The Public Site hasn't launched yet, so nothing can be published.",
    );

    await run(launchSite, manager, { associationId, authorisingDirector: "Avery Director" });
    await run(takeSiteOffline, manager, { associationId, authorisingDirector: "Avery Director", reason: "Testing" });
    const auditOffline = (await listAuditEntries(database, associationId)).length;
    await expect(run(publishNotice, manager, { associationId, noticeId, acknowledgeLate: true })).rejects.toThrow(
      "The Public Site is offline, so nothing can be published.",
    );

    expect((await getNotice(database, associationId, noticeId))?.published).toBeNull();
    expect(await listAuditEntries(database, associationId)).toHaveLength(auditOffline);
    expect(auditOffline).toBe(auditBefore + 2);
  });

  it("an offline site shows no Notices even if some were published while it was live", async () => {
    const { associationId, manager } = await association();
    const { noticeId } = await draft(associationId, manager);
    await run(publishNotice, manager, { associationId, noticeId });
    await run(takeSiteOffline, manager, { associationId, authorisingDirector: "Avery Director", reason: "Testing" });
    expect(await loadPublicNotices(database, associationId)).toEqual([]);
  });
});

describe("what a Notice needs before it can be published", () => {
  it("names its authorising director and has at least one Agenda Item", async () => {
    const { associationId, manager } = await association();
    const { noticeId } = await run(createNotice, manager, {
      associationId,
      meetingType: "board_meeting",
      details: MEETING,
    });
    await expect(run(publishNotice, manager, { associationId, noticeId })).rejects.toThrow(
      "Type the authorising director's name before publishing.",
    );
    await run(editNotice, manager, { associationId, noticeId, changes: { authorisingDirector: "Avery Director" } });
    await expect(run(publishNotice, manager, { associationId, noticeId })).rejects.toThrow(
      "Add at least one Agenda Item before publishing.",
    );
  });
});
