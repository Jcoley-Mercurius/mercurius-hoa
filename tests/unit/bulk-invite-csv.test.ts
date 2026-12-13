import { describe, expect, it } from "vitest";

import { wordsFor } from "@/lib/words";
import { BULK_INVITE_TEMPLATE, personKey, readBulkInvite } from "@/server/owner-area/bulk-invite-csv";
import type { StoredRoster } from "@/server/roster/store";

/** A small Roster: Ada holds two Parcels, Bo and Cy hold one jointly, Delta LLC has a representative. */
function roster(): StoredRoster {
  const owner = (id: string, name: string, noticeEmail: string | null = null, representatives: StoredRoster["owners"][number]["representatives"] = []) => ({
    id,
    name,
    mailingAddress: "1 Main St",
    noticeEmail,
    emailConsentedOn: noticeEmail ? "2026-01-01" : null,
    emailConsentSource: noticeEmail ? "Signed consent form" : null,
    emailConsentRevokedOn: null,
    emailRevocationSource: null,
    telephone: null,
    representatives,
  });
  const parcel = (id: string, parcelId: string, removedAt: Date | null = null) => ({
    id,
    parcelId,
    propertyAddress: `${id} Heron Way`,
    removedAt,
  });
  return {
    parcels: [parcel("p1", "10-0001"), parcel("p2", "10-0002"), parcel("p3", "10-0003"), parcel("p4", "10-0004"), parcel("p5", "10-0005", new Date())],
    owners: [
      owner("ada", "Ada Ames", "ada.notice@example.test"),
      owner("bo", "Bo Banks"),
      owner("cy", "Cy Banks"),
      owner("delta", "Delta LLC", "delta@example.test", [{ id: "rep", name: "Dee Price", basis: "Managing member" }]),
    ],
    holdings: [
      { id: "h1", parcelId: "p1", ownerId: "ada" },
      { id: "h2", parcelId: "p2", ownerId: "ada" },
      { id: "h3", parcelId: "p3", ownerId: "bo" },
      { id: "h4", parcelId: "p3", ownerId: "cy" },
      { id: "h5", parcelId: "p4", ownerId: "delta" },
    ],
  };
}

function csv(...rows: string[]): string {
  return BULK_INVITE_TEMPLATE + rows.join("\r\n");
}

const NONE = new Set<string>();

describe("the bulk-invite CSV (D-146)", () => {
  it("has its own three columns, matched loosely like the Roster's", () => {
    expect(BULK_INVITE_TEMPLATE).toBe("Parcel ID,Owner name,E-mail\r\n");
    const plan = readBulkInvite("parcel_id,OWNER NAME,email\r\n10- 0003,  bo   banks ,BO@Example.test", {
      roster: roster(), words: wordsFor("720"),
      withLogin: NONE,
      invitedOpen: NONE,
    });
    expect(plan.problems).toEqual([]);
    expect(plan.invitations).toEqual([
      {
        person: { ownerId: "bo" },
        name: "Bo Banks",
        onBehalfOf: null,
        email: "bo@example.test",
        emailFrom: "file",
        replacesOpenInvitation: false,
        rows: [2],
      },
    ]);
  });

  it("falls back to the owner's notice e-mail, and invites an owner of several Parcels once", () => {
    const plan = readBulkInvite(csv("10-0001,Ada Ames,", "10-0002,Ada Ames,"), {
      roster: roster(), words: wordsFor("720"),
      withLogin: NONE,
      invitedOpen: new Set([personKey({ ownerId: "ada" })]),
    });
    expect(plan.problems).toEqual([]);
    expect(plan.invitations).toMatchObject([
      { name: "Ada Ames", email: "ada.notice@example.test", emailFrom: "notice_email", replacesOpenInvitation: true, rows: [2, 3] },
    ]);
  });

  it("takes an address given on any of a person's rows, but refuses two different ones", () => {
    expect(
      readBulkInvite(csv("10-0001,Ada Ames,", "10-0002,Ada Ames,ada@example.test"), {
        roster: roster(), words: wordsFor("720"),
        withLogin: NONE,
        invitedOpen: NONE,
      }).invitations,
    ).toMatchObject([{ email: "ada@example.test", emailFrom: "file", rows: [2, 3] }]);
    expect(
      readBulkInvite(csv("10-0001,Ada Ames,a@example.test", "10-0002,Ada Ames,b@example.test"), {
        roster: roster(), words: wordsFor("720"),
        withLogin: NONE,
        invitedOpen: NONE,
      }).problems,
    ).toEqual([{ row: 3, message: "Ada Ames is on row 2 with a different e-mail. Give them one address." }]);
  });

  it("matches an entity's representative by name, never the entity, and never uses the entity's notice e-mail", () => {
    const plan = readBulkInvite(csv("10-0004,Dee Price,dee@example.test", "10-0004,Delta LLC,", "10-0004,dee price,"), {
      roster: roster(), words: wordsFor("720"),
      withLogin: NONE,
      invitedOpen: NONE,
    });
    expect(plan.problems).toEqual([
      {
        row: 3,
        message: "Delta LLC is an entity. Name one of its representatives instead (Dee Price); each has their own login.",
      },
    ]);
    expect(plan.invitations).toMatchObject([
      { person: { representativeId: "rep" }, name: "Dee Price", onBehalfOf: "Delta LLC", rows: [2, 4] },
    ]);

    expect(
      readBulkInvite(csv("10-0004,Dee Price,"), { roster: roster(), words: wordsFor("720"), withLogin: NONE, invitedOpen: NONE }).problems,
    ).toEqual([
      { row: 2, message: "Dee Price needs an e-mail: a representative is never invited at the entity's notice e-mail." },
    ]);
  });

  it("reports every problem with its row: unknown or removed Parcels, names not on them, missing e-mails, shared addresses", () => {
    const plan = readBulkInvite(
      csv(
        "10-9999,Ada Ames,",
        "10-0005,Ada Ames,",
        "10-0003,Ada Ames,",
        "10-0003,Bo Banks,",
        "10-0003,Cy Banks,bad@",
        ",Cy Banks,",
        "10-0001,,",
        "10-0001,Ada Ames,shared@example.test",
        "10-0004,Dee Price,shared@example.test",
      ),
      { roster: roster(), words: wordsFor("720"), withLogin: NONE, invitedOpen: NONE },
    );
    expect(plan.problems).toEqual([
      { row: 2, message: "Parcel 10-9999 isn't on the Roster." },
      { row: 3, message: "Parcel 10-0005 isn't on the Roster." },
      { row: 4, message: "Ada Ames isn't an owner of Parcel 10-0003 on the Roster (Bo Banks, Cy Banks)." },
      { row: 5, message: "Bo Banks has no notice e-mail on the Roster, so this row needs an e-mail." },
      { row: 6, message: `"bad@" isn't an e-mail address.` },
      { row: 7, message: "The parcel ID is missing." },
      { row: 8, message: "The owner name is missing." },
      { row: 10, message: "shared@example.test is also Ada Ames's, on row 9. Each person needs their own login e-mail." },
    ]);
  });

  it("leaves out people who already have a login, without calling it a problem", () => {
    const plan = readBulkInvite(csv("10-0003,Bo Banks,bo@example.test", "10-0003,Cy Banks,cy@example.test"), {
      roster: roster(), words: wordsFor("720"),
      withLogin: new Set([personKey({ ownerId: "bo" })]),
      invitedOpen: NONE,
    });
    expect(plan.problems).toEqual([]);
    expect(plan.alreadyHaveLogin).toEqual([{ name: "Bo Banks", onBehalfOf: null, rows: [2] }]);
    expect(plan.invitations.map((i) => i.name)).toEqual(["Cy Banks"]);
  });

  it("refuses a file with no rows, or with columns it doesn't know", () => {
    expect(readBulkInvite(BULK_INVITE_TEMPLATE, { roster: roster(), words: wordsFor("720"), withLogin: NONE, invitedOpen: NONE }).problems).toEqual([
      { row: null, message: "The file has no rows below its header." },
    ]);
    expect(
      readBulkInvite("Parcel ID,Owner name,Telephone\r\n10-0003,Bo Banks,555", { roster: roster(), words: wordsFor("720"), withLogin: NONE, invitedOpen: NONE })
        .problems,
    ).toContainEqual({ row: 1, message: `"Telephone" isn't a column in the template.` });
  });
});
