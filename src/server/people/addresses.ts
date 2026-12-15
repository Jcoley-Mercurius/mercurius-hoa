import { mercuriusEmailDomains } from "@/server/env";

/** An e-mail address trimmed and lower-cased, or null if it isn't one. */
export function normaliseEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

function domainOf(email: string): string {
  return email.slice(email.lastIndexOf("@") + 1).toLowerCase();
}

function isAtOrUnder(domain: string, parent: string): boolean {
  return domain === parent || domain.endsWith(`.${parent}`);
}

/**
 * A Mercurius e-mail address (D-126). Such a login may be a Manager only of a
 * demo Association (D-150, ADR-0001).
 */
export function isMercuriusAddress(email: string, domains = mercuriusEmailDomains()): boolean {
  const domain = domainOf(email);
  return domains.some((parent) => isAtOrUnder(domain, parent));
}

/** The shared mailboxes at each Mercurius e-mail domain (D-292). */
export const SHARED_MAILBOXES = ["help", "referrals", "staff", "sales"] as const;

/**
 * A shared Mercurius mailbox, such as referrals@ (D-292). Several people read
 * one, so it is never a login: not a staff login, not a Manager, not an Owner.
 */
export function isSharedMailbox(email: string, domains = mercuriusEmailDomains()): boolean {
  const local = email.slice(0, email.lastIndexOf("@")).trim().toLowerCase();
  return (SHARED_MAILBOXES as readonly string[]).includes(local) && isMercuriusAddress(email, domains);
}

/** Why a shared Mercurius mailbox can't be a login (D-292). */
export const SHARED_MAILBOX_REFUSAL =
  "That is a shared Mercurius mailbox, which several people read, so it can't be a login (D-292). Use your own address.";

/**
 * An address that may be a staff login: at a Mercurius domain (D-126) and not a
 * shared mailbox (D-292). Necessary, never enough: a staff login exists only
 * when one is made (D-247).
 */
export function mayBeStaffLogin(email: string, domains = mercuriusEmailDomains()): boolean {
  return isMercuriusAddress(email, domains) && !isSharedMailbox(email, domains);
}

/** Every fictional person in a demo has an address at example.com (D-151). */
export function isFictionalAddress(email: string): boolean {
  return isAtOrUnder(domainOf(email), "example.com");
}
