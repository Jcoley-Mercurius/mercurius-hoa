import { describe, expect, it } from "vitest";

import { wordsFor } from "@/lib/words";
import { ownershipStatement } from "@/server/owner-area/statement";

describe("ownershipStatement", () => {
  it("names the one Parcel an owner holds", () => {
    expect(ownershipStatement({ associationName: "Heron Reach", words: wordsFor("720"), onBehalfOf: null, parcelIds: ["99-1.0010"] })).toBe(
      "I own Parcel 99-1.0010 and request access to the Heron Reach Owner Area.",
    );
  });

  it("names every Parcel of an owner of several", () => {
    expect(ownershipStatement({ associationName: "Heron Reach", words: wordsFor("720"), onBehalfOf: null, parcelIds: ["A", "B"] })).toBe(
      "I own Parcels A and B and request access to the Heron Reach Owner Area.",
    );
    expect(ownershipStatement({ associationName: "Heron Reach", words: wordsFor("720"), onBehalfOf: null, parcelIds: ["A", "B", "C"] })).toBe(
      "I own Parcels A, B and C and request access to the Heron Reach Owner Area.",
    );
  });

  it("has a representative request access on the entity's behalf, with their basis", () => {
    expect(
      ownershipStatement({
        associationName: "Heron Reach", words: wordsFor("720"),
        onBehalfOf: { name: "Sandpiper Holdings LLC", basis: "Managing member" },
        parcelIds: ["A"],
      }),
    ).toBe(
      "I act for Sandpiper Holdings LLC (Managing member), which owns Parcel A, and request access to the Heron Reach Owner Area on its behalf.",
    );
  });
});
