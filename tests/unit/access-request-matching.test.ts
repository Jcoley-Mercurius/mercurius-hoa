import { describe, expect, it } from "vitest";

import { streetKey, suggestPeople, type MatchablePerson } from "@/server/owner-area/access-request-matching";
import { businessDaysSince } from "@/server/owner-area/access-requests";

const person = (name: string, address: string, onBehalfOf: MatchablePerson["onBehalfOf"] = null): MatchablePerson => ({
  key: `owner:${name}`,
  name,
  onBehalfOf,
  parcels: [{ parcelId: `P-${address}`, propertyAddress: `${address}, Fort Myers, FL 33908` }],
});

const ROSTER = [
  person("Gordon Galloway", "4789 Wood Stork Way"),
  person("Naomi Galloway", "4789 Wood Stork Way"),
  person("Harold Lindqvist", "4721 Ibis Lane"),
  person("Daniel Price", "4317 Egret Run", { name: "Sandpiper Holdings LLC", basis: "Managing member" }),
  person("Gordon Abernathy", "4501 Heron Reach Boulevard"),
];

describe("suggesting who on the Roster an Access Request is from (D-058)", () => {
  it("puts a clean match on name and address first, then the joint owner at the same address", () => {
    const suggestions = suggestPeople({ name: "  gordon  GALLOWAY ", propertyAddress: "4789 Wood Stork Way" }, ROSTER);
    expect(suggestions.map((s) => [s.person.name, s.clean, s.sameSurname])).toEqual([
      ["Gordon Galloway", true, false],
      ["Naomi Galloway", false, true],
    ]);
  });

  it("suggests the owner at a tenant's address, without a name match", () => {
    expect(suggestPeople({ name: "Jordan Pike", propertyAddress: "4721 Ibis Ln, Fort Myers" }, ROSTER)).toMatchObject([
      { person: { name: "Harold Lindqvist" }, name: null, sameSurname: false, clean: false, parcel: { parcelId: "P-4721 Ibis Lane" } },
    ]);
  });

  it("matches a name elsewhere, an entity's name, and a middle name", () => {
    expect(suggestPeople({ name: "Gordon J. Abernathy", propertyAddress: "1 Nowhere Road" }, ROSTER)).toMatchObject([
      { person: { name: "Gordon Abernathy" }, name: "exact", parcel: null, clean: false },
    ]);
    expect(suggestPeople({ name: "Sandpiper Holdings, LLC", propertyAddress: "4317 Egret Run" }, ROSTER)).toMatchObject([
      { person: { name: "Daniel Price" }, name: "entity", clean: true },
    ]);
  });

  it("suggests nobody for an unknown name at an unknown address", () => {
    expect(suggestPeople({ name: "Nobody Here", propertyAddress: "9 Elsewhere Street" }, ROSTER)).toEqual([]);
  });

  it("reads addresses by their street part, ignoring case, punctuation and common abbreviations", () => {
    expect(streetKey("4501 Heron Reach Boulevard, Fort Myers, FL 33908")).toBe("4501 heron reach blvd");
    expect(streetKey("4501 heron reach blvd.")).toBe("4501 heron reach blvd");
    expect(streetKey("12 North Ibis Court\nFort Myers")).toBe("12 n ibis ct");
    expect(streetKey("  ")).toBe("");
  });
});

describe("how long a request has waited (D-058)", () => {
  const NY = "America/New_York";
  it("counts business days after the day it was received", () => {
    // Monday 2026-11-16 received; Monday 2026-11-23 is five business days later.
    expect(businessDaysSince("2026-11-16", new Date("2026-11-16T20:00:00Z"), NY)).toBe(0);
    expect(businessDaysSince("2026-11-16", new Date("2026-11-23T15:00:00Z"), NY)).toBe(5);
    expect(businessDaysSince("2026-11-16", new Date("2026-11-24T15:00:00Z"), NY)).toBe(6);
    // Received on a Saturday: the weekend doesn't count.
    expect(businessDaysSince("2026-11-21", new Date("2026-11-23T15:00:00Z"), NY)).toBe(1);
  });
});
