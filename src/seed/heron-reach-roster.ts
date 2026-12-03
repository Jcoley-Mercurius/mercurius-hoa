import { ROSTER_COLUMNS } from "@/server/roster/roster-csv";

/**
 * The Heron Reach Roster (D-153): 120 Parcels on fictional streets with a real
 * Fort Myers ZIP, owners from fixed name lists so every reset is identical, and
 * the mix the demo needs: about 10 joint ownerships, 2 owners of two Parcels and
 * 1 LLC represented by a named person. The five directors and Pat Alvarez each
 * own a Parcel. Dana loads it as a CSV through the app's own upload.
 *
 * Parcel identifications use Lee County's STRAP format (section-township-range-
 * area-block.lot) with section 99, which no township has: a range marked fictional.
 */

export const HERON_REACH_ZIP = "33908";
const CITY = `Fort Myers, FL ${HERON_REACH_ZIP}`;

/** Each street's block number, first house number and how many Parcels it has (120 in all). */
const STREETS = [
  { name: "Heron Reach Boulevard", block: 1, first: 4501, count: 30 },
  { name: "Egret Run", block: 2, first: 4301, count: 24 },
  { name: "Spoonbill Court", block: 3, first: 4601, count: 16 },
  { name: "Ibis Lane", block: 4, first: 4701, count: 20 },
  { name: "Wood Stork Way", block: 5, first: 4801, count: 18 },
  { name: "Anhinga Circle", block: 6, first: 4901, count: 12 },
] as const;

/** The Board (D-153): each owns a Parcel on the Roster. */
export const HERON_REACH_DIRECTORS = [
  "Marjorie Keane",
  "Luis Ortega",
  "Priya Natarajan",
  "Gene Holloway",
  "Tasha Brooks",
] as const;

/** The one fictional Parcel Owner login every demo has (D-150). */
export const PAT_ALVAREZ = "Pat Alvarez";
export const PAT_ALVAREZ_EMAIL = "pat.alvarez@example.com";

/** The LLC owner and the named person who represents it (D-059). */
export const SANDPIPER_HOLDINGS = {
  name: "Sandpiper Holdings LLC",
  mailingAddress: "PO Box 60418, Fort Myers, FL 33906",
  representative: "Daniel Price",
  basis: "Managing member",
} as const;

/** The two owners of two Parcels each: their home, and one they let. */
export const TWO_PARCEL_OWNERS = ["Harold Lindqvist", "Rosa Delgado"] as const;

/** Joint owners: each pair shares a Parcel and a surname. */
const JOINT_PARTNERS = [
  "Maria",
  "Carlos",
  "Linda",
  "Thomas",
  "Grace",
  "Samuel",
  "Elena",
  "Robert",
  "Naomi",
  "Victor",
] as const;

const FIRST_NAMES = [
  "James", "Anita", "Walter", "Keiko", "Darnell", "Fiona", "Marcus", "Ingrid", "Raymond", "Leticia",
  "Howard", "Mei", "Douglas", "Yolanda", "Arthur", "Bettina", "Curtis", "Delia", "Everett", "Farah",
  "Gordon", "Hazel", "Isaac",
] as const;

const SURNAMES = [
  "Abernathy", "Bellamy", "Castellano", "Dunmore", "Eckhardt", "Fairbanks", "Galloway", "Hargrove", "Iverson",
  "Jessup", "Kowalczyk", "Lachance", "Mbeki", "Nakashima", "Oyelaran", "Pellegrino", "Quintero", "Rasmussen",
  "Szabo", "Thibodeaux", "Underwood", "Vasquez", "Whitcombe",
  "Yarborough", "Zielinski", "Ashworth", "Brandt",
  "Corrigan",
] as const;

/** Owners who live elsewhere and are mailed there. Fictional streets in real cities. */
const AWAY_ADDRESSES = [
  "18 Birch Hollow Road, Columbus, OH 43215",
  "702 Larkspur Avenue, Grand Rapids, MI 49503",
  "55 Quarry Ledge Lane, Albany, NY 12203",
  "1290 Prairie Vista Drive, Naperville, IL 60540",
  "9 Cobble Mill Court, Hartford, CT 06103",
  "41 Tamarack Street, Duluth, MN 55802",
  "3300 Sycamore Ridge Road, Louisville, KY 40205",
  "126 Harbor Light Way, Portland, ME 04101",
] as const;

interface Household {
  owners: string[];
  /** Where they are mailed: the Parcel's own address unless given. */
  mailingAddress?: string;
  telephone?: string;
  representative?: { name: string; basis: string };
}

export interface SeedRosterRow {
  parcelId: string;
  propertyAddress: string;
  ownerName: string;
  mailingAddress: string;
  representative: string;
  representativeBasis: string;
  noticeEmail: string;
  emailConsentDate: string;
  emailConsentSource: string;
  telephone: string;
}

/** The Roster as CSV rows, one per Parcel and owner, in Parcel order. */
export function heronReachRosterRows(): SeedRosterRow[] {
  const parcels = STREETS.flatMap((street) =>
    Array.from({ length: street.count }, (_, i) => ({
      parcelId: `99-46-24-01-${String(street.block * 100).padStart(5, "0")}.${String((i + 1) * 10).padStart(4, "0")}`,
      propertyAddress: `${street.first + i * 4} ${street.name}, ${CITY}`,
    })),
  );

  // 118 households for 120 Parcels: each two-Parcel owner holds two.
  const named: Household[] = [
    ...HERON_REACH_DIRECTORS.map((name) => ({ owners: [name] })),
    { owners: [PAT_ALVAREZ] },
    {
      owners: [SANDPIPER_HOLDINGS.name],
      mailingAddress: SANDPIPER_HOLDINGS.mailingAddress,
      representative: { name: SANDPIPER_HOLDINGS.representative, basis: SANDPIPER_HOLDINGS.basis },
    },
  ];
  const others: Household[] = [];
  const used = new Set<string>([...named.flatMap((h) => h.owners), SANDPIPER_HOLDINGS.representative, ...TWO_PARCEL_OWNERS]);
  for (let i = 0; others.length < 120 - named.length - 2 * TWO_PARCEL_OWNERS.length; i++) {
    // 23 first names and 28 surnames: every pairing below 644 is different.
    const surname = SURNAMES[i % SURNAMES.length]!;
    const name = `${FIRST_NAMES[i % FIRST_NAMES.length]} ${surname}`;
    const household: Household = { owners: [name] };
    // Every eleventh household is joint, until there are ten.
    if (i % 11 === 3 && others.filter((h) => h.owners.length === 2).length < JOINT_PARTNERS.length) {
      household.owners.push(`${JOINT_PARTNERS[others.filter((h) => h.owners.length === 2).length]} ${surname}`);
    }
    if (i % 13 === 6) household.mailingAddress = AWAY_ADDRESSES[Math.floor(i / 13) % AWAY_ADDRESSES.length];
    for (const owner of household.owners) {
      if (used.has(owner)) throw new Error(`The Heron Reach name list repeats ${owner}.`);
      used.add(owner);
    }
    others.push(household);
  }

  // Interleave so the directors, Pat and the LLC don't all sit on one street.
  const households: Household[] = [];
  for (const household of others) {
    if (households.length % 17 === 5 && named.length > 0) households.push(named.shift()!);
    households.push(household);
  }
  households.push(...named);

  const rows: SeedRosterRow[] = [];
  const add = (parcel: (typeof parcels)[number], household: Household, mailingAddress: string) => {
    for (const owner of household.owners) {
      rows.push({
        ...parcel,
        ownerName: owner,
        mailingAddress,
        representative: household.representative?.name ?? "",
        representativeBasis: household.representative?.basis ?? "",
        noticeEmail: "",
        emailConsentDate: "",
        emailConsentSource: "",
        telephone: household.telephone ?? "",
      });
    }
  };

  // Telephones on every third household, in the 555-01xx range kept for fiction,
  // skipping the numbers Bayline and the landscape Candidates already use.
  const taken = [37, 42, 64, 86];
  const numbers = Array.from({ length: 100 }, (_, n) => n).filter((n) => !taken.includes(n));
  households.forEach((household, index) => {
    if (index % 3 === 0) household.telephone = `(239) 555-01${String(numbers[index / 3]).padStart(2, "0")}`;
  });

  // The two-Parcel owners: their home near the start, and a second Parcel further on.
  const twoParcel = TWO_PARCEL_OWNERS.map((name) => ({ owners: [name] }) as Household);
  let next = 0;
  for (const [index, parcel] of parcels.entries()) {
    if (index === 10 || index === 40) {
      const owner = twoParcel[index === 10 ? 0 : 1]!;
      owner.mailingAddress = parcel.propertyAddress;
      add(parcel, owner, parcel.propertyAddress);
    } else if (index === 75 || index === 100) {
      const owner = twoParcel[index === 75 ? 0 : 1]!;
      add(parcel, owner, owner.mailingAddress!);
    } else {
      const household = households[next++]!;
      add(parcel, household, household.mailingAddress ?? parcel.propertyAddress);
    }
  }
  if (next !== households.length) throw new Error("The Heron Reach households don't fill its 120 Parcels.");

  // About 40% of owners have consented to e-mail notice on a signed form (D-061):
  // two in every five, in Roster order, and Pat Alvarez. Half signed at the
  // annual meeting's sign-in, half returned the form by mail.
  const owners = [...new Set(rows.map((row) => row.ownerName))];
  const consents = new Map(
    owners
      .map((name, index) => ({ name, index }))
      .filter(({ name, index }) => index % 5 === 0 || index % 5 === 2 || name === PAT_ALVAREZ)
      .map(({ name, index }, n) => [
        name,
        n % 2 === 0
          ? { date: "2026-01-22", source: "Signed consent form, 2026 annual meeting sign-in" }
          : { date: `2026-03-${String(2 + (index % 20)).padStart(2, "0")}`, source: "Signed consent form, returned by mail" },
      ]),
  );
  for (const row of rows) {
    const consent = consents.get(row.ownerName);
    if (!consent) continue;
    row.noticeEmail = fictionalEmail(row.ownerName);
    row.emailConsentDate = consent.date;
    row.emailConsentSource = consent.source;
  }
  return rows;
}

/** A fictional person's e-mail at example.com, kept for fiction (RFC 2606). */
export function fictionalEmail(name: string): string {
  const local = name
    .toLowerCase()
    .replace(/[^a-z\s]/g, "")
    .trim()
    .split(/\s+/)
    .join(".");
  return `${local}@example.com`;
}

/** The Roster as the CSV Dana uploads, in the template's columns. */
export function heronReachRosterCsv(): string {
  const cell = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  const lines = heronReachRosterRows().map((row) =>
    ROSTER_COLUMNS.map((column) => cell((row as unknown as Record<string, string>)[column.key] ?? "")).join(","),
  );
  return [ROSTER_COLUMNS.map((column) => column.header).join(","), ...lines].join("\r\n");
}
