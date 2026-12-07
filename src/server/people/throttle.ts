import { createHash } from "node:crypto";

import type { Clock } from "@/server/clock/clock";
import type { Database } from "@/server/db/database";

/**
 * Sign-in, second factors, password resets and invitation acceptance slow down
 * after repeated failures from the same place. They never lock a login (D-126):
 * once the wait has passed, the right password works again, and from anywhere
 * else it works at once.
 */

/** Failures allowed before any wait. */
export const FREE_FAILURES = 5;
/** The wait after the first failure beyond the free ones; it doubles with each further failure. */
export const FIRST_WAIT_SECONDS = 15;
/** The longest wait ever asked for. */
export const LONGEST_WAIT_SECONDS = 5 * 60;
/** Failures older than this, or before a success, no longer count. */
export const FAILURE_MEMORY_MS = 60 * 60 * 1000;

/**
 * Seconds to wait before the next attempt, given the failures that still count,
 * newest first. Zero means go ahead.
 */
export function secondsToWait(failures: readonly Date[], now: Date): number {
  const beyondFree = failures.length - FREE_FAILURES;
  const latest = failures[0];
  if (beyondFree < 0 || !latest) return 0;
  const wait = Math.min(FIRST_WAIT_SECONDS * 2 ** beyondFree, LONGEST_WAIT_SECONDS);
  const remainingMs = latest.getTime() + wait * 1000 - now.getTime();
  return remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
}

export type ThrottledAction =
  | "sign_in"
  | "second_factor"
  | "password_reset_request"
  | "password_reset"
  | "invitation";

export interface Throttle {
  /** Seconds before `source` may try `action` again; zero means now. */
  secondsToWait(action: ThrottledAction, source: string): Promise<number>;
  record(action: ThrottledAction, source: string, outcome: "succeeded" | "failed"): Promise<void>;
}

/** Where an attempt comes from is hashed, so the table never holds an address. */
function keyHash(action: ThrottledAction, source: string): string {
  return createHash("sha256").update(`${action}\n${source}`).digest("hex");
}

/**
 * A throttle over one attempts table: People sign-ins keep theirs in
 * people.attempt through the Workspace's role; staff sign-ins keep theirs in
 * staff.attempt through the Staff Console's.
 */
export function createThrottle({
  database,
  clock,
  table = "people.attempt",
}: {
  database: Pick<Database, "outsideAssociation">;
  clock: Clock;
  table?: "people.attempt" | "staff.attempt";
}): Throttle {
  return {
    async secondsToWait(action, source) {
      const now = clock.now();
      const since = new Date(now.getTime() - FAILURE_MEMORY_MS);
      const recent = await database.outsideAssociation((tx) =>
        tx
          .selectFrom(table)
          .select(["attemptedAt", "succeeded"])
          .where("keyHash", "=", keyHash(action, source))
          .where("attemptedAt", ">", since)
          .orderBy("attemptedAt", "desc")
          .orderBy("id", "desc")
          // Enough to reach the longest wait.
          .limit(FREE_FAILURES + 16)
          .execute(),
      );
      const failures: Date[] = [];
      for (const attempt of recent) {
        if (attempt.succeeded) break;
        failures.push(attempt.attemptedAt);
      }
      return secondsToWait(failures, now);
    },

    async record(action, source, outcome) {
      await database.outsideAssociation((tx) =>
        tx
          .insertInto(table)
          .values({ keyHash: keyHash(action, source), attemptedAt: clock.now(), succeeded: outcome === "succeeded" })
          .execute(),
      );
    },
  };
}

/** "2 minutes", "45 seconds": how long a wait is, for a message. */
export function describeWait(seconds: number): string {
  if (seconds >= 90) {
    const minutes = Math.ceil(seconds / 60);
    return `${minutes} minutes`;
  }
  return seconds === 1 ? "1 second" : `${seconds} seconds`;
}
