import { Resend } from "resend";

import { emailFrom, resendApiKey } from "@/server/env";

/**
 * The mailer adapter (D-128). Server code alone sends e-mail, and only through a
 * transport: Resend when deployed, an in-memory outbox in tests, and the server
 * log locally when no Resend key is set.
 */

export interface OutgoingEmail {
  to: string[];
  /** Copied in, such as the Manager on a Referral's introduction (D-107). */
  cc?: string[];
  /** Where a reply goes, when not to the app's own address. */
  replyTo?: string;
  subject: string;
  text: string;
}

export type DeliveryResult = { outcome: "sent"; detail: string | null } | { outcome: "failed"; detail: string };

export interface MailTransport {
  send(email: OutgoingEmail): Promise<DeliveryResult>;
}

/** Keeps every message in memory, for tests. */
export class MemoryTransport implements MailTransport {
  readonly sent: OutgoingEmail[] = [];

  async send(email: OutgoingEmail): Promise<DeliveryResult> {
    this.sent.push(email);
    return { outcome: "sent", detail: "memory" };
  }

  /** The messages sent to an address, oldest first. */
  to(address: string): OutgoingEmail[] {
    const wanted = address.trim().toLowerCase();
    return this.sent.filter((email) => email.to.some((to) => to.toLowerCase() === wanted));
  }

  /** The links in the latest message sent to an address. */
  linksTo(address: string): string[] {
    const latest = this.to(address).at(-1);
    return latest ? [...latest.text.matchAll(/https?:\/\/\S+/g)].map((match) => match[0]) : [];
  }
}

export function resendTransport(apiKey: string, from: string): MailTransport {
  const resend = new Resend(apiKey);
  return {
    async send(email) {
      try {
        const { data, error } = await resend.emails.send({
          from,
          to: email.to,
          ...(email.cc?.length ? { cc: email.cc } : {}),
          ...(email.replyTo ? { replyTo: email.replyTo } : {}),
          subject: email.subject,
          text: email.text,
        });
        if (error) return { outcome: "failed", detail: `${error.name}: ${error.message}` };
        return { outcome: "sent", detail: data?.id ?? null };
      } catch (error) {
        return { outcome: "failed", detail: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}

/** Writes each message to the server log. Local development only. */
export const logTransport: MailTransport = {
  async send(email) {
    const cc = email.cc?.length ? `\nCc: ${email.cc.join(", ")}` : "";
    const replyTo = email.replyTo ? `\nReply-To: ${email.replyTo}` : "";
    console.info(`\n[e-mail] To: ${email.to.join(", ")}${cc}${replyTo}\nSubject: ${email.subject}\n\n${email.text}\n`);
    return { outcome: "sent", detail: "server log" };
  },
};

export function defaultTransport(): MailTransport {
  const key = resendApiKey();
  return key ? resendTransport(key, emailFrom()) : logTransport;
}
