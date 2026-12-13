import { afterAll, describe, expect, it } from "vitest";

import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import {
  addAgendaItem,
  createNotice,
  discardNoticeChanges,
  editAgendaItem,
  editNotice,
  moveAgendaItem,
  publishNotice,
  setRelatedNotice,
  withdrawNotice,
} from "@/server/notices/commands";
import { getNotice, listNotices } from "@/server/notices/queries";
import { arrangeNotices, loadPublicNotices } from "@/server/site/public-site";
import { createTestAssociation, invitedManager } from "./support";

/**
 * Ticket 05: a published Notice is never edited in place (D-011, D-081). A
 * correction is a new version, late-checked at its own publish time; a withdrawal
 * needs a reason; Notices leave the Notices Page 12 months after the meeting, and
 * a withdrawn one after the meeting date. A Notice may link a related one (D-075).
 */

const database = createDatabase();
// R: Monday 16 November 2026, 2:00 pm EST.
const R = new Date("2026-11-16T19:00:00Z");
const clock = new FakeClock(R);
const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock, mailer });
const EASTERN = "America/New_York";

afterAll(() => database.close());

/** Monday 23 November 2026 at 6:30 pm EST, due Saturday the 21st at 6:30 pm. */
const MEETING = { meetingDate: "2026-11-23", startTime: "18:30", place: "Clubhouse, 1 Heron Way" };
const DEADLINE = new Date("2026-11-21T23:30:00Z");
/** Tuesday 17 November, 10:00 am EST: on time. */
const ON_TIME = new Date("2026-11-17T15:00:00Z");
/** Sunday 22 November, 7:00 am EST: after the deadline. */
const AFTER_DEADLINE = new Date("2026-11-22T12:00:00Z");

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

async function published(associationId: string, manager: Actor, meeting = MEETING) {
  clock.set(R);
  const { noticeId } = await run(createNotice, manager, {
    associationId,
    meetingType: "board_meeting",
    details: { ...meeting, authorisingDirector: "Avery Director" },
  });
  const itemIds: string[] = [];
  for (const title of ["Call to order", "Pool resurfacing", "Adjournment"]) {
    itemIds.push((await run(addAgendaItem, manager, { associationId, noticeId, title })).agendaItemId);
  }
  clock.set(ON_TIME);
  await run(publishNotice, manager, { associationId, noticeId });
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

async function shownOn(associationId: string, now: Date) {
  return arrangeNotices(await loadPublicNotices(database, associationId), now, EASTERN);
}

describe("a correction (D-011, D-081)", { timeout: 30_000 }, () => {
  it("is a new version, late-checked at its own publish time, and keeps the original publish time", async () => {
    const { associationId, manager } = await association();
    const { noticeId, itemIds } = await published(associationId, manager);

    // The room changes after the deadline has passed. The working copy takes the change...
    clock.set(AFTER_DEADLINE);
    await run(editNotice, manager, { associationId, noticeId, changes: { place: "Clubhouse, Card Room, 1 Heron Way" } });
    await run(moveAgendaItem, manager, { associationId, noticeId, agendaItemId: itemIds[1]!, direction: "up" });

    // ...while the Notices Page still shows version 1.
    const before = await loadPublicNotices(database, associationId);
    expect(before.map((n) => [n.version, n.place])).toEqual([[1, MEETING.place]]);
    expect((await getNotice(database, associationId, noticeId))?.unpublishedChanges).toEqual(["place", "agenda"]);

    // Its late check is its own: the correction is late, so its warning must be acknowledged.
    await expect(run(publishNotice, manager, { associationId, noticeId })).rejects.toThrow(
      "This Notice is late: the calculated deadline was November 21, 2026 at 6:30 PM EST. " +
        "Acknowledge the late warning to publish it.",
    );
    expect(await run(publishNotice, manager, { associationId, noticeId, acknowledgeLate: true })).toEqual({
      version: 2,
      websiteDeadline: DEADLINE,
      late: true,
    });

    // The Workspace keeps both versions, each with its own publication record.
    const notice = await getNotice(database, associationId, noticeId);
    expect(notice?.unpublishedChanges).toEqual([]);
    expect(notice?.versions.map((v) => [v.version, v.publishedAt, v.late, v.content.place])).toEqual([
      [1, ON_TIME, false, MEETING.place],
      [2, AFTER_DEADLINE, true, "Clubhouse, Card Room, 1 Heron Way"],
    ]);
    expect(notice?.versions[0]?.content.agenda.map((item) => item.title)).toEqual([
      "Call to order",
      "Pool resurfacing",
      "Adjournment",
    ]);
    expect(notice?.published).toMatchObject({ version: 2, publishedAt: AFTER_DEADLINE, late: true });
    expect((await listAuditEntries(database, associationId)).at(-1)).toMatchObject({
      command: "notice.publish",
      detail: { noticeId, version: 2, changes: ["place", "agenda"], late: true, lateWarningAcknowledged: true },
    });

    // The Notices Page shows the current version as corrected, and every earlier
    // version with its original publish time.
    const [shown] = await loadPublicNotices(database, associationId);
    expect(shown).toMatchObject({
      noticeId,
      version: 2,
      place: "Clubhouse, Card Room, 1 Heron Way",
      publishedAt: AFTER_DEADLINE,
      firstPublishedAt: ON_TIME,
    });
    expect(shown?.agenda.map((item) => item.title)).toEqual(["Pool resurfacing", "Call to order", "Adjournment"]);
    expect(shown?.previousVersions).toEqual([
      {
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
        publishedAt: ON_TIME,
        agenda: [
          { position: 1, title: "Call to order", description: null, ...PLAIN_ITEM },
          { position: 2, title: "Pool resurfacing", description: null, ...PLAIN_ITEM },
          { position: 3, title: "Adjournment", description: null, ...PLAIN_ITEM },
        ],
      },
    ]);
  });

  it("is checked against the meeting as corrected: moving it later can make it on time", async () => {
    const { associationId, manager } = await association();
    const { noticeId } = await published(associationId, manager);

    // After the first deadline, the meeting moves three weeks later: due 12 December.
    clock.set(AFTER_DEADLINE);
    await run(editNotice, manager, { associationId, noticeId, changes: { meetingDate: "2026-12-14" } });
    expect(await run(publishNotice, manager, { associationId, noticeId })).toEqual({
      version: 2,
      websiteDeadline: new Date("2026-12-12T23:30:00Z"),
      late: false,
    });
  });

  it("can be discarded before it is published, and needs a change to publish", async () => {
    const { associationId, manager } = await association();
    const { noticeId, itemIds } = await published(associationId, manager);

    // Changing only the authorising director changes nothing on the Notice itself.
    await run(editNotice, manager, { associationId, noticeId, changes: { authorisingDirector: "Blair Director" } });
    await expect(run(publishNotice, manager, { associationId, noticeId })).rejects.toThrow(
      "Nothing on this Notice has changed since version 1 was published.",
    );

    await run(editNotice, manager, { associationId, noticeId, changes: { otherInformation: "Bring a chair." } });
    await run(editAgendaItem, manager, {
      associationId,
      noticeId,
      agendaItemId: itemIds[1]!,
      title: "Pool resurfacing contract",
    });
    await run(addAgendaItem, manager, { associationId, noticeId, title: "Late addition" });
    expect((await getNotice(database, associationId, noticeId))?.unpublishedChanges).toEqual([
      "otherInformation",
      "agenda",
    ]);

    await run(discardNoticeChanges, manager, { associationId, noticeId });
    const notice = await getNotice(database, associationId, noticeId);
    expect(notice).toMatchObject({
      ...MEETING,
      otherInformation: null,
      authorisingDirector: "Avery Director",
      unpublishedChanges: [],
    });
    expect(notice?.agenda.map((item) => [item.position, item.title])).toEqual([
      [1, "Call to order"],
      [2, "Pool resurfacing"],
      [3, "Adjournment"],
    ]);
    await expect(run(discardNoticeChanges, manager, { associationId, noticeId })).rejects.toThrow(
      "There are no unpublished changes to discard.",
    );
    expect(notice?.versions).toHaveLength(1);
  });
});

describe("withdrawing a Notice (D-011, D-081)", { timeout: 30_000 }, () => {
  it("needs a reason, and stays on the Notices Page marked withdrawn until the meeting date", async () => {
    const { associationId, manager } = await association();
    const { noticeId } = await published(associationId, manager);
    const later = await published(associationId, manager, { ...MEETING, meetingDate: "2026-12-14" });

    const withdrawnAt = new Date("2026-11-18T14:00:00Z");
    clock.set(withdrawnAt);
    await expect(run(withdrawNotice, manager, { associationId, noticeId, reason: "  " })).rejects.toThrow(
      "Give the reason for withdrawing this Notice.",
    );
    await run(withdrawNotice, manager, { associationId, noticeId, reason: "The Board will meet on 14 December instead." });

    expect((await getNotice(database, associationId, noticeId))?.withdrawal).toEqual({
      withdrawnAt,
      withdrawnBy: { id: manager.id, name: "Test Manager" },
      reason: "The Board will meet on 14 December instead.",
    });
    expect((await listNotices(database, associationId)).find((n) => n.id === noticeId)?.withdrawal).toMatchObject({
      withdrawnAt,
    });
    expect((await listAuditEntries(database, associationId)).at(-1)).toMatchObject({
      command: "notice.withdraw",
      detail: { noticeId, version: 1, reason: "The Board will meet on 14 December instead." },
    });

    // Shown, marked withdrawn, through the meeting date; never the next meeting.
    const onTheDay = await shownOn(associationId, new Date("2026-11-23T23:00:00Z"));
    expect(onTheDay.upcoming.map((n) => [n.noticeId, n.withdrawal?.reason ?? null])).toEqual([
      [noticeId, "The Board will meet on 14 December instead."],
      [later.noticeId, null],
    ]);
    expect(onTheDay.next?.noticeId).toBe(later.noticeId);
    expect(JSON.stringify(onTheDay)).not.toContain("Test Manager");

    // Gone the day after: a withdrawn Notice is not kept under Past notices.
    const dayAfter = await shownOn(associationId, new Date("2026-11-24T05:00:00Z"));
    expect([...dayAfter.upcoming, ...dayAfter.past].map((n) => n.noticeId)).toEqual([later.noticeId]);

    // A withdrawn Notice can't be corrected or withdrawn again.
    await expect(
      run(editNotice, manager, { associationId, noticeId, changes: { place: "Elsewhere" } }),
    ).rejects.toThrow("This Notice has been withdrawn, so it can't be changed.");
    await expect(run(publishNotice, manager, { associationId, noticeId })).rejects.toThrow(
      "This Notice has been withdrawn, so it can't be changed.",
    );
    await expect(run(withdrawNotice, manager, { associationId, noticeId, reason: "Again" })).rejects.toThrow(
      "This Notice has already been withdrawn.",
    );
  });

  it("is refused for a draft and once the meeting has started", async () => {
    const { associationId, manager } = await association();
    clock.set(R);
    const { noticeId: draftId } = await run(createNotice, manager, {
      associationId,
      meetingType: "board_meeting",
      details: MEETING,
    });
    await expect(run(withdrawNotice, manager, { associationId, noticeId: draftId, reason: "No" })).rejects.toThrow(
      "Only a published Notice can be withdrawn.",
    );

    const { noticeId } = await published(associationId, manager);
    clock.set(new Date("2026-11-23T23:30:00Z")); // 6:30 pm EST on the day: the meeting has started.
    await expect(run(withdrawNotice, manager, { associationId, noticeId, reason: "Too late" })).rejects.toThrow(
      "The meeting has already started, so its Notice can't be withdrawn.",
    );
  });
});

describe("Past notices (D-081)", { timeout: 30_000 }, () => {
  it("shows a Notice for 12 months after its meeting, then drops it", async () => {
    const { associationId, manager } = await association();
    const { noticeId } = await published(associationId, manager);

    const at = async (iso: string) => {
      clock.set(new Date(iso));
      const { upcoming, past } = await shownOn(associationId, clock.now());
      return { upcoming: upcoming.map((n) => n.noticeId), past: past.map((n) => n.noticeId) };
    };
    expect(await at("2026-11-23T23:00:00Z")).toEqual({ upcoming: [noticeId], past: [] });
    expect(await at("2026-11-24T05:00:00Z")).toEqual({ upcoming: [], past: [noticeId] });
    // Through 23 November 2027, Eastern time...
    expect(await at("2027-11-24T04:59:00Z")).toEqual({ upcoming: [], past: [noticeId] });
    // ...and gone at midnight. It stays in the Workspace.
    expect(await at("2027-11-24T05:00:00Z")).toEqual({ upcoming: [], past: [] });
    expect((await listNotices(database, associationId)).map((n) => n.id)).toEqual([noticeId]);
  });
});

describe("related Notices (D-075)", { timeout: 30_000 }, () => {
  it("link both ways on the Notices Page, once the link is published", async () => {
    const { associationId, manager } = await association();
    const annual = await published(associationId, manager);
    const organisational = await published(associationId, manager, { ...MEETING, startTime: "20:00" });

    await expect(
      run(setRelatedNotice, manager, { associationId, noticeId: annual.noticeId, relatedNoticeId: annual.noticeId }),
    ).rejects.toThrow("A Notice can't be related to itself.");

    await run(setRelatedNotice, manager, {
      associationId,
      noticeId: organisational.noticeId,
      relatedNoticeId: annual.noticeId,
    });
    expect((await getNotice(database, associationId, organisational.noticeId))?.unpublishedChanges).toEqual([
      "relatedNotice",
    ]);
    // Not on the Notices Page until it is published.
    let { upcoming } = await shownOn(associationId, clock.now());
    expect(upcoming.map((n) => n.related)).toEqual([[], []]);

    await run(publishNotice, manager, { associationId, noticeId: organisational.noticeId });
    ({ upcoming } = await shownOn(associationId, clock.now()));
    const related = Object.fromEntries(upcoming.map((n) => [n.noticeId, n.related.map((r) => [r.noticeId, r.startTime])]));
    expect(related).toEqual({
      [annual.noticeId]: [[organisational.noticeId, "20:00"]],
      [organisational.noticeId]: [[annual.noticeId, "18:30"]],
    });

    await run(setRelatedNotice, manager, { associationId, noticeId: organisational.noticeId, relatedNoticeId: null });
    expect((await listAuditEntries(database, associationId)).at(-1)).toMatchObject({
      command: "notice.set_related",
      detail: { noticeId: organisational.noticeId, from: annual.noticeId, to: null },
    });
  });
});

describe("what the Notices Page never shows (D-010, D-081)", { timeout: 30_000 }, () => {
  it("leaves out the publisher, the director and who withdrew, in every version", async () => {
    const { associationId, manager } = await association();
    const { noticeId } = await published(associationId, manager);
    clock.set(AFTER_DEADLINE);
    await run(editNotice, manager, {
      associationId,
      noticeId,
      changes: { place: "Library", authorisingDirector: "Blair Director" },
    });
    await run(publishNotice, manager, { associationId, noticeId, acknowledgeLate: true });
    await run(withdrawNotice, manager, { associationId, noticeId, reason: "Postponed." });

    const notices = await loadPublicNotices(database, associationId);
    expect(notices[0]?.previousVersions).toHaveLength(1);
    expect(notices[0]?.withdrawal).toEqual({ withdrawnAt: AFTER_DEADLINE, reason: "Postponed." });
    expect(JSON.stringify(notices)).not.toMatch(/Test Manager|Avery Director|Blair Director|"late"|lateWarning|deadline/i);
  });
});
