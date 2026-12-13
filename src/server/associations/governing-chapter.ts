/**
 * Which Florida chapter governs an Association (D-258): Chapter 720 for a
 * homeowners' association, Chapter 718 for a condominium association. Mercurius
 * Staff set it at setup; it is a fact about the Association, not a different
 * kind of customer.
 */

export const GOVERNING_CHAPTERS = ["720", "718"] as const;

export type GoverningChapter = (typeof GOVERNING_CHAPTERS)[number];

export function isGoverningChapter(value: unknown): value is GoverningChapter {
  return (GOVERNING_CHAPTERS as readonly unknown[]).includes(value);
}

/** The chapter as staff read it, such as "Chapter 718 (condominium association)". */
export function governingChapterName(chapter: GoverningChapter): string {
  return chapter === "718" ? "Chapter 718 (condominium association)" : "Chapter 720 (homeowners' association)";
}

/** A database row with its governing chapter read as one: the column is checked to be 720 or 718. */
export function withChapter<T extends { governingChapter: string }>(
  row: T,
): Omit<T, "governingChapter"> & { governingChapter: GoverningChapter } {
  return { ...row, governingChapter: row.governingChapter as GoverningChapter };
}
