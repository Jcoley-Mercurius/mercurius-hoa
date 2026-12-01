import { describe, expect, it } from "vitest";

import { defaultTimeZone, FLORIDA_COUNTIES, floridaCounty } from "@/server/associations/florida-counties";

describe("Florida counties", () => {
  it("lists all 67, once each", () => {
    expect(new Set(FLORIDA_COUNTIES).size).toBe(67);
  });

  it.each([
    ["Lee", "Lee"],
    ["lee county", "Lee"],
    ["Miami Dade", "Miami-Dade"],
    ["Saint Johns", "St. Johns"],
    ["st lucie", "St. Lucie"],
    ["Desoto", "DeSoto"],
    ["Cook", null],
  ])("%s → %s", (name, expected) => {
    expect(floridaCounty(name)).toBe(expected);
  });

  it.each([
    ["Lee", "America/New_York"],
    ["Escambia", "America/Chicago"],
    ["Bay", "America/Chicago"],
    ["Franklin", "America/New_York"],
    ["Gulf", "America/New_York"],
  ] as const)("%s defaults to %s", (county, zone) => {
    expect(defaultTimeZone(county)).toBe(zone);
  });
});
