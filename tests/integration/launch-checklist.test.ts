import { afterAll, describe, expect, it } from "vitest";

import { addAssociationDocument, confirmNoneAsOf } from "@/server/association-documents/commands";
import { listAssociationDocuments } from "@/server/association-documents/queries";
import { editAssociationRecord, launchSite, takeSiteOffline, tickLaunchContracts } from "@/server/associations/commands";
import { getLaunchChecklist } from "@/server/associations/launch-checklist";
import { getAssociationRecord, listAuditEntries } from "@/server/associations/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { createNotice, publishNotice } from "@/server/notices/commands";
import { loadPublicSite } from "@/server/site/public-site";
import { fictionalPdf } from "@/seed/pdf";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 33: launching and taking the site offline (D-071, D-099, D-138,
 * D-147). Only the homepage fields stop a launch; the rest of the launch
 * checklist shows the gaps and never blocks. Taking the site offline needs a
 * reason and a typed director, and Publish is refused while it is offline.
 */

const database = createDatabase();
// Wednesday 2 December 2026, 10:00 am EST.
const NOW = new Date("2026-12-02T15:00:00Z");
const clock = new FakeClock(NOW);
const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

const HOMEPAGE = { displayName: "Test Lakes", firmName: "Lakeside Management", firmPhone: "(239) 555-0199" };

/** The (4)(b)1 sections on the launch checklist: the D-094 checklist without the (4)(c) retention rules. */
const LAUNCH_SECTIONS = [
  "articles",
  "bylaws",
  "declaration",
  "rules",
  "budgets",
  "financial_reports",
  "insurance",
  "director_certifications",
  "director_officer_contracts",
  "conflict_documents",
];

async function association({ homepage = true } = {}) {
  clock.set(NOW);
  const { associationId, subdomain } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Whitfield");
  if (homepage) await run(editAssociationRecord, manager, { associationId, changes: HOMEPAGE });
  const checklist = async () => (await getLaunchChecklist(database, associationId, clock.now()))!;
  return { associationId, subdomain, manager, checklist };
}

const refusal = (work: Promise<unknown>) =>
  work.then(
    () => {
      throw new Error("expected a refusal");
    },
    (error: unknown) => {
      if (!(error instanceof CommandRefused)) throw error;
      return error.message;
    },
  );

describe("the launch checklist", () => {
  it("shows every gap before anything is done, the homepage among them", async () => {
    const { checklist } = await association({ homepage: false });
    const list = await checklist();
    expect(list).toMatchObject({
      siteStatus: "not_launched",
      homepageMissing: ["the name on the website", "the Management Firm's name", "a Management Firm telephone or e-mail"],
      contracts: { entered: 0, ticked: null },
      previousWebsite: null,
    });
    expect(list.sections.map((line) => line.section)).toEqual(LAUNCH_SECTIONS);
    const open = list.sections.filter((line) => line.status.kind === "missing" || line.status.kind === "out_of_date");
    expect(list.gaps).toBe(3 + open.length + 1);
  });

  it("counts a document uploaded and waiting to be published as ready, and None as of as covered", async () => {
    const { associationId, manager, checklist } = await association();
    const articles = fictionalPdf({ title: "Articles of Incorporation", paragraphs: ["Article I. Name."] });
    await run(addAssociationDocument, manager, {
      associationId,
      section: "articles",
      title: "Articles of Incorporation",
      documentDate: "2004-03-15",
      postedCopy: { uploadId: await upload(files, associationId, articles, "application/pdf"), fileName: "articles.pdf" },
    });
    await run(confirmNoneAsOf, manager, { associationId, section: "conflict_documents" });

    const lines = new Map((await checklist()).sections.map((line) => [line.section, line.status]));
    expect(lines.get("articles")).toEqual({ kind: "posted" });
    expect(lines.get("conflict_documents")).toEqual({ kind: "none_as_of", date: "2026-12-02", answer: "none_as_of", reason: null });
    expect(lines.get("bylaws")).toEqual({ kind: "missing" });

    // The documents page's own checklist is about the Owner Area now: nothing is posted yet.
    const { checklist: now } = await listAssociationDocuments(database, associationId, clock.now());
    expect(now.find((line) => line.section === "articles")?.status).toEqual({ kind: "missing" });
  });

  it("has the Manager tick the contracts line once, before or after launch, logged", async () => {
    const { associationId, manager, checklist } = await association();
    const before = (await checklist()).gaps;
    await run(tickLaunchContracts, manager, { associationId });

    const list = await checklist();
    expect(list.contracts.ticked).toEqual({ recordedAt: NOW, recordedByName: "Dana Whitfield" });
    expect(list.gaps).toBe(before - 1);
    expect(await refusal(run(tickLaunchContracts, manager, { associationId }))).toBe(
      "Dana Whitfield already ticked that the current contracts are entered.",
    );
    expect((await listAuditEntries(database, associationId)).at(-1)).toMatchObject({
      command: "association.tick_launch_contracts",
      actor: { name: "Dana Whitfield" },
    });

    // L1 stays tickable after launch (D-139).
    const later = await association();
    await run(launchSite, later.manager, { associationId: later.associationId, authorisingDirector: "Ruth Alvarez" });
    await run(tickLaunchContracts, later.manager, { associationId: later.associationId });
    expect((await later.checklist()).contracts.ticked).not.toBeNull();
  });
});

describe("launch", () => {
  it("goes ahead with an incomplete checklist once the homepage is filled", async () => {
    const { associationId, subdomain, manager, checklist } = await association();
    expect((await checklist()).gaps).toBeGreaterThan(0);

    await run(launchSite, manager, {
      associationId,
      authorisingDirector: "Ruth Alvarez",
      previousWebsite: { kind: "address", address: "www.testlakes.example.com" },
    });
    expect(await loadPublicSite(database, subdomain)).not.toBeNull();
    expect(await checklist()).toMatchObject({ siteStatus: "live", previousWebsite: "www.testlakes.example.com" });
    expect((await listAuditEntries(database, associationId)).at(-1)).toMatchObject({
      command: "association.launch",
      detail: { authorisingDirector: "Ruth Alvarez", previousWebsite: "www.testlakes.example.com" },
    });
  });

  it("is refused while a homepage field is empty, and needs a director and a stated previous address", async () => {
    const { associationId, manager } = await association({ homepage: false });
    await run(editAssociationRecord, manager, { associationId, changes: { displayName: "Test Lakes", firmName: "Lakeside" } });
    expect(await refusal(run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez" }))).toBe(
      "Fill in the homepage first: a Management Firm telephone or e-mail.",
    );

    await run(editAssociationRecord, manager, { associationId, changes: { firmEmail: "office@lakeside.example.com" } });
    expect(await refusal(run(launchSite, manager, { associationId, authorisingDirector: "  " }))).toMatch(/authorising director/);
    expect(
      await refusal(
        run(launchSite, manager, {
          associationId,
          authorisingDirector: "Ruth Alvarez",
          previousWebsite: { kind: "address", address: " " },
        }),
      ),
    ).toMatch(/previous website's address/);
    expect((await getAssociationRecord(database, associationId))?.siteStatus).toBe("not_launched");
  });
});

describe("taking the site offline", () => {
  it("needs a reason and a director, then serves nothing and refuses Publish until a fresh launch", async () => {
    const { associationId, subdomain, manager, checklist } = await association();
    await run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez", previousWebsite: { kind: "none" } });

    expect(
      await refusal(run(takeSiteOffline, manager, { associationId, authorisingDirector: "Ruth Alvarez", reason: " " })),
    ).toMatch(/reason/);
    expect(
      await refusal(run(takeSiteOffline, manager, { associationId, authorisingDirector: "", reason: "A wrong document" })),
    ).toMatch(/authorising director/);

    await run(takeSiteOffline, manager, { associationId, authorisingDirector: "Ruth Alvarez", reason: "A wrong document" });
    expect(await loadPublicSite(database, subdomain)).toBeNull();
    expect((await listAuditEntries(database, associationId)).at(-1)).toMatchObject({
      command: "association.take_offline",
      detail: { authorisingDirector: "Ruth Alvarez", reason: "A wrong document" },
    });

    const { noticeId } = await run(createNotice, manager, {
      associationId,
      meetingType: "board_meeting",
      details: { meetingDate: "2026-12-20", startTime: "18:30", place: "Clubhouse", authorisingDirector: "Ruth Alvarez" },
    });
    expect(await refusal(run(publishNotice, manager, { associationId, noticeId, acknowledgeLate: true }))).toBe(
      "The Public Site is offline, so nothing can be published.",
    );

    // The checklist heads the Workspace again, and bringing the site back is a fresh launch.
    expect((await checklist()).siteStatus).toBe("offline");
    await run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez", previousWebsite: { kind: "none" } });
    expect(await loadPublicSite(database, subdomain)).not.toBeNull();
  });
});
