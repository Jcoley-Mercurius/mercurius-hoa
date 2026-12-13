import { randomUUID } from "node:crypto";

import { createAssociation } from "@/server/associations/commands";
import type { Clock } from "@/server/clock/clock";
import { createCommandRunner, type Actor, type RunCommand } from "@/server/commands/command";
import type { Database } from "@/server/db/database";
import type { FileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import type { AcceptanceServices } from "@/server/people/accept";
import { createPeopleAuth } from "@/server/people/auth";
import { acceptManagerInvitation, inviteManager } from "@/server/people/invitations";
import { createThrottle } from "@/server/people/throttle";

export const STAFF: Actor = { kind: "staff", id: randomUUID(), name: "Test Staff" };

/** A subdomain no other test run has used. */
export function uniqueSubdomain(prefix = "test"): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

/** An address no other test run has used. */
export function uniqueEmail(prefix = "manager", domain = "test.invalid"): string {
  return `${prefix}-${randomUUID().slice(0, 8)}@${domain}`;
}

export const PASSWORD = "correct horse battery staple";

/**
 * Everything the People side needs, with e-mail kept in memory. Its logins use
 * the Workspace's cookies, or an Association site's for the Owner Area.
 */
export function testServices({
  database,
  clock,
  surface = "workspace",
}: {
  database: Database;
  clock: Clock;
  surface?: "workspace" | "site";
}) {
  const mailer = new MemoryTransport();
  const services: AcceptanceServices = {
    database,
    clock,
    auth: createPeopleAuth({ database, mailer, clock, surface }),
    throttle: createThrottle({ database, clock }),
    run: createCommandRunner({ database, clock, mailer }),
  };
  return { ...services, mailer };
}

export async function createTestAssociation(
  run: RunCommand,
  { demo = false, governingChapter }: { demo?: boolean; governingChapter?: "720" | "718" } = {},
) {
  const subdomain = uniqueSubdomain();
  const { associationId } = await run(createAssociation, STAFF, {
    legalName: governingChapter === "718" ? "Test Lakes Condominium Association, Inc." : "Test Lakes Homeowners' Association, Inc.",
    county: "Lee",
    subdomain,
    demo,
    governingChapter,
  });
  return { associationId, subdomain };
}

/** The token in the latest invitation link e-mailed to an address. */
export function invitationToken(mailer: MemoryTransport, email: string): string {
  const link = mailer.linksTo(email).find((url) => url.includes("/invitation/"));
  if (!link) throw new Error(`No invitation link was e-mailed to ${email}.`);
  return link.slice(link.lastIndexOf("/") + 1);
}

/**
 * A Manager of an Association, made the way real ones are: invited by staff and
 * accepted with a new login. Returns the Manager as a command actor.
 */
export async function invitedManager(
  { run, mailer }: { run: RunCommand; mailer: MemoryTransport },
  associationId: string,
  name = "Test Manager",
): Promise<Actor & { email: string }> {
  const email = uniqueEmail();
  await run(inviteManager, STAFF, { associationId, email });
  const id = randomUUID();
  await run(acceptManagerInvitation, { kind: "person", id, name }, {
    associationId,
    token: invitationToken(mailer, email),
    newLogin: { name, camLicenceNumber: "CAM 12345", password: PASSWORD },
  });
  return { kind: "manager", id, name, email };
}

/**
 * Uploads bytes the way the browser does: to a one-time address in quarantine.
 * Returns the upload id a command keeps it by.
 */
export async function upload(
  files: FileStore,
  associationId: string,
  bytes: Uint8Array,
  contentType = "application/octet-stream",
): Promise<string> {
  const { uploadId, url } = await files.beginUpload(associationId);
  const response = await fetch(url, { method: "PUT", headers: { "Content-Type": contentType }, body: new Uint8Array(bytes) });
  if (!response.ok) throw new Error(`The upload failed (${response.status}): ${await response.text()}`);
  return uploadId;
}
