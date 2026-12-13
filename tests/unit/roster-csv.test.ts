import { describe, expect, it } from "vitest";

import { wordsFor } from "@/lib/words";
import { readCsvTable } from "@/server/roster/csv";
import {
  diffChangesAnything,
  diffRemovesAnything,
  diffRoster,
  describeHolder,
  consentAfterRevocationProblem,
  parseRoster,
  readRosterUpload,
  ROSTER_TEMPLATE,
  rosterCsv,
  type RosterContents,
} from "@/server/roster/roster-csv";

/**
 * The Roster CSV diff (D-056): the error preview, adds, changes and removals
 * matched on parcel identification then owner name, and the people a removal
 * would leave with no access at all (D-059, D-060).
 */

const TODAY = "2026-11-16";
const HEADER = ROSTER_TEMPLATE.trim();

/** A CSV from the template's header and rows of cells in its column order. */
function csv(...rows: string[][]): string {
  return [HEADER, ...rows.map((cells) => cells.map(quote).join(","))].join("\r\n");
}

function quote(cell: string): string {
  return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

/** One row: parcel, property, owner, mailing; then representative, basis, e-mail, consent date, source, telephone. */
function row(parcelId: string, property: string, owner: string, mailing = property, ...rest: string[]): string[] {
  const cells = [parcelId, property, owner, mailing, ...rest];
  while (cells.length < 10) cells.push("");
  return cells;
}

const parse = (text: string) => parseRoster(text, { today: TODAY, words: wordsFor("720") });

function contents(text: string): RosterContents {
  const { roster, problems } = parse(text);
  expect(problems).toEqual([]);
  return roster!;
}

describe("reading the CSV", () => {
  it("reads quoted cells with commas, quotes and line breaks, and any line ending", () => {
    const text =
      '﻿Parcel ID,Owner name\r\n"99-45-24-01-00001.0010","Keane, Marjorie ""Margie"""\n' +
      '99-45-24-01-00002.0010,"Luis\nOrtega"\r99-45-24-01-00003.0010,Priya Natarajan';
    const table = readCsvTable(text, [
      { key: "parcelId", header: "Parcel ID", required: true },
      { key: "ownerName", header: "Owner name", required: true },
    ]);
    expect(table.problems).toEqual([]);
    expect(table.rows).toEqual([
      { row: 2, cells: { parcelId: "99-45-24-01-00001.0010", ownerName: 'Keane, Marjorie "Margie"' } },
      { row: 3, cells: { parcelId: "99-45-24-01-00002.0010", ownerName: "Luis\nOrtega" } },
      // The quoted line break makes row 3 two lines; the spreadsheet still calls the next one row 4.
      { row: 5, cells: { parcelId: "99-45-24-01-00003.0010", ownerName: "Priya Natarajan" } },
    ]);
  });

  it("matches headers ignoring case, spaces and punctuation, and skips blank rows", () => {
    const table = readCsvTable("PARCEL_ID , owner-name\n\n,\nA1,Pat Alvarez\n", [
      { key: "parcelId", header: "Parcel ID", required: true },
      { key: "ownerName", header: "Owner name", required: true },
    ]);
    expect(table.problems).toEqual([]);
    expect(table.rows).toEqual([{ row: 4, cells: { parcelId: "A1", ownerName: "Pat Alvarez" } }]);
  });
});

describe("the error preview", () => {
  it.each([
    ["an empty file", "", [{ row: null, message: "The file is empty. Use the template, with its header row." }]],
    [
      "a missing required column, said once",
      "Parcel ID,Property address,Owner name\nA1,1 Egret Run,Pat Alvarez\nA2,2 Egret Run,Lee Chen",
      [{ row: 1, message: 'The "Mailing address" column is missing.' }],
    ],
    [
      "a column the template doesn't have",
      `${HEADER},Notes\nA1,1 Egret Run,Pat Alvarez,1 Egret Run,,,,,,,gate code`,
      [{ row: 1, message: '"Notes" isn\'t a column in the template.' }],
    ],
    [
      "a column twice",
      `${HEADER},Telephone\n`,
      [{ row: 1, message: 'The "Telephone" column appears twice.' }],
    ],
    [
      "an unclosed quote",
      `${HEADER}\nA1,"1 Egret Run,Pat Alvarez,1 Egret Run`,
      [
        {
          row: 2,
          message: "A quoted cell starting on this row never closes its quotes, so the rest of the file can't be read.",
        },
      ],
    ],
  ])("reports %s", (_case, text, problems) => {
    const parsed = parse(text);
    expect(parsed.roster).toBeNull();
    expect(parsed.problems).toEqual(problems);
  });

  it("reports every row's problem, by spreadsheet row, before anything is saved", () => {
    const parsed = parse(
      csv(
        row("A1", "1 Egret Run", ""),
        row("A2", "2 Egret Run", "Lee Chen", "2 Egret Run", "", "", "lee.chen@example.com"),
        row("A3", "3 Egret Run", "Ana Ruiz", "3 Egret Run", "", "", "not-an-address", TODAY, "Signed form"),
        row("A4", "4 Egret Run", "Ben Ito", "4 Egret Run", "", "", "ben@example.com", "2027-01-01", "Signed form"),
        row("A5", "5 Egret Run", "Cy Park", "5 Egret Run", "", "", "", "2026-01-01", ""),
        row("A6", "6 Egret Run", "Dee Oak", "6 Egret Run", "", "", "", "", "", "555"),
        row("A7", "7 Egret Run", "Sandpiper Holdings LLC", "PO Box 9", "Daniel Price"),
        row("A8", "8 Egret Run", "Eve Fox", "8 Egret Run", "", "Trustee"),
        row("A9", "9 Egret Run", "Gus Hale"),
        row("A9", "9 Egret Run", "Gus Hale"),
        row("A9", "99 Egret Run", "Ida Lin"),
        row("B1", "1 Ibis Lane", "Gus Hale", "PO Box 1"),
        row("B2", "2 Ibis Lane", "Gus Hale", "9 Egret Run", "Jo Hale", "Trustee"),
      ),
    );
    expect(parsed.roster).toBeNull();
    expect(parsed.rowCount).toBe(13);
    expect(parsed.problems).toEqual([
      { row: 2, message: "Owner name is empty." },
      { row: 3, message: "A notice e-mail needs the date and source of the owner's signed consent (D-061)." },
      { row: 4, message: '"not-an-address" isn\'t an e-mail address.' },
      { row: 5, message: "The e-mail consent date can't be in the future." },
      { row: 6, message: "An e-mail consent date or source needs the notice e-mail it is for." },
      { row: 7, message: '"555" isn\'t a telephone number.' },
      { row: 8, message: "Give Daniel Price's basis for acting for Sandpiper Holdings LLC, such as managing member." },
      { row: 9, message: "A representative basis needs the representative's name." },
      { row: 11, message: "This row repeats row 10." },
      { row: 12, message: "Parcel A9 has a different property address on row 10." },
      {
        row: 13,
        message:
          "This row gives Gus Hale a different mailing address from row 10. " +
          "An owner is one person or entity, with the same details on every row.",
      },
      { row: 14, message: "Row 10 names no representative for Gus Hale, so this row can't either." },
    ]);
  });
});

describe("parsing", () => {
  it("makes joint, multi-parcel and entity owners one owner each, with blank cells filled from other rows", () => {
    const roster = contents(
      csv(
        row("A1", "1 Egret Run", "Maria Mendez", "1 Egret Run", "", "", "maria@example.com", "2026-03-02", "Signed form"),
        row("A1", "1 Egret Run", "Carlos Mendez"),
        row("A2", "2 Egret Run", "Pat  Alvarez", "2 Egret Run", "", "", "", "", "", "(239) 555-0101"),
        row("B7", "7 Ibis Lane", "pat alvarez", "2 Egret Run"),
        row("C3", "3 Spoonbill Court", "Sandpiper Holdings LLC", "PO Box 9", "Daniel Price", "Managing member"),
        row("C3", "3 Spoonbill Court", "Sandpiper Holdings LLC", "PO Box 9", "Ana Price", "Managing member"),
      ),
    );
    expect(roster.parcels).toEqual([
      { parcelId: "A1", propertyAddress: "1 Egret Run", owners: ["Maria Mendez", "Carlos Mendez"] },
      { parcelId: "A2", propertyAddress: "2 Egret Run", owners: ["Pat Alvarez"] },
      { parcelId: "B7", propertyAddress: "7 Ibis Lane", owners: ["Pat Alvarez"] },
      { parcelId: "C3", propertyAddress: "3 Spoonbill Court", owners: ["Sandpiper Holdings LLC"] },
    ]);
    expect(roster.owners).toEqual([
      {
        name: "Maria Mendez",
        mailingAddress: "1 Egret Run",
        noticeEmail: { address: "maria@example.com", consentedOn: "2026-03-02", consentSource: "Signed form" },
        telephone: null,
        representatives: [],
      },
      { name: "Carlos Mendez", mailingAddress: "1 Egret Run", noticeEmail: null, telephone: null, representatives: [] },
      {
        name: "Pat Alvarez",
        mailingAddress: "2 Egret Run",
        noticeEmail: null,
        telephone: "(239) 555-0101",
        representatives: [],
      },
      {
        name: "Sandpiper Holdings LLC",
        mailingAddress: "PO Box 9",
        noticeEmail: null,
        telephone: null,
        representatives: [
          { name: "Daniel Price", basis: "Managing member" },
          { name: "Ana Price", basis: "Managing member" },
        ],
      },
    ]);
  });
});

describe("the diff", () => {
  const current = contents(
    csv(
      row("A1", "1 Egret Run", "Maria Mendez", "1 Egret Run", "", "", "maria@example.com", "2026-03-02", "Signed form"),
      row("A1", "1 Egret Run", "Carlos Mendez"),
      row("A2", "2 Egret Run", "Pat Alvarez"),
      row("B7", "7 Ibis Lane", "Pat Alvarez", "2 Egret Run"),
      row("B8", "8 Ibis Lane", "Gus Hale", "8 Ibis Lane", "", "", "", "", "", "(239) 555-0102"),
      row("C3", "3 Spoonbill Court", "Sandpiper Holdings LLC", "PO Box 9", "Daniel Price", "Managing member"),
    ),
  );

  it("finds nothing to do in the same file, written differently", () => {
    const diff = diffRoster(
      current,
      contents(
        csv(
          row("C3", "3 spoonbill court", "SANDPIPER HOLDINGS LLC", "PO Box 9", "Daniel Price", "Managing member"),
          row("b 8", "8 Ibis Lane", "Gus Hale", "8 Ibis Lane", "", "", "", "", "", "(239) 555-0102"),
          row("B7", "7 Ibis Lane", "Pat Alvarez", "2 Egret Run"),
          row("A2", "2 Egret Run", "Pat Alvarez"),
          row("A1", "1 Egret Run", "Carlos Mendez"),
          row("A1", "1 Egret Run", "Maria Mendez", "1 Egret Run", "", "", "maria@example.com", "2026-03-02", "Signed form"),
        ),
      ),
    );
    // Only the entity's name, written in capitals, counts as a change to its record.
    expect(diff.changedOwners).toEqual([{ name: "Sandpiper Holdings LLC", fields: ["name"] }]);
    expect(diff).toMatchObject({
      addedParcels: [],
      changedParcels: [],
      removedParcels: [],
      unchangedParcels: 5,
      addedOwners: [],
      keptEmails: [],
      losingAccess: [],
    });
    expect(diffRemovesAnything(diff)).toBe(false);
  });

  it("starts an empty Roster with everything added and nothing to confirm", () => {
    const diff = diffRoster({ parcels: [], owners: [] }, current);
    expect(diff.addedParcels.map((p) => p.parcelId)).toEqual(["A1", "A2", "B7", "B8", "C3"]);
    expect(diff.addedOwners).toEqual([
      "Maria Mendez",
      "Carlos Mendez",
      "Pat Alvarez",
      "Gus Hale",
      "Sandpiper Holdings LLC",
    ]);
    expect(diffChangesAnything(diff)).toBe(true);
    expect(diffRemovesAnything(diff)).toBe(false);
  });

  it("classifies adds, changes and removals, and names everyone left with no access", () => {
    const diff = diffRoster(
      current,
      contents(
        csv(
          // Carlos Mendez has died; Maria keeps the Parcel. Her e-mail is blank here.
          row("A1", "1 Egret Run", "Maria Mendez"),
          // Pat Alvarez sold A2 to the Okafors but keeps B7.
          row("A2", "2 Egret Run", "Ada Okafor"),
          row("A2", "2 Egret Run", "Ben Okafor"),
          row("B7", "7 Ibis Lane", "Pat Alvarez", "2 Egret Run"),
          // Gus Hale moved away and dropped his telephone; B8's address is corrected.
          row("B8", "8 Ibis Lane North", "Gus Hale", "40 Elm Street, Columbus, OH 43215"),
          // Sandpiper has a new managing member.
          row("C3", "3 Spoonbill Court", "Sandpiper Holdings LLC", "PO Box 9", "Ana Price", "Managing member"),
          row("D1", "1 Wood Stork Way", "Ida Lin"),
        ),
      ),
    );
    expect(diff.addedParcels.map((p) => p.parcelId)).toEqual(["D1"]);
    expect(diff.changedParcels).toEqual([
      { parcelId: "A1", propertyAddress: null, ownersAdded: [], ownersRemoved: ["Carlos Mendez"] },
      { parcelId: "A2", propertyAddress: null, ownersAdded: ["Ada Okafor", "Ben Okafor"], ownersRemoved: ["Pat Alvarez"] },
      {
        parcelId: "B8",
        propertyAddress: { from: "8 Ibis Lane", to: "8 Ibis Lane North" },
        ownersAdded: [],
        ownersRemoved: [],
      },
    ]);
    expect(diff.removedParcels).toEqual([]);
    expect(diff.unchangedParcels).toBe(2);
    expect(diff.addedOwners).toEqual(["Ada Okafor", "Ben Okafor", "Ida Lin"]);
    expect(diff.changedOwners).toEqual([
      { name: "Gus Hale", fields: ["mailing address", "telephone"] },
      { name: "Sandpiper Holdings LLC", fields: ["representatives"] },
    ]);
    // An upload never removes a notice e-mail; only a revocation of consent does (D-061).
    expect(diff.keptEmails).toEqual(["Maria Mendez"]);
    // Pat keeps B7, so keeps access; Carlos and Daniel Price lose theirs.
    expect(diff.losingAccess.map(describeHolder)).toEqual([
      "Carlos Mendez",
      "Daniel Price (for Sandpiper Holdings LLC)",
    ]);
    expect(diffRemovesAnything(diff)).toBe(true);
  });

  it.each([
    [
      "a removed Parcel whose owner holds no other",
      csv(
        row("A1", "1 Egret Run", "Maria Mendez", "1 Egret Run", "", "", "maria@example.com", "2026-03-02", "Signed form"),
        row("A1", "1 Egret Run", "Carlos Mendez"),
        row("A2", "2 Egret Run", "Pat Alvarez"),
        row("B7", "7 Ibis Lane", "Pat Alvarez", "2 Egret Run"),
        row("C3", "3 Spoonbill Court", "Sandpiper Holdings LLC", "PO Box 9", "Daniel Price", "Managing member"),
      ),
      ["Gus Hale"],
      ["B8"],
    ],
    [
      "both of a two-Parcel owner's Parcels",
      csv(
        row("A1", "1 Egret Run", "Maria Mendez", "1 Egret Run", "", "", "maria@example.com", "2026-03-02", "Signed form"),
        row("A1", "1 Egret Run", "Carlos Mendez"),
        row("B8", "8 Ibis Lane", "Gus Hale", "8 Ibis Lane", "", "", "", "", "", "(239) 555-0102"),
        row("C3", "3 Spoonbill Court", "Sandpiper Holdings LLC", "PO Box 9", "Daniel Price", "Managing member"),
      ),
      ["Pat Alvarez"],
      ["A2", "B7"],
    ],
    [
      "an entity's Parcel, through its representative",
      csv(
        row("A1", "1 Egret Run", "Maria Mendez", "1 Egret Run", "", "", "maria@example.com", "2026-03-02", "Signed form"),
        row("A1", "1 Egret Run", "Carlos Mendez"),
        row("A2", "2 Egret Run", "Pat Alvarez"),
        row("B7", "7 Ibis Lane", "Pat Alvarez", "2 Egret Run"),
        row("B8", "8 Ibis Lane", "Gus Hale", "8 Ibis Lane", "", "", "", "", "", "(239) 555-0102"),
      ),
      ["Daniel Price (for Sandpiper Holdings LLC)"],
      ["C3"],
    ],
    [
      "one of a two-Parcel owner's Parcels (nobody: Pat keeps the other)",
      csv(
        row("A1", "1 Egret Run", "Maria Mendez", "1 Egret Run", "", "", "maria@example.com", "2026-03-02", "Signed form"),
        row("A1", "1 Egret Run", "Carlos Mendez"),
        row("A2", "2 Egret Run", "Pat Alvarez"),
        row("B8", "8 Ibis Lane", "Gus Hale", "8 Ibis Lane", "", "", "", "", "", "(239) 555-0102"),
        row("C3", "3 Spoonbill Court", "Sandpiper Holdings LLC", "PO Box 9", "Daniel Price", "Managing member"),
      ),
      [],
      ["B7"],
    ],
  ])("names who loses access when it removes %s", (_case, text, names, removed) => {
    const diff = diffRoster(current, contents(text));
    expect(diff.removedParcels.map((p) => p.parcelId)).toEqual(removed);
    expect(diff.losingAccess.map(describeHolder)).toEqual(names);
    // Any removal needs confirmation, named or not.
    expect(diffRemovesAnything(diff)).toBe(true);
  });

  it("keeps access for someone who still holds through another role", () => {
    // Daniel Price also owns D1 himself, so losing Sandpiper's C3 leaves him access.
    const withDaniel = contents(
      csv(
        row("C3", "3 Spoonbill Court", "Sandpiper Holdings LLC", "PO Box 9", "Daniel Price", "Managing member"),
        row("D1", "1 Wood Stork Way", "Daniel Price"),
      ),
    );
    const diff = diffRoster(withDaniel, contents(csv(row("D1", "1 Wood Stork Way", "Daniel Price"))));
    expect(diff.removedParcels.map((p) => p.parcelId)).toEqual(["C3"]);
    expect(diff.losingAccess).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Consent after a revocation, and exports (ticket 12, D-061)
// ---------------------------------------------------------------------------

describe("a consent after a revocation", () => {
  const revoked = {
    name: "Maria Mendez",
    consentedOn: "2026-03-02",
    consentSource: "Signed consent form",
    revokedOn: "2026-11-05",
  };

  it("takes only a new signed form dated on or after the revocation", () => {
    expect(consentAfterRevocationProblem({ consentedOn: "2026-11-05", consentSource: "New signed form" }, revoked)).toBeNull();
    expect(consentAfterRevocationProblem({ consentedOn: "2026-11-09", consentSource: "Signed consent form" }, revoked)).toBeNull();
    expect(consentAfterRevocationProblem({ consentedOn: "2026-11-04", consentSource: "New signed form" }, revoked)).toBe(
      "Maria Mendez revoked e-mail consent on 2026-11-05. A notice e-mail needs a new signed consent, dated on or after the revocation.",
    );
  });

  it("refuses the revoked form itself, even when it was signed the day it was revoked", () => {
    const sameDay = { ...revoked, consentedOn: "2026-11-05" };
    expect(consentAfterRevocationProblem({ consentedOn: "2026-11-05", consentSource: "Signed consent form " }, sameDay)).not.toBeNull();
  });
});

describe("reading an upload against the Roster", () => {
  const current: RosterContents = {
    parcels: [{ parcelId: "A1", propertyAddress: "1 Egret Run", owners: ["Maria Mendez"] }],
    owners: [
      { name: "Maria Mendez", mailingAddress: "1 Egret Run", noticeEmail: null, telephone: "(239) 555-0101", representatives: [] },
    ],
  };
  const read = (text: string) => readRosterUpload(text, { today: TODAY, words: wordsFor("720"), current, revoked: [] });

  it("keeps the Roster's telephones when the file has no Telephone column", () => {
    const parsed = read("Parcel ID,Property address,Owner name,Mailing address\r\nA1,1 Egret Run,Maria Mendez,1 Egret Run");
    expect(parsed.roster?.owners[0]?.telephone).toBe("(239) 555-0101");
    expect(diffChangesAnything(diffRoster(current, parsed.roster!))).toBe(false);
  });

  it("clears a telephone left blank in a Telephone column", () => {
    const parsed = read(csv(row("A1", "1 Egret Run", "Maria Mendez")));
    expect(parsed.roster?.owners[0]?.telephone).toBeNull();
    expect(diffRoster(current, parsed.roster!).changedOwners).toEqual([{ name: "Maria Mendez", fields: ["telephone"] }]);
  });
});

describe("the Roster export", () => {
  const roster: RosterContents = {
    parcels: [
      { parcelId: "B10", propertyAddress: "10 Ibis Lane", owners: ["Sandpiper Holdings LLC"] },
      { parcelId: "B9", propertyAddress: "9 Ibis Lane", owners: ['Ann "Annie" Ray'] },
    ],
    owners: [
      {
        name: "Sandpiper Holdings LLC",
        mailingAddress: "PO Box 9\nFort Myers, FL 33908",
        noticeEmail: { address: "office@example.com", consentedOn: "2026-01-22", consentSource: "Signed form, mailed" },
        telephone: "(239) 555-0190",
        representatives: [
          { name: "Daniel Price", basis: "Managing member" },
          { name: "Ruth Price", basis: "Member, by resolution" },
        ],
      },
      { name: 'Ann "Annie" Ray', mailingAddress: "9 Ibis Lane", noticeEmail: null, telephone: null, representatives: [] },
    ],
  };

  it("writes a row per Parcel, owner and representative, in parcel-ID order, quoting where it must", () => {
    expect(rosterCsv(roster, { words: wordsFor("720"), includeContacts: false })).toBe(
      [
        "Parcel ID,Property address,Owner name,Mailing address,Representative,Representative basis",
        'B9,9 Ibis Lane,"Ann ""Annie"" Ray",9 Ibis Lane,,',
        'B10,10 Ibis Lane,Sandpiper Holdings LLC,"PO Box 9\nFort Myers, FL 33908",Daniel Price,Managing member',
        'B10,10 Ibis Lane,Sandpiper Holdings LLC,"PO Box 9\nFort Myers, FL 33908",Ruth Price,"Member, by resolution"',
        "",
      ].join("\r\n"),
    );
  });

  it("parses back to the same Roster, with contacts or without", () => {
    const withContacts = parse(rosterCsv(roster, { words: wordsFor("720"), includeContacts: true }));
    expect(withContacts.problems).toEqual([]);
    expect(diffChangesAnything(diffRoster(roster, withContacts.roster!))).toBe(false);
    const sandpiper = withContacts.roster?.owners.find((o) => o.name === "Sandpiper Holdings LLC");
    expect(sandpiper?.noticeEmail).toEqual(roster.owners[0]?.noticeEmail);
    expect(sandpiper?.telephone).toBe("(239) 555-0190");

    const without = readRosterUpload(rosterCsv(roster, { words: wordsFor("720"), includeContacts: false }), { today: TODAY, words: wordsFor("720"), current: roster, revoked: [] });
    expect(without.problems).toEqual([]);
    expect(diffChangesAnything(diffRoster(roster, without.roster!))).toBe(false);
  });

  const risky: RosterContents = {
    parcels: [
      { parcelId: "-7", propertyAddress: "+1 Egret Run", owners: ['=HYPERLINK("https://example.test","Click")'] },
      { parcelId: "C2", propertyAddress: "2 Egret Run", owners: ["@Home Trust, LLC"] },
    ],
    owners: [
      {
        name: '=HYPERLINK("https://example.test","Click")',
        mailingAddress: "-5 Elm St",
        noticeEmail: null,
        telephone: "+1 239 555 0101",
        representatives: [],
      },
      { name: "@Home Trust, LLC", mailingAddress: "2 Egret Run", noticeEmail: null, telephone: null, representatives: [{ name: "=Ann Ray", basis: "-Trustee" }] },
    ],
  };

  it("puts a ' before a cell a spreadsheet would read as a formula, quoting it where it must", () => {
    expect(rosterCsv(risky, { words: wordsFor("720"), includeContacts: true }).split("\r\n").slice(1)).toEqual([
      `'-7,'+1 Egret Run,"'=HYPERLINK(""https://example.test"",""Click"")",'-5 Elm St,,,,,,'+1 239 555 0101`,
      `C2,2 Egret Run,"'@Home Trust, LLC",2 Egret Run,'=Ann Ray,'-Trustee,,,,`,
      "",
    ]);
  });

  it("uploads an exported Roster again with nothing changed, guarded cells included", () => {
    for (const includeContacts of [true, false]) {
      const read = readRosterUpload(rosterCsv(risky, { words: wordsFor("720"), includeContacts }), { today: TODAY, words: wordsFor("720"), current: risky, revoked: [] });
      expect(read.problems).toEqual([]);
      expect(diffChangesAnything(diffRoster(risky, read.roster!)), `includeContacts: ${includeContacts}`).toBe(false);
      expect(read.roster?.owners.map((o) => o.name).sort()).toEqual(risky.owners.map((o) => o.name).sort());
    }
  });
});

describe("an export's formula guard on upload", () => {
  const cellsOf = (text: string) => readCsvTable(`Name\r\n${text}`, [{ key: "name", header: "Name", required: true }]).rows.map((r) => r.cells.name);

  it("takes off the one ' before each guarded character", () => {
    expect(cellsOf(["'=1+1", "'+1 555", "'-5 Elm St", "'@x", "'\tTabbed", "\"'\rReturn\"", "\"'=a, b\""].join("\r\n"))).toEqual([
      "=1+1",
      "+1 555",
      "-5 Elm St",
      "@x",
      "Tabbed",
      "Return",
      "=a, b",
    ]);
  });

  it("leaves a ' before anything else as it is", () => {
    expect(cellsOf(["'Tis the Season LLC", "O'Brien", "'", "'5 Elm St", "''=x"].join("\r\n"))).toEqual([
      "'Tis the Season LLC",
      "O'Brien",
      "'",
      "'5 Elm St",
      "''=x",
    ]);
  });
});
