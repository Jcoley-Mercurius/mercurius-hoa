/**
 * Runs the Heron Reach seed against a fresh database.
 *
 *   npm run db:reset && npm run seed
 *
 * R is now unless SEED_RESET_MOMENT gives an ISO time, as the tests do.
 *
 * To add a presenter's Manager login (D-150), set SEED_PRESENTER_NAME,
 * SEED_PRESENTER_EMAIL and SEED_PRESENTER_PASSWORD. They enrol an authenticator
 * app at their first sign-in.
 *
 * Pat Alvarez's Owner Area login (D-150) takes SEED_PAT_ALVAREZ_PASSWORD, at
 * least 12 characters. Without it Pat gets a password nobody knows.
 */
import { FakeClock } from "@/server/clock/clock";
import { createDatabase } from "@/server/db/database";
import { HERON_REACH_SUBDOMAIN, seedHeronReach, type Presenter } from "@/seed/heron-reach";
import { PAT_ALVAREZ_EMAIL } from "@/seed/heron-reach-roster";

const resetMoment = process.env.SEED_RESET_MOMENT ? new Date(process.env.SEED_RESET_MOMENT) : new Date();
if (Number.isNaN(resetMoment.getTime())) {
  throw new Error(`SEED_RESET_MOMENT "${process.env.SEED_RESET_MOMENT}" is not a time.`);
}

function presenterFromEnvironment(): Presenter | undefined {
  const { SEED_PRESENTER_NAME: name, SEED_PRESENTER_EMAIL: email, SEED_PRESENTER_PASSWORD: password } = process.env;
  if (!name && !email && !password) return undefined;
  if (!name || !email || !password) {
    throw new Error("Set all of SEED_PRESENTER_NAME, SEED_PRESENTER_EMAIL and SEED_PRESENTER_PASSWORD, or none.");
  }
  return { name, email, password };
}

const presenter = presenterFromEnvironment();
const database = createDatabase();
try {
  const patAlvarezPassword = process.env.SEED_PAT_ALVAREZ_PASSWORD || undefined;
  const { associationId } = await seedHeronReach({
    database,
    clock: new FakeClock(resetMoment),
    resetMoment,
    presenter,
    patAlvarezPassword,
  });
  console.log(`Seeded Heron Reach (${associationId}) at ${HERON_REACH_SUBDOMAIN}, R = ${resetMoment.toISOString()}.`);
  if (presenter) console.log(`Presenter login: ${presenter.email}.`);
  console.log(
    patAlvarezPassword
      ? `Owner Area login: ${PAT_ALVAREZ_EMAIL}, with SEED_PAT_ALVAREZ_PASSWORD.`
      : `Pat Alvarez (${PAT_ALVAREZ_EMAIL}) has a password nobody knows: set SEED_PAT_ALVAREZ_PASSWORD to sign in as Pat.`,
  );
} finally {
  await database.close();
}
