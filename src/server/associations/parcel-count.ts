import type { GoverningChapter } from "./governing-chapter";

/**
 * The notes beside an Association's parcel count (D-070, D-258, D-259, D-271).
 * Neither ever blocks anything. Pure.
 *
 * - The Roster's Parcel count differs from the declared count. Until the Roster
 *   exists, there is nothing to compare.
 * - The website is voluntary, with the reason why (D-271). Accepting such an
 *   Association, working exactly the same, is a product choice (D-070, D-259).
 *   - Chapter 720: § 720.303(4)(b)1 requires a website of an Association with
 *     100 or more parcels (statutory requirement).
 *   - Chapter 718: § 718.111(12)(g)1 requires one of a condominium with 25 or
 *     more units "which does not contain timeshare units" (statutory
 *     requirement). One timeshare unit makes it voluntary at any size, even
 *     before any count is known (interpretation needing legal review, L-43).
 *
 * The declared count is the Manager's statement; the Roster count stands in
 * until there is one.
 */

export const WEBSITE_REQUIRED_FROM_PARCELS = 100;
export const WEBSITE_REQUIRED_FROM_UNITS = 25;

/** Why the website is voluntary for an Association. */
export type WebsiteVoluntaryReason = "under_100_parcels" | "under_25_units" | "contains_timeshare_units";

export type ParcelCountNote =
  | { kind: "roster_differs"; declared: number; onRoster: number }
  | {
      kind: "website_voluntary";
      /** Every reason that applies, the count's first. */
      reasons: WebsiteVoluntaryReason[];
      /** The count the reasons were judged on, or null when none is known. */
      count: number | null;
      source: "declared" | "roster" | null;
    };

export function parcelCountNotes({
  governingChapter,
  containsTimeshareUnits,
  declared,
  onRoster,
}: {
  governingChapter: GoverningChapter;
  /** Only a condominium can contain timeshare units; ignored for Chapter 720. */
  containsTimeshareUnits: boolean;
  declared: number | null;
  /** Parcels on the Roster, or null while there is no Roster. */
  onRoster: number | null;
}): ParcelCountNote[] {
  const notes: ParcelCountNote[] = [];
  if (declared !== null && onRoster !== null && declared !== onRoster) {
    notes.push({ kind: "roster_differs", declared, onRoster });
  }

  const count = declared ?? onRoster;
  const source = declared !== null ? "declared" : onRoster !== null ? "roster" : null;
  const reasons: WebsiteVoluntaryReason[] = [];
  if (governingChapter === "720") {
    if (count !== null && count < WEBSITE_REQUIRED_FROM_PARCELS) reasons.push("under_100_parcels");
  } else {
    if (count !== null && count < WEBSITE_REQUIRED_FROM_UNITS) reasons.push("under_25_units");
    if (containsTimeshareUnits) reasons.push("contains_timeshare_units");
  }
  if (reasons.length > 0) notes.push({ kind: "website_voluntary", reasons, count, source });
  return notes;
}
