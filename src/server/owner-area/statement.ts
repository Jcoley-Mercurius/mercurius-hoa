import type { Words } from "@/lib/words";

/**
 * The ownership statement a person ticks when accepting an Owner Area
 * invitation (D-057). Ticking it is their written request for access
 * (§ 720.303(4)(b)3, L-8), so it is kept on the grant word for word as shown.
 * Pure: built from what the Roster says about them when the page is shown, and
 * again when they accept, so a change in between is caught.
 */

export interface StatementFacts {
  associationName: string;
  /** For a representative: the entity they act for and their stated basis (D-059). */
  onBehalfOf: { name: string; basis: string } | null;
  /** The parcel identifications of the Parcels the owner holds, in Roster order. */
  parcelIds: string[];
  /** The chapter's word for a Parcel (D-257). */
  words: Words;
}

export function ownershipStatement({ associationName, onBehalfOf, parcelIds, words }: StatementFacts): string {
  const parcels = describeParcels(parcelIds, words);
  const area = `the ${associationName} Owner Area`;
  if (onBehalfOf) {
    return `I act for ${onBehalfOf.name} (${onBehalfOf.basis}), which owns ${parcels}, and request access to ${area} on its behalf.`;
  }
  return `I own ${parcels} and request access to ${area}.`;
}

/** "Parcel A", "Parcels A and B", "Parcels A, B and C"; "Unit A" in a condominium. */
function describeParcels(parcelIds: string[], words: Words): string {
  if (parcelIds.length === 1) return `${words.parcel} ${parcelIds[0]}`;
  const last = parcelIds.at(-1);
  return `${words.parcels} ${parcelIds.slice(0, -1).join(", ")} and ${last}`;
}
