import "server-only";

import { cookies, headers } from "next/headers";

import { systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { getDatabase } from "@/server/db/database";
import { getFileStore } from "@/server/files/runtime";
import { defaultTransport } from "@/server/mail/transport";
import type { AcceptanceServices } from "./accept";
import { createPeopleAuth } from "./auth";
import type { Request } from "./sign-in";
import { createThrottle } from "./throttle";

/** The process-wide People services the Workspace's pages and actions use. */

const globalForPeople = globalThis as typeof globalThis & { __hoaPeople?: AcceptanceServices };

export function peopleServices(): AcceptanceServices {
  if (!globalForPeople.__hoaPeople) {
    const database = getDatabase();
    const clock = systemClock;
    const mailer = defaultTransport();
    globalForPeople.__hoaPeople = {
      database,
      clock,
      auth: createPeopleAuth({ database, mailer, clock }),
      throttle: createThrottle({ database, clock }),
      run: createCommandRunner({ database, clock, mailer, files: getFileStore() }),
    };
  }
  return globalForPeople.__hoaPeople;
}

/**
 * The current request's headers and where it comes from. On Vercel the edge
 * sets X-Forwarded-For to the client's address, overwriting anything sent.
 */
export async function currentRequest(): Promise<Request> {
  const incoming = await headers();
  const source =
    incoming.get("x-forwarded-for")?.split(",")[0]?.trim() || incoming.get("x-real-ip")?.trim() || "unknown";
  // The cookie store, not the raw header: after a server action signs someone
  // in, the page it re-renders must see the session cookie the action just set.
  const forwarded = new Headers(incoming);
  const jar = (await cookies()).getAll();
  if (jar.length > 0) forwarded.set("cookie", jar.map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join("; "));
  else forwarded.delete("cookie");
  return { headers: forwarded, source };
}
