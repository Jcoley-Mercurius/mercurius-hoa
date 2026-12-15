import type { Clock } from "@/server/clock/clock";
import type { Database } from "@/server/db/database";
import { databaseUrl, peopleAuthSecret, workspaceOrigin } from "@/server/env";
import { createLoginAuth, type LoginAuth } from "@/server/logins/login-auth";
import { isSharedMailbox } from "@/server/people/addresses";
import { deliverEmails, recordEmail } from "@/server/mail/outbox";
import type { MailTransport } from "@/server/mail/transport";

/**
 * The People Better Auth instance (D-126): Managers and Parcel Owners, one login
 * per person. Its tables are in the people schema and it runs as
 * hoa_people_auth, which can reach nothing else. Logins are created only by
 * accepting an invitation.
 *
 * It is configured once per surface a person signs in on: the Workspace, and an
 * Association's own address for the Owner Area. The logins are the same; only
 * the cookies differ, so a session never crosses addresses (D-119).
 *
 * A shared Mercurius mailbox is never a login (D-292): a login made at one before
 * that rule holds no session and is sent no reset link (#203).
 */
export function createPeopleAuth({
  database,
  mailer,
  clock,
  connectionString = databaseUrl(),
  surface = "workspace",
}: {
  /** The app's data module, for the copy of each password-reset e-mail. */
  database: Database;
  mailer: MailTransport;
  clock: Clock;
  connectionString?: string;
  /** Where its sessions are used: the Workspace, or an Association's site and Owner Area. */
  surface?: "workspace" | "site";
}): LoginAuth {
  return createLoginAuth({
    schema: "people",
    role: "hoa_people_auth",
    surface,
    baseURL: workspaceOrigin(),
    secret: peopleAuthSecret(),
    issuer: "Mercurius HOA",
    connectionString,
    mayHoldSession: ({ email }) => !isSharedMailbox(email),
    async sendResetPassword({ user, token }) {
      if (user.signInDisabled || isSharedMailbox(user.email)) return;
      const link = `${workspaceOrigin()}/reset-password/${token}`;
      const message = await database.outsideAssociation((tx) =>
        recordEmail(tx, {
          associationId: null,
          demo: false,
          now: clock.now(),
          email: {
            kind: "password_reset",
            to: user.email,
            audience: "other",
            subject: "Reset your Mercurius HOA password",
            text: [
              "Someone asked to reset the password of your Mercurius HOA login.",
              "",
              "Open this link within an hour to choose a new password:",
              link,
              "",
              "Your authenticator app stays as it is. If you didn't ask for this, you can ignore this e-mail.",
            ].join("\n"),
            oneTimeLinks: [link],
          },
        }),
      );
      if (message) await deliverEmails({ database, transport: mailer, clock }, [message]);
    },
  });
}

export type PeopleAuth = LoginAuth;
