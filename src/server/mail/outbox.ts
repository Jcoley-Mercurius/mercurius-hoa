import type { Clock } from "@/server/clock/clock";
import type { Database, Tx } from "@/server/db/database";
import { isFictionalAddress } from "@/server/people/addresses";
import type { MailTransport, OutgoingEmail } from "./transport";

/**
 * The app's copy of every e-mail (D-128) and the demo rule (D-151).
 *
 * A message is recorded in the same transaction as the change that sends it and
 * handed to the transport after that transaction commits, so nothing is sent
 * for a change that didn't happen. On a demo Association only real Managers are
 * e-mailed; every other message is kept as "Not sent: demonstration".
 */

export interface EmailToSend {
  /** What sort of message this is, such as "manager_invitation". */
  kind: string;
  to: string;
  subject: string;
  text: string;
  /** Links that grant something once (an invitation, a reset). Left out of the copy. */
  oneTimeLinks?: string[];
  /** Whether the recipient is, or is being invited as, a Manager of the Association. */
  audience: "manager" | "other";
}

/** A recorded message waiting to be handed to the transport. */
export interface PendingEmail {
  messageId: string;
  associationId: string | null;
  email: OutgoingEmail;
}

export const NOT_SENT_DEMONSTRATION = "Not sent: demonstration";
export const ONE_TIME_LINK_PLACEHOLDER = "[one-time link, left out of this copy]";

/**
 * Whether a demo keeps a message rather than sending it (D-151): everything
 * except mail to a real Manager. Fictional people are all at example.com.
 */
export function withheldAsDemonstration({
  demo,
  to,
  audience,
}: {
  demo: boolean;
  to: string;
  audience: EmailToSend["audience"];
}): boolean {
  if (!demo) return false;
  return audience !== "manager" || isFictionalAddress(to);
}

/**
 * Records the copy of a message in `tx`. Returns what to send once `tx` commits,
 * or null when the message is withheld.
 */
export async function recordEmail(
  tx: Tx,
  { associationId, demo, now, email }: { associationId: string | null; demo: boolean; now: Date; email: EmailToSend },
): Promise<PendingEmail | null> {
  const withheld = withheldAsDemonstration({ demo, to: email.to, audience: email.audience });
  const copy = keptCopy(email);

  const { id } = await tx
    .insertInto("emailMessage")
    .values({
      associationId,
      createdAt: now,
      kind: email.kind,
      recipients: [email.to],
      subject: email.subject,
      body: copy,
      withheld: withheld ? "demonstration" : null,
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  if (withheld) return null;
  return { messageId: id, associationId, email: { to: [email.to], subject: email.subject, text: email.text } };
}

/** The body as the app keeps it: every one-time link replaced, so the copy grants nothing. */
export function keptCopy(email: Pick<EmailToSend, "text" | "oneTimeLinks">): string {
  let copy = email.text;
  for (const link of email.oneTimeLinks ?? []) copy = copy.split(link).join(ONE_TIME_LINK_PLACEHOLDER);
  return copy;
}

/** One hand-over to the mail service, as recorded. */
export interface DeliveryAttempt {
  messageId: string;
  associationId: string | null;
  attemptedAt: Date;
  outcome: "sent" | "failed";
  detail: string | null;
}

/** Hands recorded messages to the transport and records each outcome. Never throws for a failed send. */
export async function deliverEmails(
  { database, transport, clock }: { database: Database; transport: MailTransport; clock: Clock },
  pending: readonly PendingEmail[],
): Promise<void> {
  await deliverRecorded({ transport, clock }, pending, async (attempt) => {
    const record = (tx: Tx) => tx.insertInto("emailDelivery").values(attempt).execute();
    await (attempt.associationId
      ? database.inAssociation(attempt.associationId, record)
      : database.outsideAssociation(record));
  });
}

/** The same, recording each outcome through `record`, for a caller with its own database role. */
export async function deliverRecorded(
  { transport, clock }: { transport: MailTransport; clock: Clock },
  pending: readonly PendingEmail[],
  record: (attempt: DeliveryAttempt) => Promise<void>,
): Promise<void> {
  for (const message of pending) {
    const result = await transport.send(message.email);
    if (result.outcome === "failed") console.error(`E-mail ${message.messageId} was not sent: ${result.detail}`);
    await record({
      messageId: message.messageId,
      associationId: message.associationId,
      attemptedAt: clock.now(),
      outcome: result.outcome,
      detail: result.detail,
    });
  }
}

export type EmailStatus = "Sent" | "Failed" | "Not yet sent" | typeof NOT_SENT_DEMONSTRATION;

export interface EmailCopy {
  id: string;
  createdAt: Date;
  kind: string;
  recipients: string[];
  subject: string;
  body: string;
  status: EmailStatus;
}

/** The copies of an Association's messages (or, for null, those of no Association), oldest first. */
export async function listEmailCopies(database: Database, associationId: string | null): Promise<EmailCopy[]> {
  const read = async (tx: Tx) => {
    let query = tx
      .selectFrom("emailMessage as m")
      .select((eb) => [
        "m.id",
        "m.createdAt",
        "m.kind",
        "m.recipients",
        "m.subject",
        "m.body",
        "m.withheld",
        eb
          .selectFrom("emailDelivery as d")
          .select("d.outcome")
          .whereRef("d.messageId", "=", "m.id")
          .orderBy("d.attemptedAt", "desc")
          .orderBy("d.id", "desc")
          .limit(1)
          .as("latestOutcome"),
      ])
      .orderBy("m.createdAt")
      .orderBy("m.id");
    query = associationId ? query.where("m.associationId", "=", associationId) : query.where("m.associationId", "is", null);
    return query.execute();
  };
  const rows = await (associationId ? database.inAssociation(associationId, read) : database.outsideAssociation(read));
  return rows.map((row) => ({
    id: row.id,
    createdAt: row.createdAt,
    kind: row.kind,
    recipients: row.recipients,
    subject: row.subject,
    body: row.body,
    status:
      row.withheld === "demonstration"
        ? NOT_SENT_DEMONSTRATION
        : row.latestOutcome === "sent"
          ? "Sent"
          : row.latestOutcome === "failed"
            ? "Failed"
            : "Not yet sent",
  }));
}
