/**
 * Makes a Mercurius Staff login for the Staff Console (D-126).
 *
 *   STAFF_NAME="Sam Rivera" STAFF_EMAIL=sam@mercuriusmarketplace.com \
 *   STAFF_PASSWORD='…' npm run staff:add
 *
 * Runs as the database owner, against DATABASE_URL. The address must be at a
 * Mercurius domain. The new staff member sets up an authenticator app at their
 * first sign-in on the Staff Console; if they lose it, another staff member
 * resets it there.
 */
import { addStaffLogin } from "@/server/staff-console/logins";

const { STAFF_NAME: name, STAFF_EMAIL: email, STAFF_PASSWORD: password } = process.env;
if (!name || !email || !password) {
  console.error("Set STAFF_NAME, STAFF_EMAIL and STAFF_PASSWORD.");
  process.exit(1);
}
const id = await addStaffLogin({ name, email, password });
console.log(`Made a staff login for ${email} (${id}). They set up an authenticator app at their first sign-in.`);
