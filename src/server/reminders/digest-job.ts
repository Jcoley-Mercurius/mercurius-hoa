import { sql } from "kysely";

import type { Clock } from "@/server/clock/clock";
import type { Database } from "@/server/db/database";
import { deliverEmails, recordEmail, type PendingEmail } from "@/server/mail/outbox";
import type { MailTransport } from "@/server/mail/transport";
import { currentTeam } from "@/server/people/manager-team";
import { digestDayAt, digestEmail, digestFor, digestState, type DigestState } from "./digest";
import { loadSnapshot } from "./queries";
import { openReminders } from "./reminders";

/**
 * The weekday digest job (D-137, D-138): the only scheduled job besides the
 * backup (D-131). It runs on a schedule (vercel.json); for each Association whose digest
 * is due and not yet run today, it works out the open Reminders, compares them
 * with the last run, keeps this run, and e-mails each Manager when something is
 * new, became due within 7 days or became overdue. Each Association is one
 * transaction, so one that fails doesn't hold up the rest.
 */

export const DIGEST_EMAIL_KIND = "reminder_digest";

export interface DigestJobResult {
  /** Associations whose run for today was made by this job. */
  ran: string[];
  /** Of those, the ones whose Managers were e-mailed. */
  emailed: string[];
  /** Associations whose run failed, to try again on the next call. */
  failed: string[];
}

export async function sendReminderDigests({
  database,
  clock,
  mailer,
  workspaceOrigin,
  only = null,
}: {
  database: Database;
  clock: Clock;
  mailer: MailTransport;
  workspaceOrigin: string;
  /** Just this Association, if it qualifies, rather than every one. */
  only?: string | null;
}): Promise<DigestJobResult> {
  const now = clock.now();
  const result: DigestJobResult = { ran: [], emailed: [], failed: [] };

  const associations = await database.outsideAssociation(async (tx) => {
    const { rows } = await sql<{ associationId: string; timeZone: string; firstLaunchedAt: Date | string }>`
      select association_id as "associationId", time_zone as "timeZone", first_launched_at as "firstLaunchedAt"
      from public.reminder_digest_associations(${only}::uuid)
    `.execute(tx);
    return rows;
  });

  for (const association of associations) {
    const day = digestDayAt(now, association.timeZone, new Date(association.firstLaunchedAt));
    if (!day) continue;
    try {
      const run = await runForDay(database, { associationId: association.associationId, day, now, workspaceOrigin });
      if (!run) continue;
      result.ran.push(association.associationId);
      if (run.pending.length > 0) {
        result.emailed.push(association.associationId);
        await deliverEmails({ database, transport: mailer, clock }, run.pending);
      }
    } catch (error) {
      console.error(`The Reminder digest for Association ${association.associationId} failed:`, error);
      result.failed.push(association.associationId);
    }
  }
  return result;
}

/** One Association's run for `day`, or null when it has already run that day. */
async function runForDay(
  database: Database,
  { associationId, day, now, workspaceOrigin }: { associationId: string; day: string; now: Date; workspaceOrigin: string },
): Promise<{ pending: PendingEmail[] } | null> {
  return database.inAssociation(associationId, async (tx) => {
    const already = await tx
      .selectFrom("reminderDigestRun")
      .select("id")
      .where("associationId", "=", associationId)
      .where("localDate", "=", day)
      .executeTakeFirst();
    if (already) return null;

    const association = await tx
      .selectFrom("association")
      .select(["legalName", "displayName", "timeZone"])
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();
    const reminders = openReminders(await loadSnapshot(tx, associationId, now), now);
    // As text: the camel-case plugin would rewrite the keys ("S4:financial_reports") of a jsonb object.
    const last = await tx
      .selectFrom("reminderDigestRun")
      .select(sql<string>`reminders::text`.as("reminders"))
      .where("associationId", "=", associationId)
      .orderBy("localDate", "desc")
      .limit(1)
      .executeTakeFirst();
    const digest = digestFor(last ? (JSON.parse(last.reminders) as DigestState) : null, reminders);
    const managers = digest ? (await currentTeam(tx, associationId)).filter((m) => !m.signInDisabled) : [];

    // Another call may have run the same day meanwhile: the day's run is unique, so the later one stops here.
    const inserted = await tx
      .insertInto("reminderDigestRun")
      .values({
        associationId,
        localDate: day,
        ranAt: now,
        reminders: JSON.stringify(digestState(reminders)),
        emailed: managers.length,
      })
      .onConflict((conflict) => conflict.columns(["associationId", "localDate"]).doNothing())
      .returning("id")
      .executeTakeFirst();
    if (!inserted) return null;

    const pending: PendingEmail[] = [];
    if (digest) {
      const { subject, text } = digestEmail({
        digest,
        associationId,
        associationName: association.displayName ?? association.legalName,
        timeZone: association.timeZone,
        workspaceOrigin,
      });
      for (const manager of managers) {
        const message = await recordEmail(tx, {
          associationId,
          demo: false,
          now,
          email: { kind: DIGEST_EMAIL_KIND, to: manager.email, subject, text, audience: "manager" },
        });
        if (message) pending.push(message);
      }
    }
    return { pending };
  });
}
