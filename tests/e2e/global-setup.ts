import { execFileSync } from "node:child_process";

import { createAssociation, editAssociationRecord, launchSite, takeSiteOffline } from "@/server/associations/commands";
import { FakeClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import { seedHeronReach } from "@/seed/heron-reach";
import { invitedManager, PASSWORD, STAFF } from "../integration/support";
import { NOT_LAUNCHED, OFFLINE, PINNED_R } from "./addresses";

/**
 * `supabase db reset` restarts the database container and can reconnect before
 * Postgres is ready ("Connection terminated unexpectedly"), so retry a few times.
 */
async function resetDatabase(attempts = 3) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      execFileSync("npx", ["supabase", "db", "reset", "--local"], { stdio: "inherit" });
      return;
    } catch (error) {
      if (attempt >= attempts) throw error;
      console.warn(`Database reset failed (attempt ${attempt} of ${attempts}); retrying.`);
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
  }
}

/** A fresh database holding Heron Reach, plus one Association that never launched and one taken offline. */
export default async function globalSetup() {
  await resetDatabase();

  const database = createDatabase("postgresql://postgres:postgres@127.0.0.1:54422/postgres");
  try {
    const clock = new FakeClock(PINNED_R);
    // Pat Alvarez signs in to the Owner Area with a known password (D-150).
    await seedHeronReach({ database, clock, resetMoment: PINNED_R, patAlvarezPassword: PASSWORD });

    clock.set(PINNED_R);
    const mailer = new MemoryTransport();
    const run = createCommandRunner({ database, clock, mailer });
    for (const subdomain of [NOT_LAUNCHED, OFFLINE]) {
      const { associationId } = await run(createAssociation, STAFF, {
        legalName: `${subdomain} Homeowners' Association, Inc.`,
        county: "Lee",
        subdomain,
        demo: false,
      });
      const MANAGER = await invitedManager({ run, mailer }, associationId);
      await run(editAssociationRecord, MANAGER, {
        associationId,
        changes: { displayName: `Hidden ${subdomain}`, firmName: "Hidden Firm", firmPhone: "(239) 555-0199" },
      });
      if (subdomain === OFFLINE) {
        await run(launchSite, MANAGER, { associationId, authorisingDirector: "A Director" });
        await run(takeSiteOffline, MANAGER, { associationId, authorisingDirector: "A Director", reason: "Testing" });
      }
    }
  } finally {
    await database.close();
  }
}
