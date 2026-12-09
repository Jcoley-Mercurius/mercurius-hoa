/**
 * Referral Terms (D-112): which version is current, which acceptances stand, and
 * where a Vendor stands against the current version. Pure, so the rules are
 * tested on their own; the Referral checks (D-105) ask the same question.
 *
 * - The current version is the one with the latest effective date on or before
 *   today, on Mercurius's calendar. A version may be published, and accepted,
 *   ahead of its effective date.
 * - An acceptance is never edited. A correction is a new entry naming the one it
 *   replaces; an entry stands until a correction replaces it.
 * - A Vendor has accepted the current version when a standing acceptance is of it.
 */

/** Mercurius's own calendar: US Eastern, where Mercurius works. */
export const MERCURIUS_TIME_ZONE = "America/New_York";

export interface TermsVersion {
  id: string;
  label: string;
  /** YYYY-MM-DD. */
  effectiveOn: string;
  /** The Referral Fee rate in hundredths of a percent: 500 is 5%. */
  rateBasisPoints: number;
  publishedAt: Date;
}

export interface AcceptanceEntry {
  id: string;
  termsId: string;
  /** YYYY-MM-DD: the day the Vendor accepted. */
  acceptedOn: string;
  /** The entry this one corrects, if it is a correction. */
  correctsId: string | null;
  recordedAt: Date;
}

/** The version in effect today, or null if none has taken effect. */
export function currentTerms<T extends TermsVersion>(versions: readonly T[], today: string): T | null {
  let current: T | null = null;
  for (const version of versions) {
    if (version.effectiveOn > today) continue;
    if (
      !current ||
      version.effectiveOn > current.effectiveOn ||
      (version.effectiveOn === current.effectiveOn && version.publishedAt > current.publishedAt)
    ) {
      current = version;
    }
  }
  return current;
}

/** The entries that stand: every one that no correction replaces. */
export function standingAcceptances<T extends AcceptanceEntry>(entries: readonly T[]): T[] {
  const corrected = new Set(entries.flatMap((entry) => (entry.correctsId ? [entry.correctsId] : [])));
  return entries.filter((entry) => !corrected.has(entry.id));
}

export type TermsStanding<V extends TermsVersion = TermsVersion, A extends AcceptanceEntry = AcceptanceEntry> =
  /** No version has taken effect yet. */
  | { kind: "no_terms" }
  /** A standing acceptance is of the current version: the latest such, if several. */
  | { kind: "accepted"; terms: V; acceptance: A }
  /** The Vendor must accept the current version before its next Referral. */
  | { kind: "not_accepted"; terms: V };

/** Where a Vendor stands against the version in effect today. */
export function termsStanding<V extends TermsVersion, A extends AcceptanceEntry>(
  versions: readonly V[],
  acceptances: readonly A[],
  today: string,
): TermsStanding<V, A> {
  const terms = currentTerms(versions, today);
  if (!terms) return { kind: "no_terms" };
  const ofCurrent = standingAcceptances(acceptances)
    .filter((entry) => entry.termsId === terms.id)
    .sort((a, b) => b.acceptedOn.localeCompare(a.acceptedOn) || b.recordedAt.getTime() - a.recordedAt.getTime());
  const acceptance = ofCurrent[0];
  return acceptance ? { kind: "accepted", terms, acceptance } : { kind: "not_accepted", terms };
}

/**
 * A rate as staff type it, such as "5", "5%" or "7.25", in hundredths of a
 * percent; null unless it is more than 0 and at most 100, to two decimal places.
 */
export function parseRate(text: string): number | null {
  const match = /^\s*(\d{1,3})(?:\.(\d{1,2}))?\s*%?\s*$/.exec(text);
  if (!match) return null;
  const basisPoints = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return basisPoints > 0 && basisPoints <= 10_000 ? basisPoints : null;
}

/** A rate in hundredths of a percent, as a percentage: 500 is "5%", 750 is "7.5%". */
export function formatRate(basisPoints: number): string {
  const whole = Math.trunc(basisPoints / 100);
  const fraction = String(basisPoints % 100).padStart(2, "0").replace(/0+$/, "");
  return `${whole}${fraction ? `.${fraction}` : ""}%`;
}

/** How a Vendor accepted (D-112). */
export const ACCEPTANCE_METHODS = {
  electronic_signature: "Signed electronically",
  signed_copy: "Signed copy returned",
  email: "Accepted by e-mail",
} as const;

export type AcceptanceMethod = keyof typeof ACCEPTANCE_METHODS;

export function isAcceptanceMethod(value: string): value is AcceptanceMethod {
  return Object.hasOwn(ACCEPTANCE_METHODS, value);
}
