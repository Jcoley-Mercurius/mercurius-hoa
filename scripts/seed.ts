/**
 * Runs the Heron Reach seed against a fresh database.
 *
 *   npm run db:reset && npm run seed
 *
 * R is now unless SEED_RESET_MOMENT gives an ISO time, as the tests do.
 */
import { FakeClock } from "@/server/clock/clock";
import { createDatabase } from "@/server/db/database";
import { HERON_REACH_SUBDOMAIN, seedHeronReach } from "@/seed/heron-reach";

const resetMoment = process.env.SEED_RESET_MOMENT ? new Date(process.env.SEED_RESET_MOMENT) : new Date();
if (Number.isNaN(resetMoment.getTime())) {
  throw new Error(`SEED_RESET_MOMENT "${process.env.SEED_RESET_MOMENT}" is not a time.`);
}

const database = createDatabase();
try {
  const { associationId } = await seedHeronReach({ database, clock: new FakeClock(resetMoment), resetMoment });
  console.log(`Seeded Heron Reach (${associationId}) at ${HERON_REACH_SUBDOMAIN}, R = ${resetMoment.toISOString()}.`);
} finally {
  await database.close();
}
