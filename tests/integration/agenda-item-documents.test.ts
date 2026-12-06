import { afterAll, describe, expect, it } from "vitest";

import { REDACTION_CHECKLIST } from "@/lib/association-documents";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { cancelBidRequest, closeBidding } from "@/server/bid-requests/closing";
import { openBidRequest } from "@/server/bid-requests/commands";
import { FakeClock } from "@/server/clock/clock";
import { createCommandRunner, type Actor } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import {
  addAgendaItem,
  attachAgendaDocument,
  createNotice,
  editAgendaItem,
  publishAgendaDocument,
  publishNotice,
  removeAgendaDocument,
  replaceAgendaDocument,
  setAgendaDocumentPlacement,
  withdrawNotice,
} from "@/server/notices/commands";
import { getNotice } from "@/server/notices/queries";
import { ownerMeetingDocumentFile, ownerMeetingDocuments } from "@/server/owner-area/meeting-documents";
import { loadPublicNotices } from "@/server/site/public-site";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 23: Agenda Item documents and the Bid Request agenda item (D-014,
 * D-054, D-076, D-080). Each document goes to the Owner Area, the Board Packet
 * or both, and a posted one has its own publish time, versions and deadline. The
 * Notices Page says only "Documents: sign in to view"; the documents are listed
 * in the Owner Area for as long as the Notice is. A Bid Request item names an
 * Open or Bidding closed Bid Request, and a closed-session document is never
 * posted (L-24).
 */

const database = createDatabase();
const files = createFileStore();
// R: Monday 16 November 2026, 2:00 pm EST.
const R = new Date("2026-11-16T19:00:00Z");
const clock = new FakeClock(R);
const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

/** Monday 14 December 2026 at 6:30 pm EST; 48 hours before is Saturday 12 December at 6:30 pm. */
const MEETING = { meetingDate: "2026-12-14", startTime: "18:30", place: "Clubhouse, 1 Heron Way" };
const FORTY_EIGHT_HOURS = new Date("2026-12-12T23:30:00Z");
/** Sunday 13 December, 10:00 am EST: after the deadline, before the meeting. */
const AFTER_DEADLINE = new Date("2026-12-13T15:00:00Z");

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

const PUBLISH = { authorisingDirector: "Avery Director", redactionConfirmed: REDACTION_CHECKLIST };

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

async function draft(associationId: string, manager: Actor) {
  const { noticeId } = await run(createNotice, manager, {
    associationId,
    meetingType: "board_meeting",
    details: { ...MEETING, authorisingDirector: "Avery Director" },
  });
  await run(addAgendaItem, manager, { associationId, noticeId, title: "Call to order" });
  return noticeId;
}

async function document(associationId: string, title: string) {
  return { uploadId: await upload(files, associationId, pdf(title), "application/pdf"), title };
}

/** A published Board Meeting Notice with a business item and one document on it, placed as given. */
async function publishedWithDocument(placement: { posted?: boolean; inBoardPacket?: boolean } = {}) {
  const { associationId, manager } = await association();
  const noticeId = await draft(associationId, manager);
  const { agendaItemId } = await run(addAgendaItem, manager, { associationId, noticeId, title: "Pool resurfacing" });
  const { documentId } = await run(attachAgendaDocument, manager, {
    associationId,
    noticeId,
    agendaItemId,
    ...(await document(associationId, "Pool resurfacing proposal")),
    ...placement,
  });
  await run(publishNotice, manager, { associationId, noticeId });
  return { associationId, manager, noticeId, agendaItemId, documentId };
}

async function documentsOf(associationId: string, noticeId: string, agendaItemId: string) {
  const notice = await getNotice(database, associationId, noticeId);
  return notice!.agenda.find((item) => item.id === agendaItemId)!.documents;
}

async function lastAudit(associationId: string) {
  return (await listAuditEntries(database, associationId)).at(-1);
}

describe("where a document goes (D-080)", () => {
  it("defaults to the Board Packet only on a Board Meeting item, and never reaches the Owner Area there", async () => {
    const { associationId, noticeId, agendaItemId } = await publishedWithDocument();
    const [packetOnly] = await documentsOf(associationId, noticeId, agendaItemId);
    expect(packetOnly).toMatchObject({ posted: false, inBoardPacket: true, title: "Pool resurfacing proposal" });

    expect(await ownerMeetingDocuments(database, associationId, R)).toEqual([]);
    const [shown] = await loadPublicNotices(database, associationId);
    expect(shown!.agenda.map((item) => item.documentsPosted)).toEqual([false, false]);
    expect(
      await ownerMeetingDocumentFile(database, files, associationId, packetOnly!.versions[0]!.id, R),
    ).toBeNull();
  });

  it("refuses a Board Meeting document that would go nowhere", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    const { agendaItemId } = await run(addAgendaItem, manager, { associationId, noticeId, title: "Pool resurfacing" });
    await expect(
      run(attachAgendaDocument, manager, {
        associationId,
        noticeId,
        agendaItemId,
        ...(await document(associationId, "Proposal")),
        posted: false,
        inBoardPacket: false,
      }),
    ).rejects.toThrow("A document goes in the Board Packet, is posted to the Owner Area, or both.");
  });

  it("always posts a Manager conflict document, and never a closed-session one (§ 468.4335(3), L-24)", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    const conflict = await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      title: "Pressure-washing contract with Gulf Coast Clean LLC",
      description: "Award the 2027 pressure-washing of the common sidewalks to Gulf Coast Clean LLC for $8,400.",
      kind: "manager_conflict",
      conflictDisclosure: "The Manager's brother-in-law owns Gulf Coast Clean LLC.",
      documents: [{ ...(await document(associationId, "Proposed contract")), posted: false }],
    });
    const closed = await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      title: "Pending litigation",
      kind: "closed_session",
      closedSessionSubject: "attorney_litigation",
      documents: [{ ...(await document(associationId, "Counsel's memo")), posted: true }],
    });
    const notice = await getNotice(database, associationId, noticeId);
    const placed = (id: string) => notice!.agenda.find((item) => item.id === id)!.documents[0]!;
    // A fixed setting ignores the choice.
    expect(placed(conflict.agendaItemId)).toMatchObject({ posted: true, inBoardPacket: true });
    expect(placed(closed.agendaItemId)).toMatchObject({ posted: false, inBoardPacket: true });

    await run(publishNotice, manager, { associationId, noticeId });
    await expect(
      run(publishAgendaDocument, manager, {
        associationId,
        noticeId,
        agendaItemId: closed.agendaItemId,
        documentId: closed.documentIds[0]!,
        ...PUBLISH,
      }),
    ).rejects.toThrow(/closed-session document/i);
    await expect(
      run(setAgendaDocumentPlacement, manager, {
        associationId,
        noticeId,
        agendaItemId: closed.agendaItemId,
        documentId: closed.documentIds[0],
        posted: true,
        inBoardPacket: true,
      }),
    ).rejects.toThrow("Nothing would change.");

    // The database holds the line too.
    await expect(
      database.inAssociation(associationId, (tx) =>
        tx
          .insertInto("agendaItemDocumentPublication")
          .values({
            documentVersionId: placed(closed.agendaItemId).versions[0]!.id,
            associationId,
            documentId: closed.documentIds[0]!,
            publishedAt: R,
            publisherId: manager.id,
            publisherName: manager.name,
            authorisingDirector: "Avery Director",
            redactionConfirmed: [...REDACTION_CHECKLIST],
            websiteDeadline: FORTY_EIGHT_HOURS,
            late: false,
          })
          .execute(),
      ),
    ).rejects.toThrow("A closed-session document is never posted to the Owner Area.");
  });
});

describe("posting a document to the Owner Area (D-014, D-080, D-088)", () => {
  it("gets its own publish time, publisher and director, and shows behind a login", async () => {
    const { associationId, manager, noticeId, agendaItemId, documentId } = await publishedWithDocument({ posted: true });
    // Not yet Published: owners see nothing, and the Notices Page says nothing.
    expect(await ownerMeetingDocuments(database, associationId, R)).toEqual([]);

    const POSTED = new Date("2026-11-18T15:00:00Z");
    clock.set(POSTED);
    const published = await run(publishAgendaDocument, manager, {
      associationId,
      noticeId,
      agendaItemId,
      documentId,
      ...PUBLISH,
    });
    expect(published).toEqual({
      documentVersionId: expect.any(String),
      version: 1,
      websiteDeadline: FORTY_EIGHT_HOURS,
      late: false,
    });
    expect(await lastAudit(associationId)).toMatchObject({
      command: "notice.publish_agenda_document",
      actor: { name: "Test Manager" },
      detail: { title: "Pool resurfacing proposal", authorisingDirector: "Avery Director", late: false },
    });

    const [posted] = await documentsOf(associationId, noticeId, agendaItemId);
    expect(posted!.versions[0]!.publication).toMatchObject({
      publishedAt: POSTED,
      publisherName: "Test Manager",
      authorisingDirector: "Avery Director",
      websiteDeadline: FORTY_EIGHT_HOURS,
      late: false,
    });

    // The Notices Page says only that the item has documents; who published them never leaves the Workspace.
    const notices = await loadPublicNotices(database, associationId);
    expect(notices[0]!.agenda.map((item) => [item.title, item.documentsPosted])).toEqual([
      ["Call to order", false],
      ["Pool resurfacing", true],
    ]);
    expect(JSON.stringify(notices)).not.toMatch(/Pool resurfacing proposal|Avery Director|Test Manager/);

    expect(await ownerMeetingDocuments(database, associationId, POSTED)).toEqual([
      {
        noticeId,
        meetingType: "board_meeting",
        meetingKind: "regular",
        meetingDate: MEETING.meetingDate,
        startTime: MEETING.startTime,
        withdrawn: false,
        items: [
          {
            agendaItemId,
            position: 2,
            title: "Pool resurfacing",
            documents: [
              {
                documentVersionId: published.documentVersionId,
                title: "Pool resurfacing proposal",
                postedOn: "2026-11-18",
                updated: false,
                sizeBytes: expect.any(Number),
              },
            ],
          },
        ],
      },
    ]);
    const file = await ownerMeetingDocumentFile(database, files, associationId, published.documentVersionId, POSTED);
    expect(new TextDecoder().decode(file!.bytes)).toContain("Pool resurfacing proposal");
  });

  it("needs the Notice published first, the (5)(g) checklist and the director", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    const { agendaItemId, documentIds } = await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      title: "Pool resurfacing",
      documents: [{ ...(await document(associationId, "Proposal")), posted: true }],
    });
    const input = { associationId, noticeId, agendaItemId, documentId: documentIds[0]! };
    await expect(run(publishAgendaDocument, manager, { ...input, ...PUBLISH })).rejects.toThrow(
      "Publish the Notice first.",
    );
    await run(publishNotice, manager, { associationId, noticeId });
    await expect(
      run(publishAgendaDocument, manager, { ...input, ...PUBLISH, redactionConfirmed: REDACTION_CHECKLIST.slice(1) }),
    ).rejects.toThrow("Confirm every item on the (5)(g) checklist");
    await expect(run(publishAgendaDocument, manager, { ...input, ...PUBLISH, authorisingDirector: " " })).rejects.toThrow(
      "The authorising director",
    );
    await run(publishAgendaDocument, manager, { ...input, ...PUBLISH });
    await expect(run(publishAgendaDocument, manager, { ...input, ...PUBLISH })).rejects.toThrow(
      "“Proposal” is already posted to the Owner Area.",
    );
  });

  it("records a packet-only document's posting as the Manager's choice", async () => {
    const { associationId, manager, noticeId, agendaItemId, documentId } = await publishedWithDocument();
    await run(publishAgendaDocument, manager, { associationId, noticeId, agendaItemId, documentId, ...PUBLISH });
    const [document] = await documentsOf(associationId, noticeId, agendaItemId);
    expect(document).toMatchObject({ posted: true, inBoardPacket: true });
    expect(await lastAudit(associationId)).toMatchObject({ detail: { posted: { from: false, to: true } } });
    // Once posted, it stays posted until it is removed.
    await expect(
      run(setAgendaDocumentPlacement, manager, {
        associationId,
        noticeId,
        agendaItemId,
        documentId,
        posted: false,
        inBoardPacket: true,
      }),
    ).rejects.toThrow("To take it out of the Owner Area, remove the document.");
  });

  it("warns when it is late against the Notice's deadline, and posts once acknowledged (D-025)", async () => {
    const { associationId, manager, noticeId, agendaItemId, documentId } = await publishedWithDocument({ posted: true });
    clock.set(AFTER_DEADLINE);
    const input = { associationId, noticeId, agendaItemId, documentId, ...PUBLISH };
    await expect(run(publishAgendaDocument, manager, input)).rejects.toThrow(
      "“Pool resurfacing proposal” is late: its calculated deadline was",
    );
    expect(await run(publishAgendaDocument, manager, { ...input, acknowledgeLate: true })).toMatchObject({
      websiteDeadline: FORTY_EIGHT_HOURS,
      late: true,
    });
    // Late is never shown to owners.
    expect(JSON.stringify(await ownerMeetingDocuments(database, associationId, AFTER_DEADLINE))).not.toMatch(/late/i);
  });

  it("keeps the version last Published in the Owner Area until a replacement is Published", async () => {
    const { associationId, manager, noticeId, agendaItemId, documentId } = await publishedWithDocument({ posted: true });
    const first = await run(publishAgendaDocument, manager, { associationId, noticeId, agendaItemId, documentId, ...PUBLISH });

    const LATER = new Date("2026-11-20T15:00:00Z");
    clock.set(LATER);
    const replaced = await run(replaceAgendaDocument, manager, {
      associationId,
      noticeId,
      agendaItemId,
      documentId,
      uploadId: (await document(associationId, "Revised proposal")).uploadId,
      title: "Pool resurfacing proposal, revised",
    });
    expect(replaced.version).toBe(2);
    const shownDocument = async () => (await ownerMeetingDocuments(database, associationId, LATER))[0]!.items[0]!.documents[0];
    expect(await shownDocument()).toMatchObject({ documentVersionId: first.documentVersionId, updated: false });

    await run(publishAgendaDocument, manager, { associationId, noticeId, agendaItemId, documentId, ...PUBLISH });
    expect(await shownDocument()).toMatchObject({
      documentVersionId: replaced.documentVersionId,
      title: "Pool resurfacing proposal, revised",
      postedOn: "2026-11-20",
      updated: true,
    });
    // The earlier version is no longer served.
    expect(await ownerMeetingDocumentFile(database, files, associationId, first.documentVersionId, LATER)).toBeNull();
    expect((await documentsOf(associationId, noticeId, agendaItemId))[0]!.versions.map((v) => v.version)).toEqual([1, 2]);
  });

  it("leaves the Owner Area when it is removed, and its record and versions are kept", async () => {
    const { associationId, manager, noticeId, agendaItemId, documentId } = await publishedWithDocument({ posted: true });
    await run(publishAgendaDocument, manager, { associationId, noticeId, agendaItemId, documentId, ...PUBLISH });
    await run(removeAgendaDocument, manager, { associationId, noticeId, agendaItemId, documentId });
    expect(await ownerMeetingDocuments(database, associationId, R)).toEqual([]);
    expect((await loadPublicNotices(database, associationId))[0]!.agenda[1]!.documentsPosted).toBe(false);
    const kept = await database.inAssociation(associationId, (tx) =>
      tx.selectFrom("agendaItemDocumentVersion").select("id").where("documentId", "=", documentId).execute(),
    );
    expect(kept).toHaveLength(1);
  });

  it("stays for 12 months after the meeting, or until the meeting date once the Notice is withdrawn", async () => {
    const { associationId, manager, noticeId, agendaItemId, documentId } = await publishedWithDocument({ posted: true });
    await run(publishAgendaDocument, manager, { associationId, noticeId, agendaItemId, documentId, ...PUBLISH });
    const shownOn = async (now: Date) => (await ownerMeetingDocuments(database, associationId, now)).length;
    expect(await shownOn(new Date("2027-12-01T15:00:00Z"))).toBe(1);
    expect(await shownOn(new Date("2028-01-15T15:00:00Z"))).toBe(0);

    await run(withdrawNotice, manager, { associationId, noticeId, reason: "The pool contractor withdrew." });
    expect((await ownerMeetingDocuments(database, associationId, R))[0]!.withdrawn).toBe(true);
    expect(await shownOn(new Date("2026-12-15T15:00:00Z"))).toBe(0);
  });
});

describe("the Bid Request agenda item (D-054, D-076)", () => {
  async function withBidRequests() {
    const { associationId, manager } = await association();
    const open = async (title: string) =>
      (
        await run(openBidRequest, manager, {
          associationId,
          title,
          scope: "Weekly service of all common areas.",
          bidDueOn: "2026-12-01",
          competitiveBidsRequired: "yes",
          scopeLines: ["Service"],
        })
      ).bidRequestId;
    const landscape = await open("Common-area landscape maintenance, 2027");
    const pool = await open("Pool resurfacing");
    await run(closeBidding, manager, {
      associationId,
      bidRequestId: pool,
      closedOn: "2026-11-16",
      authorisingDirector: "Avery Director",
    });
    const fountain = await open("Fountain pump replacement");
    await run(cancelBidRequest, manager, { associationId, bidRequestId: fountain, reason: "The pump was repaired." });
    const noticeId = await draft(associationId, manager);
    return { associationId, manager, noticeId, landscape, pool, fountain };
  }

  it("names an Open or Bidding closed Bid Request, with an editable default title", async () => {
    const { associationId, manager, noticeId, landscape, pool, fountain } = await withBidRequests();
    const { agendaItemId } = await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      title: "",
      kind: "bid_request",
      bidRequestId: landscape,
    });
    await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      title: "Select the pool resurfacing contractor",
      kind: "bid_request",
      bidRequestId: pool,
    });
    await expect(
      run(addAgendaItem, manager, { associationId, noticeId, title: "", kind: "bid_request", bidRequestId: fountain }),
    ).rejects.toThrow("“Fountain pump replacement” is Cancelled. A Bid Request item is for one that is Open or Bidding closed.");
    await expect(
      run(addAgendaItem, manager, { associationId, noticeId, title: "Again", kind: "bid_request", bidRequestId: landscape }),
    ).rejects.toThrow("is already on this agenda");
    await expect(run(addAgendaItem, manager, { associationId, noticeId, title: "x", kind: "bid_request" })).rejects.toThrow(
      "Choose the Bid Request this item is for.",
    );

    const notice = await getNotice(database, associationId, noticeId);
    expect(notice!.agenda.slice(1).map((item) => [item.title, item.bidRequest?.state])).toEqual([
      ["Consider Bids for Common-area landscape maintenance, 2027 and make a Selection", "open"],
      ["Select the pool resurfacing contractor", "bidding_closed"],
    ]);

    await run(editAgendaItem, manager, {
      associationId,
      noticeId,
      agendaItemId,
      title: "Landscape maintenance: consider Bids",
      kind: "bid_request",
      bidRequestId: landscape,
    });
    expect((await getNotice(database, associationId, noticeId))!.agenda[1]!.title).toBe("Landscape maintenance: consider Bids");
  });

  it("is flagged when its Bid Request is cancelled, and keeps naming it", async () => {
    const { associationId, manager, noticeId, landscape } = await withBidRequests();
    const { agendaItemId } = await run(addAgendaItem, manager, {
      associationId,
      noticeId,
      title: "",
      kind: "bid_request",
      bidRequestId: landscape,
    });
    await run(cancelBidRequest, manager, { associationId, bidRequestId: landscape, reason: "Rebid next year." });
    const item = (await getNotice(database, associationId, noticeId))!.agenda.find((entry) => entry.id === agendaItemId)!;
    expect(item.bidRequest).toMatchObject({ id: landscape, state: "cancelled" });
    // Its wording can still be edited without choosing another Bid Request.
    await run(editAgendaItem, manager, {
      associationId,
      noticeId,
      agendaItemId,
      title: "Landscape maintenance (Bid Request cancelled)",
      kind: "bid_request",
      bidRequestId: landscape,
    });
  });
});

describe("Members' Meeting items (D-080, § 720.306(1)(e))", () => {
  it("keeps the amendment item off a Board Meeting agenda", async () => {
    const { associationId, manager } = await association();
    const noticeId = await draft(associationId, manager);
    await expect(
      run(addAgendaItem, manager, {
        associationId,
        noticeId,
        title: "Amend the parking rules in the Declaration",
        kind: "governing_document_amendment",
        documents: [await document(associationId, "Full text of the amendment")],
      }),
    ).rejects.toThrow(/Members' Meeting/);
  });
});
