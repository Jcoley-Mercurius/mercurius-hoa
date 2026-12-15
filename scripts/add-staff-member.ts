/**
 * Makes the first Mercurius Staff login for the Staff Console (D-126, D-247).
 * Every later staff member is invited from the Staff Console's Staff page by a
 * colleague, who can remove them there too; use this only when no staff member
 * can sign in yet.
 *
 *   STAFF_NAME="Sam Rivera" STAFF_EMAIL=sam@mercuriusmarketplace.com \
 *   STAFF_PASSWORD='…' npm run staff:add
 *
 * Runs as the database owner, against DATABASE_URL. It refuses once any staff
 * member can sign in. The address must be a personal one at a Mercurius domain:
 * never a shared mailbox such as help@ (D-292). The new staff member sets up an authenticator app at their
 * first sign-in on the Staff Console; if they lose it, another staff member
 * resets it there.
 */
import { addStaffLogin } from "@/server/staff-console/logins";

const { STAFF_NAME: name, STAFF_EMAIL: email, STAFF_PASSWORD: password } = process.env;
if (!name || !email || !password) {
  console.error("Set STAFF_NAME, STAFF_EMAIL and STAFF_PASSWORD.");
  process.exit(1);
}
const id = await addStaffLogin({ name, email, password }, { onlyFirst: true });
console.log(`Made a staff login for ${email} (${id}). They set up an authenticator app at their first sign-in.`);
