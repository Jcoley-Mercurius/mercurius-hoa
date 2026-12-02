/**
 * The notes beside an Association's parcel count (D-070). Neither ever blocks
 * anything. Pure.
 *
 * - The Roster's Parcel count differs from the declared count. Until the Roster
 *   exists, there is nothing to compare.
 * - Under 100 parcels the website is voluntary: § 720.303(4)(b)1 requires it of an
 *   Association with 100 or more (statutory requirement). Accepting smaller ones,
 *   working the same, is a product choice (D-070).
 */

export const WEBSITE_REQUIRED_FROM_PARCELS = 100;

export type ParcelCountNote =
  | { kind: "roster_differs"; declared: number; onRoster: number }
  | { kind: "website_voluntary"; parcels: number; source: "declared" | "roster" };

export function parcelCountNotes({
  declared,
  onRoster,
}: {
  declared: number | null;
  /** Parcels on the Roster, or null while there is no Roster. */
  onRoster: number | null;
}): ParcelCountNote[] {
  const notes: ParcelCountNote[] = [];
  if (declared !== null && onRoster !== null && declared !== onRoster) {
    notes.push({ kind: "roster_differs", declared, onRoster });
  }
  // The declared count is the Manager's statement; the Roster stands in until there is one.
  const parcels = declared ?? onRoster;
  if (parcels !== null && parcels < WEBSITE_REQUIRED_FROM_PARCELS) {
    notes.push({ kind: "website_voluntary", parcels, source: declared !== null ? "declared" : "roster" });
  }
  return notes;
}
