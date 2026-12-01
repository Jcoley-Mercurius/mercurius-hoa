import { randomUUID } from "node:crypto";

import type { Actor } from "@/server/commands/command";

export const STAFF: Actor = { kind: "staff", id: randomUUID(), name: "Test Staff" };
export const MANAGER: Actor = { kind: "manager", id: randomUUID(), name: "Test Manager" };

/** A subdomain no other test run has used. */
export function uniqueSubdomain(prefix = "test"): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}
