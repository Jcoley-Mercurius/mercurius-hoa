import { randomBytes } from "node:crypto";

import { sql } from "kysely";

import { subdomainProblem } from "@/lib/routing/address";
import { seedHeronReach } from "@/seed/heron-reach";
import { FakeClock, type Clock } from "@/server/clock/clock";
import { CommandRefused, type Actor } from "@/server/commands/command";
import type { Database } from "@/server/db/database";
import type { FileStore } from "@/server/files/file-store";
import type { MailTransport } from "@/server/mail/transport";
import { isFictionalAddress, normaliseEmail } from "@/server/people/addresses";
import {
  deliverFromConsole,
  inviteManagerFromConsole,
  subdomainHeld,
} from "@/server/staff-console/associations";
import { isPostgresError, type StaffConsoleDatabase } from "@/server/staff-console/database";
import type { SignedInStaff } from "@/server/staff-console/services";

/**
 * Resetting a demo (D-122, D-150, D-157). A reset seeds a fresh demo from Heron
 * Reach with R as now, on a temporary subdomain. Then one transaction archives
 * the old demo, read-only and listed only in the Staff Console, and moves its
 * subdomain and every Manager who can sign in to the fresh one. Nothing is
 * deleted. Mercurius Staff may reset any demo, logged as Mercurius activity; a
 * Manager of the demo may reset it from the Workspace, logged as their action.
 *
 * The seed runs the app's own commands as its fictional actors, as it does in
 * every environment (D-148). It writes only the seed's content and reads
 * nothing of any Association back, so running it for a Staff Console request
 * shows staff nothing beyond the setup facts (D-121).
 */

export const RESET_DEMO = "association.reset_demo";
export const SET_UP_DEMO = "association.set_up_demo";

/** What a reset runs on: the app's role for the seed's commands, a clock and the file store. */
export interface DemoSeedServices {
  database: Database;
  clock: Clock;
  files: FileStore;
}

/** A Manager of the demo resets it from the Workspace. */
export async function resetDemoAsManager(
  services: DemoSeedServices,
  manager: Actor,
  associationId: string,
): Promise<{ associationId: string }> {
  if (manager.kind !== "manager") throw new CommandRefused(RESET_DEMO, "Only a Manager resets a demo from the Workspace.");
  const facts = await services.database.inAssociation(associationId, async (tx) => {
    const { rows } = await sql<{ demo: boolean; readOnly: boolean; manages: boolean }>`
      select a.demo, public.association_read_only(a.id) as "readOnly",
        exists (
          select 1 from public.current_manager_role r
          where r.association_id = a.id and r.person_id = ${manager.id}::uuid
        ) as manages
      from public.association a
      where a.id = ${associationId}::uuid
    `.execute(tx);
    return rows[0];
  });
  if (facts && !facts.manages) throw new CommandRefused(RESET_DEMO, `${manager.name} is not a Manager of this demo.`);
  refuseUnlessResettable(facts);

  return seedThenSwap(services, manager, (newId, now) =>
    services.database.inAssociation(associationId, (tx) =>
      sql`select public.reset_demo(${manager.id}::uuid, ${now}, ${newId}::uuid)`.execute(tx),
    ),
  );
}

/** Mercurius Staff reset a demo from the Staff Console, logged as Mercurius activity. */
export async function resetDemoFromConsole(
  services: DemoSeedServices & { staffDatabase: StaffConsoleDatabase },
  staff: SignedInStaff,
  associationId: string,
): Promise<{ associationId: string }> {
  const facts = await services.staffDatabase.transaction((tx) =>
    tx
      .selectFrom("staffConsole.associationSetup")
      .select(["demo", "leftAt", "archivedAt"])
      .where("id", "=", associationId)
      .executeTakeFirst(),
  );
  refuseUnlessResettable(facts && { demo: facts.demo === true, readOnly: facts.leftAt !== null || facts.archivedAt !== null });

  const actor: Actor = { kind: "staff", id: staff.id, name: staff.name };
  return seedThenSwap(services, actor, (newId, now) =>
    services.staffDatabase.transaction((tx) =>
      sql`select staff_console.reset_demo(${staff.id}::uuid, ${now}, ${associationId}::uuid, ${newId}::uuid)`.execute(tx),
    ),
  );
}

function refuseUnlessResettable(facts: { demo: boolean; readOnly: boolean } | undefined) {
  if (!facts) throw new CommandRefused(RESET_DEMO, "There is no such Association.");
  if (!facts.demo) throw new CommandRefused(RESET_DEMO, "Only a demo Association can be reset. This one is real.");
  if (facts.readOnly) {
    throw new CommandRefused(RESET_DEMO, "This demo's records are read-only: it has already been reset, or it has left.");
  }
}

/**
 * Seeds the fresh demo on a temporary subdomain, then swaps it in. A seed that
 * fails, or whose swap is refused because another reset finished first, is
 * archived as unfinished so it serves nothing.
 */
async function seedThenSwap(
  services: DemoSeedServices,
  actor: Actor,
  swap: (newAssociationId: string, now: Date) => Promise<unknown>,
): Promise<{ associationId: string }> {
  const { associationId } = await seedOrArchive(services, actor, `reset-${randomBytes(8).toString("hex")}`);
  try {
    await swap(associationId, services.clock.now());
  } catch (error) {
    await archiveUnfinished(services, actor, associationId);
    if (isPostgresError(error, "23514") || isPostgresError(error, "P0002") || isPostgresError(error, "42501")) {
      throw new CommandRefused(RESET_DEMO, `The demo wasn't reset: ${error.message}.`);
    }
    throw error;
  }
  return { associationId };
}

/** Runs the Heron Reach seed with R as now; if it fails partway, archives what it made. */
async function seedOrArchive(services: DemoSeedServices, actor: Actor, subdomain: string): Promise<{ associationId: string }> {
  const resetMoment = services.clock.now();
  let made: string | null = null;
  try {
    const { associationId } = await seedHeronReach({
      database: services.database,
      clock: new FakeClock(resetMoment),
      resetMoment,
      subdomain,
      files: services.files,
      onCreated: (associationId) => {
        made = associationId;
      },
    });
    return { associationId };
  } catch (error) {
    if (made) await archiveUnfinished(services, actor, made);
    throw error;
  }
}

async function archiveUnfinished(services: DemoSeedServices, actor: Actor, associationId: string) {
  try {
    await services.database.inAssociation(associationId, (tx) =>
      sql`
        select public.archive_unfinished_demo(
          ${services.clock.now()}, ${associationId}::uuid, ${actor.kind}, ${actor.id}::uuid, ${actor.name}
        )
      `.execute(tx),
    );
  } catch (error) {
    // The failure that brought us here is the one to report.
    console.error(`Couldn't archive the unfinished demo ${associationId}:`, error);
  }
}

// ---------------------------------------------------------------------------
// A further demo for a prospect (D-150)
// ---------------------------------------------------------------------------

export interface NewDemo {
  subdomain: string;
  /** The presenter who manages it: a Mercurius address may manage a demo (D-150). */
  managerEmail: string;
}

export type NewDemoProblems = Partial<Record<keyof NewDemo, string>>;

export function checkNewDemo(input: NewDemo): NewDemoProblems {
  const problems: NewDemoProblems = {};
  const subdomain = input.subdomain.trim().toLowerCase();
  const problem = subdomainProblem(subdomain);
  if (!subdomain) problems.subdomain = "Enter the demo's Mercurius subdomain.";
  else if (problem === "malformed") {
    problems.subdomain = "Use only lower-case letters, digits and inner hyphens, up to 63 characters.";
  } else if (problem === "reserved") problems.subdomain = `"${subdomain}" is reserved.`;
  else if (subdomain.startsWith("reset-") || subdomain.startsWith("archived-")) {
    problems.subdomain = `Subdomains starting "reset-" or "archived-" are kept for demo resets.`;
  }

  const email = normaliseEmail(input.managerEmail);
  if (!email) problems.managerEmail = "Enter the presenter's e-mail address.";
  else if (isFictionalAddress(email)) problems.managerEmail = "Enter a real person's address, not one at example.com.";
  return problems;
}

/**
 * Mercurius Staff set up a further demo from the seed at its own subdomain, and
 * invite its presenter as its Manager with the usual invitation (D-150).
 */
export async function setUpDemoFromConsole(
  services: DemoSeedServices & { staffDatabase: StaffConsoleDatabase; mailer: MailTransport },
  staff: SignedInStaff,
  input: NewDemo,
): Promise<{ associationId: string }> {
  const problems = Object.values(checkNewDemo(input));
  if (problems.length > 0) throw new CommandRefused(SET_UP_DEMO, problems.join(" "));
  const subdomain = input.subdomain.trim().toLowerCase();
  const email = normaliseEmail(input.managerEmail)!;
  const actor: Actor = { kind: "staff", id: staff.id, name: staff.name };

  if (await services.staffDatabase.transaction((tx) => subdomainHeld(tx, subdomain))) {
    throw new CommandRefused(SET_UP_DEMO, `The subdomain "${subdomain}" is already in use.`);
  }
  let associationId: string;
  try {
    ({ associationId } = await seedOrArchive(services, actor, subdomain));
  } catch (error) {
    if (error instanceof CommandRefused && /already in use/.test(error.message)) {
      throw new CommandRefused(SET_UP_DEMO, error.message);
    }
    throw error;
  }

  try {
    const { pending } = await services.staffDatabase.transaction((tx) =>
      inviteManagerFromConsole(tx, { staffId: staff.id, now: services.clock.now(), associationId, email }),
    );
    await deliverFromConsole({ database: services.staffDatabase, clock: services.clock, mailer: services.mailer }, pending);
  } catch (error) {
    await archiveUnfinished(services, actor, associationId);
    if (error instanceof CommandRefused) throw new CommandRefused(SET_UP_DEMO, error.message);
    throw error;
  }
  return { associationId };
}

// ---------------------------------------------------------------------------
// Following a reset
// ---------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The demo that now stands for an archived one, following one reset after
 * another; null if the Association isn't an archived demo or nothing replaced
 * it. A Manager's old link to a reset demo then takes them to the fresh copy.
 */
export async function currentReplacement(database: Database, associationId: string): Promise<string | null> {
  let current = associationId;
  // Each reset archives one copy, so the chain is as long as the demo's resets.
  for (let step = 0; step < 1000 && UUID.test(current); step++) {
    const replacedBy = await database.inAssociation(current, async (tx) => {
      const row = await tx
        .selectFrom("demoArchive")
        .select("replacedBy")
        .where("associationId", "=", current)
        .executeTakeFirst();
      return row?.replacedBy ?? null;
    });
    if (!replacedBy) break;
    current = replacedBy;
  }
  return current === associationId ? null : current;
}
