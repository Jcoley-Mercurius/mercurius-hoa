import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

import { CONDOMINIUM_REDACTION_CHECKLIST } from "@/lib/association-documents";
import { addAssociationDocument, publishToOwnerArea } from "@/server/association-documents/commands";
import { createAssociation, editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listBidRequests } from "@/server/bid-requests/queries";
import { produceBoardPacket } from "@/server/board-packets/commands";
import { createShareLink } from "@/server/board-packets/sending";
import { addDays, localDate } from "@/server/clock/calendar";
import { FakeClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { addAgendaItem, createNotice, publishNotice, type AgendaItemDetails } from "@/server/notices/commands";
import { listNotices } from "@/server/notices/queries";
import { acceptOwnerInvitation, inviteOwner, viewOwnerInvitation } from "@/server/owner-area/invitations";
import { chromiumRenderer } from "@/server/pdf/renderer";
import { inviteManager } from "@/server/people/invitations";
import { applyRosterUpload } from "@/server/roster/commands";
import { getRoster } from "@/server/roster/queries";
import { ROSTER_TEMPLATE } from "@/server/roster/roster-csv";
import { addStaffLogin } from "@/server/staff-console/logins";
import { seedHeronReach } from "@/seed/heron-reach";
import { fictionalPdf } from "@/seed/pdf";
import { E2E_PORT } from "../e2e/addresses";
import { invitationToken, invitedManager, PASSWORD, STAFF, upload } from "../integration/support";
import { readPlan } from "./artifact";
import { MANAGER_EMAIL, OWNER_718_EMAIL, STAFF_EMAIL, type World } from "./people";
import { MANGROVE_KEY } from "./screens";

/**
 * The records both sides' pictures show, made in an empty local database by the
 * commands of the checkout this runs in: the Heron Reach demo as its seed
 * leaves it, with its next Notice published and a Board Packet made, and a
 * Chapter 718 Association. Every date hangs off the plan's moment, so the two
 * sides show the same ones. Everything here is fictional.
 *
 *   tsx tests/pictures/world.ts <pictures folder> <file to write>
 */

// Links made here point at the test server.
process.env.HOA_PORT = String(E2E_PORT);

const [folder, output] = process.argv.slice(2);
if (!folder || !output) throw new Error("Give the pictures folder and the file to write.");

const EASTERN = "America/New_York";
const DIRECTOR = "Ruth Alvarez";
const moment = new Date(readPlan(folder).moment);
const day = (days: number) => localDate(addDays(moment, days, EASTERN), EASTERN);

const database = createDatabase();
const clock = new FakeClock(moment);
const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock, mailer, files });
const world: World = { places: {}, problems: [] };

/** Makes one part of it. A part that fails costs only the pictures that need it. */
async function make(part: string, work: () => Promise<Record<string, string>>) {
  try {
    Object.assign(world.places, await work());
  } catch (error) {
    console.error(error);
    world.problems.push(`${part}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Invites the Manager the pictures sign in as. */
async function managersInvitation(associationId: string, email = MANAGER_EMAIL) {
  await run(inviteManager, STAFF, { associationId, email });
  return invitationToken(mailer, email);
}

async function heronReach() {
  const { associationId } = await seedHeronReach({ database, clock, resetMoment: moment, patAlvarezPassword: PASSWORD });
  clock.set(moment);
  world.places.heronReach = associationId;
  world.places.heronReachInvitation = await managersInvitation(associationId);

  const bidRequest = (await listBidRequests(database, associationId)).find(({ state }) => state === "open");
  if (bidRequest) world.places.bidRequest = bidRequest.id;

  const draft = (await listNotices(database, associationId)).find((notice) => !notice.published);
  if (!draft) throw new Error("the demo seed has no draft Notice");
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Manager");
  await run(publishNotice, manager, { associationId, noticeId: draft.id });
  world.places.notice = draft.id;
  const { boardPacketVersionId } = await run(produceBoardPacket(chromiumRenderer()), manager, { associationId, noticeId: draft.id });
  const { url } = await run(createShareLink, manager, { associationId, boardPacketVersionId, expiry: "seven_days_after" });
  return { shareLink: url.slice(url.lastIndexOf("/") + 1) };
}

async function mangroveKey() {
  const { associationId } = await run(createAssociation, STAFF, {
    legalName: "Mangrove Key Condominium Association, Inc.",
    county: "Lee",
    subdomain: MANGROVE_KEY,
    demo: false,
    governingChapter: "718",
  });
  world.places.mangroveKey = associationId;
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Manager");
  await run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Mangrove Key", firmName: "Lakeside Management", firmPhone: "(239) 555-0199", declaredParcelCount: 48 },
  });
  const unit = (number: number, owner: string) =>
    [`99-47-24-02-00000.${number}`, `1 Mangrove Way, Unit ${number}`, owner, `1 Mangrove Way, Unit ${number}`, ...Array(6).fill("")]
      .map((cell) => `"${cell}"`)
      .join(",");
  const csv = [ROSTER_TEMPLATE.trim(), unit(101, "Ada Lovelace"), unit(102, "Grace Hopper")].join("\r\n");
  await run(applyRosterUpload, manager, { associationId, csv });
  await run(launchSite, manager, { associationId, authorisingDirector: DIRECTOR });
  world.places.mangroveKeyInvitation = await managersInvitation(associationId);
  world.places.managerInvitation = await managersInvitation(associationId, "new.manager@test.invalid");

  const owners = (await getRoster(database, associationId)).owners;
  const invite = async (name: string, email: string) => {
    const person = { ownerId: owners.find((owner) => owner.name === name)!.id };
    return (await run(inviteOwner, manager, { associationId, person, email })).token;
  };
  world.places.ownerInvitation = await invite("Grace Hopper", "grace.hopper@test.invalid");
  const token = await invite("Ada Lovelace", OWNER_718_EMAIL);
  const { statement } = (await viewOwnerInvitation(database, associationId, token, clock.now()))!;
  await run(acceptOwnerInvitation, { kind: "person", id: randomUUID(), name: "Ada Lovelace" }, {
    associationId,
    token,
    statement,
    newLogin: { kind: "password", password: PASSWORD },
  });

  const bylaws = fictionalPdf({ title: "Bylaws of Mangrove Key", paragraphs: ["Fictional: made for a test."] });
  const { documentId } = await run(addAssociationDocument, manager, {
    associationId,
    section: "bylaws",
    title: "Bylaws of Mangrove Key",
    documentDate: "2004-03-15",
    postedCopy: { uploadId: await upload(files, associationId, bylaws, "application/pdf"), fileName: "bylaws.pdf" },
  });
  await run(publishToOwnerArea, manager, {
    associationId,
    record: { type: "association_document", documentId },
    authorisingDirector: DIRECTOR,
    redactionConfirmed: CONDOMINIUM_REDACTION_CHECKLIST,
  });

  const meeting = async (days: number, item: AgendaItemDetails) => {
    const { noticeId } = await run(createNotice, manager, {
      associationId,
      meetingType: "board_meeting",
      details: {
        meetingKind: "regular",
        meetingDate: day(days),
        startTime: "19:00",
        place: "Clubhouse, 1 Mangrove Way",
        authorisingDirector: DIRECTOR,
      },
    });
    await run(addAgendaItem, manager, { associationId, noticeId, ...item });
    return noticeId;
  };
  const noticeId = await meeting(30, {
    title: "Garage repair",
    assessment: "special",
    assessmentNature: "$1,250 per unit to repair the garage",
  });
  await run(publishNotice, manager, { associationId, noticeId });
  return { draftNotice: await meeting(45, { title: "Pool hours" }) };
}

try {
  await make("Heron Reach", heronReach);
  clock.set(moment);
  await make("Mangrove Key", mangroveKey);
  await make("The staff login", async () => {
    await addStaffLogin({ name: "Avery Staff", email: STAFF_EMAIL, password: PASSWORD }, { now: moment });
    return {};
  });
} finally {
  writeFileSync(output, JSON.stringify(world));
  await database.close();
}
