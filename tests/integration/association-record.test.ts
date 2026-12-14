import { readFile } from "node:fs/promises";

import { afterAll, describe, expect, it } from "vitest";

import {
  editAssociationRecord,
  launchSite,
  removeHomepagePhoto,
  setHomepagePhoto,
  takeSiteOffline,
} from "@/server/associations/commands";
import { getAssociationRecord, listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MAX_PHOTO_BYTES } from "@/server/files/file-types";
import { MemoryTransport } from "@/server/mail/transport";
import { loadPublicPhoto, loadPublicSite } from "@/server/site/public-site";
import { createTestAssociation, invitedManager, STAFF, upload } from "./support";

/**
 * Ticket 03: the Manager keeps the Association record and the homepage (D-066,
 * D-069, D-079, D-089, D-094), every change through a command with its audit
 * entry, and the homepage photo through the file store (D-123).
 */

const database = createDatabase();
const clock = new FakeClock(new Date("2026-11-16T15:00:00Z"));
const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

const PHOTO = await readFile(new URL("../../src/seed/files/heron-reach-homepage.jpg", import.meta.url));
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);

async function managed(governingChapter?: "720" | "718") {
  const { associationId, subdomain } = await createTestAssociation(run, { governingChapter });
  const manager = await invitedManager({ run, mailer }, associationId);
  return { associationId, subdomain, manager };
}

async function lastAudit(associationId: string) {
  return (await listAuditEntries(database, associationId)).at(-1);
}

describe("county and time zone (D-069)", () => {
  it("changing the county sets its time zone, recorded as two changes", async () => {
    const { associationId, manager } = await managed();
    await run(editAssociationRecord, manager, { associationId, changes: { county: "Escambia" } });

    expect(await getAssociationRecord(database, associationId)).toMatchObject({
      county: "Escambia",
      timeZone: "America/Chicago",
    });
    expect((await lastAudit(associationId))?.detail).toEqual({
      changes: {
        county: { from: "Lee", to: "Escambia" },
        timeZone: { from: "America/New_York", to: "America/Chicago" },
      },
    });
  });

  it("a time zone given with the county wins, and the Manager can change it alone", async () => {
    const { associationId, manager } = await managed();
    await run(editAssociationRecord, manager, {
      associationId,
      changes: { county: "Gulf", timeZone: "America/Chicago" },
    });
    expect((await getAssociationRecord(database, associationId))?.timeZone).toBe("America/Chicago");

    await run(editAssociationRecord, manager, { associationId, changes: { timeZone: "America/New_York" } });
    expect(await getAssociationRecord(database, associationId)).toMatchObject({
      county: "Gulf",
      timeZone: "America/New_York",
    });
  });

  it("refuses a time zone that doesn't exist", async () => {
    const { associationId, manager } = await managed();
    await expect(
      run(editAssociationRecord, manager, { associationId, changes: { timeZone: "Florida/Fort_Myers" } }),
    ).rejects.toThrow(/not a time zone/);
  });
});

describe("notice settings (D-069, D-079)", () => {
  it("records the bylaws' own Board Meeting rule with its summary", async () => {
    const { associationId, manager } = await managed();
    await run(editAssociationRecord, manager, {
      associationId,
      changes: {
        membersMeetingNoticeDays: 30,
        membersMeetingBylawsOwnRule: true,
        boardMeetingBylawsOwnRule: true,
        boardMeetingBylawsRuleSummary: "  Posted at the clubhouse 72 hours before.  ",
        websiteNoticeRuleAdoptedOn: "2025-03-14",
      },
    });
    expect(await getAssociationRecord(database, associationId)).toMatchObject({
      membersMeetingNoticeDays: 30,
      membersMeetingBylawsOwnRule: true,
      boardMeetingBylawsOwnRule: true,
      boardMeetingBylawsRuleSummary: "Posted at the clubhouse 72 hours before.",
      websiteNoticeRuleAdoptedOn: "2025-03-14",
    });
  });

  it("refuses the Board Meeting rule without a summary, and writes nothing", async () => {
    const { associationId, manager } = await managed();
    const before = await listAuditEntries(database, associationId);
    await expect(
      run(editAssociationRecord, manager, {
        associationId,
        changes: { boardMeetingBylawsOwnRule: true, boardMeetingBylawsRuleSummary: " " },
      }),
    ).rejects.toThrow("Summarise the bylaws' Board Meeting notice rule.");
    expect((await getAssociationRecord(database, associationId))?.boardMeetingBylawsOwnRule).toBe(false);
    expect(await listAuditEntries(database, associationId)).toHaveLength(before.length);
  });

  it("clears the summary when the bylaws' rule no longer applies", async () => {
    const { associationId, manager } = await managed();
    await run(editAssociationRecord, manager, {
      associationId,
      changes: { boardMeetingBylawsOwnRule: true, boardMeetingBylawsRuleSummary: "Mailed 10 days before." },
    });
    await run(editAssociationRecord, manager, { associationId, changes: { boardMeetingBylawsOwnRule: false } });

    expect(await getAssociationRecord(database, associationId)).toMatchObject({
      boardMeetingBylawsOwnRule: false,
      boardMeetingBylawsRuleSummary: null,
    });
    expect((await lastAudit(associationId))?.detail).toEqual({
      changes: {
        boardMeetingBylawsOwnRule: { from: true, to: false },
        boardMeetingBylawsRuleSummary: { from: "Mailed 10 days before.", to: null },
      },
    });
  });

  it.each([
    ["", "Enter the date the (2)(c)1 rule was adopted."],
    ["14/03/2025", /must be a date/],
    ["2025-02-30", /must be a date/],
  ])("refuses the adoption date %j", async (date, message) => {
    const { associationId, manager } = await managed();
    await expect(
      run(editAssociationRecord, manager, { associationId, changes: { websiteNoticeRuleAdoptedOn: date } }),
    ).rejects.toThrow(message);
  });

  it("keeps a condominium's stored Board Meeting rule when its notice settings leave it out (D-289)", async () => {
    const { associationId, manager } = await managed("718");
    await run(editAssociationRecord, manager, {
      associationId,
      changes: { boardMeetingBylawsOwnRule: true, boardMeetingBylawsRuleSummary: "Mailed 10 days before." },
    });
    // A condominium's form doesn't ask, so its save carries no Board Meeting rule keys.
    await run(editAssociationRecord, manager, {
      associationId,
      changes: { membersMeetingNoticeDays: 21, membersMeetingBylawsOwnRule: false, websiteNoticeRuleAdoptedOn: null },
    });

    expect(await getAssociationRecord(database, associationId)).toMatchObject({
      membersMeetingNoticeDays: 21,
      boardMeetingBylawsOwnRule: true,
      boardMeetingBylawsRuleSummary: "Mailed 10 days before.",
    });
    expect((await lastAudit(associationId))?.detail).toEqual({
      changes: { membersMeetingNoticeDays: { from: 14, to: 21 } },
    });
  });
});

describe("records settings (D-089, D-094)", () => {
  it("keeps the bylaws' financial-report date, and clears it back to the 90 days", async () => {
    const { associationId, manager } = await managed();
    await run(editAssociationRecord, manager, {
      associationId,
      changes: { financialReportBylawsDate: { month: 2, day: 28 }, longerRetentionYears: 10 },
    });
    expect(await getAssociationRecord(database, associationId)).toMatchObject({
      financialReportBylawsDate: { month: 2, day: 28 },
      longerRetentionYears: 10,
    });

    await run(editAssociationRecord, manager, { associationId, changes: { financialReportBylawsDate: null } });
    expect((await getAssociationRecord(database, associationId))?.financialReportBylawsDate).toBeNull();
  });

  it.each([
    [{ month: 2, day: 29 }, /day in February must be a whole number from 1 to 28/],
    [{ month: 4, day: 31 }, /day in April must be a whole number from 1 to 30/],
    [{ month: 13, day: 1 }, /month must be a whole number from 1 to 12/],
  ])("refuses the financial-report date %j", async (date, message) => {
    const { associationId, manager } = await managed();
    await expect(
      run(editAssociationRecord, manager, { associationId, changes: { financialReportBylawsDate: date } }),
    ).rejects.toThrow(message);
  });

  it("refuses a longer retention period that isn't longer than 7 years", async () => {
    const { associationId, manager } = await managed();
    await expect(
      run(editAssociationRecord, manager, { associationId, changes: { longerRetentionYears: 7 } }),
    ).rejects.toThrow(/at least 8/);
  });
});

describe("homepage fields on the Public Site (D-066)", () => {
  it("a saved edit shows on the live site at once, with no page building", async () => {
    const { associationId, subdomain, manager } = await managed();
    await run(editAssociationRecord, manager, {
      associationId,
      changes: { displayName: "Test Lakes", firmName: "Test Management", firmEmail: "office@test.invalid" },
    });
    await run(launchSite, manager, { associationId, authorisingDirector: "Pat Director" });

    await run(editAssociationRecord, manager, {
      associationId,
      changes: {
        displayName: "Test Lakes Estates",
        homepageDescription: "Forty homes on two lakes.",
        firmAddress: "1 Main Street\nFort Myers, FL 33901",
      },
    });
    expect(await loadPublicSite(database, subdomain)).toMatchObject({
      displayName: "Test Lakes Estates",
      description: "Forty homes on two lakes.",
      firm: { name: "Test Management", address: "1 Main Street\nFort Myers, FL 33901", email: "office@test.invalid" },
    });
  });

  it("refuses to empty a field the live homepage needs, but allows it before launch", async () => {
    const { associationId, manager } = await managed();
    const homepage = { displayName: "Test Lakes", firmName: "Test Management", firmPhone: "(239) 555-0100" };
    await run(editAssociationRecord, manager, { associationId, changes: homepage });
    await run(editAssociationRecord, manager, { associationId, changes: { firmPhone: null } });
    await run(editAssociationRecord, manager, { associationId, changes: homepage });
    await run(launchSite, manager, { associationId, authorisingDirector: "Pat Director" });

    await expect(
      run(editAssociationRecord, manager, { associationId, changes: { displayName: " ", firmPhone: null } }),
    ).rejects.toThrow("The live homepage needs the name on the website, a Management Firm telephone or e-mail.");
    // Swapping the telephone for an e-mail is fine.
    await run(editAssociationRecord, manager, {
      associationId,
      changes: { firmPhone: null, firmEmail: "office@test.invalid" },
    });
  });

  it("refuses a firm e-mail that isn't an address", async () => {
    const { associationId, manager } = await managed();
    await expect(
      run(editAssociationRecord, manager, { associationId, changes: { firmEmail: "office at bayline" } }),
    ).rejects.toThrow(/not an e-mail address/);
  });
});

describe("the homepage photo (D-066, D-123)", () => {
  async function live() {
    const association = await managed();
    await run(editAssociationRecord, association.manager, {
      associationId: association.associationId,
      changes: { displayName: "Test Lakes", firmName: "Test Management", firmPhone: "(239) 555-0100" },
    });
    await run(launchSite, association.manager, {
      associationId: association.associationId,
      authorisingDirector: "Pat Director",
    });
    return association;
  }

  it("keeps an upload, records it with its audit entry, and serves it on the live site", async () => {
    const { associationId, subdomain, manager } = await live();
    const uploadId = await upload(files, associationId, PHOTO, "image/jpeg");
    const { fileId } = await run(setHomepagePhoto, manager, {
      associationId,
      uploadId,
      altText: " The north lake at sunrise. ",
    });

    expect((await getAssociationRecord(database, associationId))?.homepagePhoto).toEqual({
      fileId,
      altText: "The north lake at sunrise.",
    });
    expect((await loadPublicSite(database, subdomain))?.photo).toEqual({ fileId, altText: "The north lake at sunrise." });

    const served = await loadPublicPhoto(database, files, subdomain, fileId);
    expect(served?.file).toMatchObject({ contentType: "image/jpeg", sizeBytes: PHOTO.length });
    expect(Buffer.from(served!.bytes).equals(PHOTO)).toBe(true);

    expect(await lastAudit(associationId)).toMatchObject({
      actor: { id: manager.id, name: manager.name },
      command: "association.set_homepage_photo",
      detail: {
        photo: { from: null, to: fileId, contentType: "image/jpeg", sizeBytes: PHOTO.length, sha256: served!.file.sha256 },
        altText: { from: null, to: "The north lake at sunrise." },
      },
    });
  });

  it("replacing the photo keeps the old file, which the site then no longer serves", async () => {
    const { associationId, subdomain, manager } = await live();
    const first = await run(setHomepagePhoto, manager, {
      associationId,
      uploadId: await upload(files, associationId, PHOTO),
      altText: "First photo.",
    });
    const second = await run(setHomepagePhoto, manager, {
      associationId,
      uploadId: await upload(files, associationId, PNG, "image/png"),
      altText: "First photo.",
    });

    expect(second.fileId).not.toBe(first.fileId);
    expect(await loadPublicPhoto(database, files, subdomain, first.fileId)).toBeNull();
    expect((await loadPublicPhoto(database, files, subdomain, second.fileId))?.file.contentType).toBe("image/png");
    // The old file is kept, for the Workspace.
    const old = await database.inAssociation(associationId, (tx) => files.read(tx, first.fileId));
    expect(old?.file.contentType).toBe("image/jpeg");
    expect((await lastAudit(associationId))?.detail).toMatchObject({ photo: { from: first.fileId, to: second.fileId } });
  });

  it("changes only the description without a new upload", async () => {
    const { associationId, manager } = await live();
    const { fileId } = await run(setHomepagePhoto, manager, {
      associationId,
      uploadId: await upload(files, associationId, PHOTO),
      altText: "Before.",
    });
    await run(setHomepagePhoto, manager, { associationId, altText: "After." });

    expect((await getAssociationRecord(database, associationId))?.homepagePhoto).toEqual({ fileId, altText: "After." });
    expect((await lastAudit(associationId))?.detail).toEqual({ altText: { from: "Before.", to: "After." } });
  });

  it("removing the photo takes it off the site and keeps the file", async () => {
    const { associationId, subdomain, manager } = await live();
    const { fileId } = await run(setHomepagePhoto, manager, {
      associationId,
      uploadId: await upload(files, associationId, PHOTO),
      altText: "A photo.",
    });
    await run(removeHomepagePhoto, manager, { associationId });

    expect((await loadPublicSite(database, subdomain))?.photo).toBeNull();
    expect(await loadPublicPhoto(database, files, subdomain, fileId)).toBeNull();
    expect(await lastAudit(associationId)).toMatchObject({
      command: "association.remove_homepage_photo",
      detail: { fileId, altText: "A photo." },
    });
    await expect(run(removeHomepagePhoto, manager, { associationId })).rejects.toThrow("The homepage has no photo.");
  });

  it("serves nothing for another site's address, or once the site is offline", async () => {
    const a = await live();
    const b = await live();
    const { fileId } = await run(setHomepagePhoto, a.manager, {
      associationId: a.associationId,
      uploadId: await upload(files, a.associationId, PHOTO),
      altText: "A photo.",
    });
    expect(await loadPublicPhoto(database, files, b.subdomain, fileId)).toBeNull();

    await run(takeSiteOffline, a.manager, { associationId: a.associationId, authorisingDirector: "Pat Director", reason: "Testing" });
    expect(await loadPublicPhoto(database, files, a.subdomain, fileId)).toBeNull();
  });

  it.each([
    ["a PDF", new TextEncoder().encode("%PDF-1.7\n"), "The file must be a JPEG, PNG or WebP image."],
    ["an SVG", new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), "The file must be a JPEG, PNG or WebP image."],
    ["a photo over 10 MB", new Uint8Array(MAX_PHOTO_BYTES + 1).fill(0xff), "The file is 10.1 MB; the most allowed is 10 MB."],
  ])("refuses %s and changes nothing", async (_label, content, message) => {
    const { associationId, manager } = await managed();
    const before = await listAuditEntries(database, associationId);
    const uploadId = await upload(files, associationId, content);
    await expect(run(setHomepagePhoto, manager, { associationId, uploadId, altText: "x" })).rejects.toThrow(message);
    expect((await getAssociationRecord(database, associationId))?.homepagePhoto).toBeNull();
    expect(await listAuditEntries(database, associationId)).toHaveLength(before.length);
    // Moving 10 MB through local Storage can take a few seconds.
  }, 60_000);

  it("refuses another Association's upload, an upload used twice and one that never arrived", async () => {
    const a = await managed();
    const b = await managed();
    const theirs = await upload(files, b.associationId, PHOTO);
    await expect(
      run(setHomepagePhoto, a.manager, { associationId: a.associationId, uploadId: theirs, altText: "x" }),
    ).rejects.toThrow("That upload doesn't belong to this Association.");

    const ours = await upload(files, a.associationId, PHOTO);
    await run(setHomepagePhoto, a.manager, { associationId: a.associationId, uploadId: ours, altText: "x" });
    await expect(
      run(setHomepagePhoto, a.manager, { associationId: a.associationId, uploadId: ours, altText: "y" }),
    ).rejects.toThrow(/didn't arrive, or was already used/);

    const { uploadId: never } = await files.beginUpload(a.associationId);
    await expect(
      run(setHomepagePhoto, a.manager, { associationId: a.associationId, uploadId: never, altText: "y" }),
    ).rejects.toThrow(/didn't arrive/);
  });

  it("a one-time upload address takes one file only", async () => {
    const { associationId } = await managed();
    const { url } = await files.beginUpload(associationId);
    const put = () => fetch(url, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: new Uint8Array(PHOTO) });
    expect((await put()).ok).toBe(true);
    expect((await put()).ok).toBe(false);
  });

  it("requires a description and a photo, and is refused to Mercurius Staff", async () => {
    const { associationId, manager } = await managed();
    await expect(run(setHomepagePhoto, manager, { associationId, altText: "A photo." })).rejects.toThrow(
      "Choose a photo to upload.",
    );
    const uploadId = await upload(files, associationId, PHOTO);
    await expect(run(setHomepagePhoto, manager, { associationId, uploadId, altText: "  " })).rejects.toThrow(
      "The photo's description is required.",
    );
    await expect(run(setHomepagePhoto, STAFF, { associationId, uploadId, altText: "A photo." })).rejects.toThrow(
      CommandRefused,
    );
  });
});
