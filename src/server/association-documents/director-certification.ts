import type { CertificateKind } from "@/lib/association-documents";
import { addCalendarDays, addCalendarYears, laterDate } from "@/lib/calendar-date";
import type { GoverningChapter } from "@/server/associations/governing-chapter";

/**
 * Where a serving director's certification stands (pure, no I/O), from the
 * certificates added to their entry, Published or not (D-093, D-219). It is
 * what S6 to S8, the section checklist and the entry itself read.
 *
 * - Chapter 720 (§ 720.3033(1)(a)): the education certificate, due 90 days
 *   after the director took office and valid for up to 4 years.
 * - A condominium (§ 718.112(2)(d)5.b.; D-282): the written certification and
 *   the education certificate, both due 90 days after the director took office,
 *   or 90 days after staff corrected the chapter to 718 if that is later. Either
 *   counts if dated up to 1 year before the director took office; an older one
 *   is kept, but doesn't count. Each is valid for 7 years from its own date,
 *   for a director serving without a break too (L-49, D-286).
 *
 * Under either chapter, the annual continuing education is due a year after the
 * latest education or continuing-education certificate (L-27, D-219).
 */

/** What a condominium director files on taking office (§ 718.112(2)(d)5.b.). */
export type CertificationDocument = "written_certification" | "education";

/** Certificates are due this many days after taking office (§ 720.3033(1)(a); § 718.112(2)(d)5.b.). */
export const CERTIFICATE_DUE_DAYS = 90;

/** How many years an education certificate is valid under each chapter. */
export const EDUCATION_VALID_YEARS: Record<GoverningChapter, number> = { "720": 4, "718": 7 };

/** How many years a condominium's written certification is valid (§ 718.112(2)(d)5.b.; L-49, D-286). */
export const WRITTEN_CERTIFICATION_VALID_YEARS = 7;

/** A certificate on a director's entry. */
export interface EntryCertificate {
  kind: CertificateKind;
  /** YYYY-MM-DD: its completion date, or for a written certification the day it was signed. */
  on: string;
}

export interface Certification {
  /** YYYY-MM-DD: when the certificates still missing are due (S6). */
  dueOn: string;
  /** What S6 asks for, in the statute's order; empty once certified. */
  missing: CertificationDocument[];
  /** The latest education certificate that counts, or null. */
  educationOn: string | null;
  /** A condominium's latest written certification that counts, or null; always null for Chapter 720. */
  writtenOn: string | null;
  /** YYYY-MM-DD: when a new education certificate is due (S7), or null without one. */
  renewalDueOn: string | null;
  /** YYYY-MM-DD: when a condominium's new written certification is due (S7), or null without one; always null for Chapter 720. */
  writtenRenewalDueOn: string | null;
  /** The latest education or continuing-education certificate, counting or not, for S8; or null. */
  lastCertificateOn: string | null;
}

/** When the certificates are due: 90 days after taking office, or after a correction to Chapter 718 if later (D-282). */
export function certificateDueOn(tookOfficeOn: string, correctedTo718On: string | null = null): string {
  return addCalendarDays(correctedTo718On === null ? tookOfficeOn : laterDate(tookOfficeOn, correctedTo718On), CERTIFICATE_DUE_DAYS);
}

/** When a new education certificate is due: 4 years after it under Chapter 720, 7 under Chapter 718. */
export function renewalDueOn(educationOn: string, chapter: GoverningChapter = "720"): string {
  return addCalendarYears(educationOn, EDUCATION_VALID_YEARS[chapter]);
}

/** When a condominium's new written certification is due: 7 years after it (§ 718.112(2)(d)5.b.; D-286). */
export function writtenRenewalDueOn(writtenOn: string): string {
  return addCalendarYears(writtenOn, WRITTEN_CERTIFICATION_VALID_YEARS);
}

/** A condominium's certificate counts if dated no more than 1 year before the director took office (§ 718.112(2)(d)5.b.). */
export function countsForTakingOffice(certificateOn: string, tookOfficeOn: string): boolean {
  return certificateOn >= addCalendarYears(tookOfficeOn, -1);
}

export function certificationOf(
  director: { tookOfficeOn: string; certificates: readonly EntryCertificate[] },
  chapter: GoverningChapter,
  correctedTo718On: string | null = null,
): Certification {
  const latest = (kinds: readonly CertificateKind[], counting: (on: string) => boolean = () => true) =>
    director.certificates
      .filter((certificate) => kinds.includes(certificate.kind) && counting(certificate.on))
      .reduce<string | null>((found, { on }) => (found !== null && found > on ? found : on), null);
  const lastCertificateOn = latest(["education", "continuing_education"]);

  if (chapter === "720") {
    const educationOn = latest(["education"]);
    return {
      dueOn: certificateDueOn(director.tookOfficeOn),
      missing: educationOn === null ? ["education"] : [],
      educationOn,
      writtenOn: null,
      renewalDueOn: educationOn === null ? null : renewalDueOn(educationOn, chapter),
      writtenRenewalDueOn: null,
      lastCertificateOn,
    };
  }

  const counts = (on: string) => countsForTakingOffice(on, director.tookOfficeOn);
  const educationOn = latest(["education"], counts);
  const writtenOn = latest(["written_certification"], counts);
  return {
    dueOn: certificateDueOn(director.tookOfficeOn, correctedTo718On),
    missing: [
      ...(writtenOn === null ? (["written_certification"] as const) : []),
      ...(educationOn === null ? (["education"] as const) : []),
    ],
    educationOn,
    writtenOn,
    renewalDueOn: educationOn === null ? null : renewalDueOn(educationOn, chapter),
    writtenRenewalDueOn: writtenOn === null ? null : writtenRenewalDueOn(writtenOn),
    lastCertificateOn,
  };
}

/** "written certification and education certificate", as S6 and the entry name what is missing, and S7 what is expiring. */
export function describeMissing(missing: readonly CertificationDocument[]): string {
  return missing.map((document) => (document === "education" ? "education certificate" : "written certification")).join(" and ");
}
