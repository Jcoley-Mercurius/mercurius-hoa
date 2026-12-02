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

/** Every fictional person in a demo has an address at example.com (D-151). */
export function isFictionalAddress(email: string): boolean {
  return isAtOrUnder(domainOf(email), "example.com");
}
