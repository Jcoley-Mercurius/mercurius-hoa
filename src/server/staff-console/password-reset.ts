import { sql } from "kysely";

import type { Clock } from "@/server/clock/clock";
import { staffOrigin } from "@/server/env";
import { keptCopy } from "@/server/mail/outbox";
import type { MailTransport } from "@/server/mail/transport";
import { isMercuriusAddress } from "@/server/people/addresses";
import { deliverFromConsole } from "./associations";
import type { StaffConsoleDatabase } from "./database";

/**
 * A staff member resets a forgotten password by a one-time link e-mailed to their
 * Mercurius address, as a Manager does (D-246). Their authenticator stays as it
 * is, so the mailbox alone lets nobody in, and a lost second factor is still
 * reset only by another staff member (D-126).
 *
 * The copy is kept through the Staff Console's role, without the link (D-128).
 * Nothing about a reset is Mercurius activity.
 */
export function staffPasswordResetSender({
  database,
  clock,
  mailer,
}: {
  database: StaffConsoleDatabase;
  clock: Clock;
  mailer: MailTransport;
}) {
  return async ({ user, token }: { user: { email: string; signInDisabled?: boolean }; token: string }) => {
    // A fictional staff actor, or an address outside the Mercurius domains, is sent nothing.
    if (user.signInDisabled || !isMercuriusAddress(user.email)) return;
    const link = `${staffOrigin()}/reset-password/${token}`;
    const email = {
      to: user.email,
      subject: "Reset your Mercurius HOA Staff Console password",
      text: [
        "Someone asked to reset the password of your Mercurius HOA Staff Console login.",
        "",
        "Open this link within an hour to choose a new password:",
        link,
        "",
        "Your authenticator app stays as it is. If you didn't ask for this, you can ignore this e-mail.",
      ].join("\n"),
      oneTimeLinks: [link],
    };
    const now = clock.now();
    const messageId = await database.transaction(async (tx) => {
      const { rows } = await sql<{ messageId: string | null }>`
        select staff_console.record_staff_password_reset(
          ${now}, ${email.to}, ${email.subject}, ${keptCopy(email)}
        ) as "messageId"
      `.execute(tx);
      return rows[0]?.messageId ?? null;
    });
    if (!messageId) return;
    await deliverFromConsole({ database, clock, mailer }, {
      messageId,
      associationId: null,
      email: { to: [email.to], subject: email.subject, text: email.text },
    });
  };
}
