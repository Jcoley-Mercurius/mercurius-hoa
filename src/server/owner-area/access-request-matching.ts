/**
 * Suggesting who on the Roster an Access Request is from (D-058). The Manager
 * decides; this only puts the likely people first. Pure, so it is tested on its own.
 *
 * A person on the Roster is suggested when their name matches the request's, or
 * when they hold a Parcel at the property address given. A match on both is
 * "clean". Typing differences don't count: case, punctuation, extra spaces,
 * "Blvd" for "Boulevard", the city and ZIP after the street, or a middle name.
 */

/** Someone who could be given access: an owner who is a person, or an entity's representative. */
export interface MatchablePerson {
  /** "owner:<id>" or "representative:<id>". */
  key: string;
  name: string;
  /** For a representative: the entity they act for, whose name also counts. */
  onBehalfOf: { name: string; basis: string } | null;
  parcels: { parcelId: string; propertyAddress: string }[];
}

export interface Suggestion<P extends MatchablePerson = MatchablePerson> {
  person: P;
  /** "exact": the same name; "entity": the name of the entity they act for. */
  name: "exact" | "entity" | null;
  /** Whether the surname is the same, when the whole name isn't: a joint owner, perhaps. */
  sameSurname: boolean;
  /** The Parcel at the property address given, if they hold it. */
  parcel: { parcelId: string; propertyAddress: string } | null;
  /** Name and address both match. */
  clean: boolean;
}

export function suggestPeople<P extends MatchablePerson>(
  request: { name: string; propertyAddress: string },
  people: readonly P[],
): Suggestion<P>[] {
  const wanted = nameTokens(request.name);
  const street = streetKey(request.propertyAddress);
  const suggestions: Suggestion<P>[] = [];
  for (const person of people) {
    const name = namesMatch(wanted, nameTokens(person.name))
      ? "exact"
      : person.onBehalfOf && namesMatch(wanted, nameTokens(person.onBehalfOf.name))
        ? "entity"
        : null;
    const parcel = street ? (person.parcels.find((p) => streetKey(p.propertyAddress) === street) ?? null) : null;
    if (!name && !parcel) continue;
    const surname = nameTokens(person.name).at(-1);
    suggestions.push({
      person,
      name,
      sameSurname: name === null && surname !== undefined && surname === wanted.at(-1),
      parcel,
      clean: name !== null && parcel !== null,
    });
  }
  return suggestions.sort((a, b) => rank(b) - rank(a) || a.person.name.localeCompare(b.person.name));
}

/** Both, then address with the surname, then address alone, then name alone. */
function rank(suggestion: Suggestion): number {
  if (suggestion.clean) return 3;
  if (suggestion.parcel) return suggestion.sameSurname ? 2 : 1;
  return 0;
}

/** A name's words, lower case, without punctuation. */
export function nameTokens(name: string): string[] {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s-]+/)
    .filter(Boolean);
}

/** The same words, or the same first and last words: "Mary Ann Smith" is "Mary Smith". */
function namesMatch(a: string[], b: string[]): boolean {
  if (a.length === 0 || b.length === 0) return false;
  if (a.join(" ") === b.join(" ")) return true;
  return a.length >= 2 && b.length >= 2 && a[0] === b[0] && a.at(-1) === b.at(-1);
}

const STREET_WORDS: Record<string, string> = {
  avenue: "ave",
  av: "ave",
  boulevard: "blvd",
  circle: "cir",
  court: "ct",
  drive: "dr",
  lane: "ln",
  parkway: "pkwy",
  place: "pl",
  road: "rd",
  street: "st",
  terrace: "ter",
  trail: "trl",
  north: "n",
  south: "s",
  east: "e",
  west: "w",
};

/**
 * How a property address is matched: the street part only (before the first
 * comma), in lower case, without punctuation, with common words shortened.
 * Empty when there is nothing to match on.
 */
export function streetKey(address: string): string {
  const street = address.split(/[,\n]/)[0] ?? "";
  return street
    .toLowerCase()
    .replace(/[.#]/g, " ")
    .replace(/[^a-z0-9\s]/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => STREET_WORDS[word] ?? word)
    .join(" ");
}
