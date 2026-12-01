/**
 * Florida's 67 counties and the time zone an Association's record defaults to
 * from its county (D-069). The Manager can override the default.
 */

const EASTERN = "America/New_York";
const CENTRAL = "America/Chicago";

// West of the Apalachicola River. Gulf County is split between the two zones;
// it defaults to Eastern, the zone of its county seat, Port St. Joe.
const CENTRAL_COUNTIES = new Set([
  "Bay",
  "Calhoun",
  "Escambia",
  "Holmes",
  "Jackson",
  "Okaloosa",
  "Santa Rosa",
  "Walton",
  "Washington",
]);

export const FLORIDA_COUNTIES = [
  "Alachua", "Baker", "Bay", "Bradford", "Brevard", "Broward", "Calhoun", "Charlotte",
  "Citrus", "Clay", "Collier", "Columbia", "DeSoto", "Dixie", "Duval", "Escambia",
  "Flagler", "Franklin", "Gadsden", "Gilchrist", "Glades", "Gulf", "Hamilton", "Hardee",
  "Hendry", "Hernando", "Highlands", "Hillsborough", "Holmes", "Indian River", "Jackson",
  "Jefferson", "Lafayette", "Lake", "Lee", "Leon", "Levy", "Liberty", "Madison", "Manatee",
  "Marion", "Martin", "Miami-Dade", "Monroe", "Nassau", "Okaloosa", "Okeechobee", "Orange",
  "Osceola", "Palm Beach", "Pasco", "Pinellas", "Polk", "Putnam", "St. Johns", "St. Lucie",
  "Santa Rosa", "Sarasota", "Seminole", "Sumter", "Suwannee", "Taylor", "Union", "Volusia",
  "Wakulla", "Walton", "Washington",
] as const;

export type FloridaCounty = (typeof FLORIDA_COUNTIES)[number];

function comparable(name: string): string {
  return name
    .toLowerCase()
    .replace(/\bcounty\b/g, "")
    .replace(/\bsaint\b/g, "st")
    .replace(/[^a-z]/g, "");
}

const BY_COMPARABLE = new Map<string, FloridaCounty>(
  FLORIDA_COUNTIES.map((county) => [comparable(county), county]),
);

/** The county's canonical name ("lee county" → "Lee"), or null if it isn't a Florida county. */
export function floridaCounty(name: string): FloridaCounty | null {
  return BY_COMPARABLE.get(comparable(name)) ?? null;
}

export function defaultTimeZone(county: FloridaCounty): string {
  return CENTRAL_COUNTIES.has(county) ? CENTRAL : EASTERN;
}
