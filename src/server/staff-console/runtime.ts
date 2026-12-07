import "server-only";

import { systemClock } from "@/server/clock/clock";
import { defaultTransport } from "@/server/mail/transport";
import { getStaffConsoleDatabase } from "./database";
import { createStaffServices, type StaffServices } from "./services";

/** The process-wide services the Staff Console's pages and actions use. */

const globalForStaff = globalThis as typeof globalThis & { __hoaStaffServices?: StaffServices };

export function staffServices(): StaffServices {
  globalForStaff.__hoaStaffServices ??= createStaffServices({
    database: getStaffConsoleDatabase(),
    clock: systemClock,
    mailer: defaultTransport(),
  });
  return globalForStaff.__hoaStaffServices;
}
