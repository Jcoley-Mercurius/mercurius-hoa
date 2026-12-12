import type { Clock } from "@/server/clock/clock";
import { defaultDomainHosting, type DomainHosting } from "@/server/domains/hosting";
import { createFileStore, type FileStore } from "@/server/files/file-store";
import type { MailTransport } from "@/server/mail/transport";
import { isMercuriusAddress } from "@/server/people/addresses";
import {
  requestPasswordResetLink,
  signedInPerson,
  signInWithPassword,
  type LoginServices,
  type Request,
  type ResetRequestResult,
  type SignedInPerson,
  type SignInResult,
} from "@/server/people/sign-in";
import { createThrottle } from "@/server/people/throttle";
import { createStaffAuth } from "./auth";
import type { StaffConsoleDatabase } from "./database";

/**
 * What the Staff Console runs on: the Staff login instance, its throttle, the
 * Staff Console's database role, the clock, the mail transport and the hosting
 * that serves own domains, and the file store for a change of Management Firm's
 * written instruction. Nothing here reaches the Workspace's role (D-121).
 */
export interface StaffServices extends LoginServices {
  database: StaffConsoleDatabase;
  clock: Clock;
  mailer: MailTransport;
  hosting: DomainHosting;
  files: FileStore;
}

export function createStaffServices({
  database,
  clock,
  mailer,
  hosting = defaultDomainHosting(),
  files = createFileStore(),
  connectionString,
}: {
  database: StaffConsoleDatabase;
  clock: Clock;
  mailer: MailTransport;
  hosting?: DomainHosting;
  files?: FileStore;
  connectionString?: string;
}): StaffServices {
  return {
    database,
    clock,
    mailer,
    hosting,
    files,
    auth: createStaffAuth({ database, clock, mailer, connectionString }),
    // Staff attempts are kept in staff.attempt, through the Staff Console's own role.
    throttle: createThrottle({
      database: { outsideAssociation: (work) => database.transaction(work) },
      clock,
      table: "staff.attempt",
    }),
  };
}

/** A staff member as the Staff Console and its audit entries name them. */
export type SignedInStaff = SignedInPerson;

/**
 * Signs a staff member in on the Staff Console. An address outside the Mercurius
 * domains is answered as a wrong password (D-126); the instance's session hook
 * refuses it again, and refuses a fictional actor such as Morgan Reyes (D-152).
 */
export function signInStaff(
  services: StaffServices,
  request: Request,
  input: { email: string; password: string },
): Promise<SignInResult> {
  return signInWithPassword(services, request, input, async (email) => !isMercuriusAddress(email));
}

/**
 * Asks for a password-reset link for a staff login (D-246). An address outside
 * the Mercurius domains is sent nothing, and the instance sends nothing to an
 * unknown address or a fictional actor; the answer is the same for all of them.
 * Every request counts against staff.attempt, as staff sign-ins do.
 */
export function requestStaffPasswordReset(
  services: StaffServices,
  request: Request,
  input: { email: string },
): Promise<ResetRequestResult> {
  return requestPasswordResetLink(services, request, input, async (email) => !isMercuriusAddress(email));
}

/** The staff member signed in on this request, if any. */
export async function signedInStaff(services: StaffServices, headers: Headers): Promise<SignedInStaff | null> {
  const staff = await signedInPerson(services, headers);
  if (!staff || !isMercuriusAddress(staff.email)) return null;
  return staff;
}
