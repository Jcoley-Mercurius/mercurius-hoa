import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { systemClock } from "@/server/clock/clock";
import { getDatabase } from "@/server/db/database";
import { cronSecret, workspaceOrigin } from "@/server/env";
import { defaultTransport } from "@/server/mail/transport";
import { sendReminderDigests } from "@/server/reminders/digest-job";

/**
 * The weekday digest job (D-137), called by Vercel's scheduler (vercel.json):
 * once a day at 13:00 UTC while the team is on Vercel's Hobby plan, which allows
 * only daily jobs, started within the hour, so after 7:00 a.m. in Florida
 * (D-226). It answers on any address, outside the address router, and only to a
 * call carrying the cron secret.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  if (!authorised(request.headers.get("authorization"))) {
    return new NextResponse(null, { status: 401 });
  }
  const result = await sendReminderDigests({
    database: getDatabase(),
    clock: systemClock,
    mailer: defaultTransport(),
    workspaceOrigin: workspaceOrigin(),
  });
  return NextResponse.json(result, { status: result.failed.length > 0 ? 500 : 200, headers: { "Cache-Control": "no-store" } });
}

function authorised(header: string | null): boolean {
  if (!header) return false;
  const given = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${cronSecret()}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
