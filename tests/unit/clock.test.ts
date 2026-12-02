import { describe, expect, it } from "vitest";

import { addBusinessDays, addDays, isBusinessDay, localDate, localInstant } from "@/server/clock/calendar";
import { FakeClock } from "@/server/clock/clock";

const EASTERN = "America/New_York";

describe("FakeClock", () => {
  it("stands still until it is set or advanced", () => {
    const clock = new FakeClock(new Date("2026-11-16T19:00:00Z"));
    expect(clock.now().toISOString()).toBe("2026-11-16T19:00:00.000Z");
    expect(clock.now().toISOString()).toBe("2026-11-16T19:00:00.000Z");

    clock.advance(60_000);
    expect(clock.now().toISOString()).toBe("2026-11-16T19:01:00.000Z");

    clock.set(new Date("2027-01-01T00:00:00Z"));
    expect(clock.now().toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("hands out copies, so callers can't move it", () => {
    const clock = new FakeClock(new Date("2026-11-16T19:00:00Z"));
    clock.now().setUTCFullYear(1999);
    expect(clock.now().toISOString()).toBe("2026-11-16T19:00:00.000Z");
  });
});

describe("addDays", () => {
  it("keeps the local wall-clock time across a daylight-saving change", () => {
    // 2026-11-01 is the autumn change in US Eastern: 18:30 EDT is 22:30Z, 18:30 EST is 23:30Z.
    expect(addDays(new Date("2026-10-30T22:30:00Z"), 3, EASTERN).toISOString()).toBe("2026-11-02T23:30:00.000Z");
    expect(addDays(new Date("2026-11-16T19:00:00Z"), -90, EASTERN).toISOString()).toBe("2026-08-18T18:00:00.000Z");
  });
});

describe("localInstant", () => {
  it.each([
    ["an evening in EST", "2026-11-23", "18:30", EASTERN, "2026-11-23T23:30:00.000Z"],
    ["an evening in EDT", "2026-07-15", "19:00", EASTERN, "2026-07-15T23:00:00.000Z"],
    ["an evening in CST", "2026-11-23", "18:30", "America/Chicago", "2026-11-24T00:30:00.000Z"],
    // 2:30 am on 8 March 2026 is skipped in US Eastern; it reads as 3:30 am EDT.
    ["a time the spring change skips", "2026-03-08", "02:30", EASTERN, "2026-03-08T07:30:00.000Z"],
    // 1:30 am on 1 November 2026 happens twice; it reads as the first, in EDT.
    ["a time the autumn change repeats", "2026-11-01", "01:30", EASTERN, "2026-11-01T05:30:00.000Z"],
  ])("%s", (_label, date, time, zone, expected) => {
    expect(localInstant(date, time, zone).toISOString()).toBe(expected);
  });

  it("localDate reads the date back in the zone, not in UTC", () => {
    // 00:30Z on the 24th is still the evening of the 23rd in Florida.
    expect(localDate(new Date("2026-11-24T00:30:00Z"), EASTERN)).toBe("2026-11-23");
    expect(localDate(new Date("2026-11-24T05:30:00Z"), EASTERN)).toBe("2026-11-24");
  });
});

describe("business days", () => {
  it.each([
    ["Monday", "2026-11-16T15:00:00Z", true],
    ["Friday", "2026-11-20T15:00:00Z", true],
    ["Saturday", "2026-11-21T15:00:00Z", false],
    ["Sunday", "2026-11-22T15:00:00Z", false],
    // 01:00Z on Saturday is still Friday evening in US Eastern.
    ["Friday evening in Florida", "2026-11-21T01:00:00Z", true],
    // Thanksgiving is a business day: there are no holidays (D-131).
    ["a holiday", "2026-11-26T15:00:00Z", true],
  ])("%s is a business day: %s", (_label, instant, expected) => {
    expect(isBusinessDay(new Date(instant), EASTERN)).toBe(expected);
  });

  it.each([
    ["Thursday + 1 is Friday", "2026-11-19T15:00:00Z", 1, "2026-11-20T15:00:00.000Z"],
    ["Friday + 1 is Monday", "2026-11-20T15:00:00Z", 1, "2026-11-23T15:00:00.000Z"],
    ["Friday + 5 is the next Friday", "2026-11-20T15:00:00Z", 5, "2026-11-27T15:00:00.000Z"],
    ["Saturday + 1 is Monday", "2026-11-21T15:00:00Z", 1, "2026-11-23T15:00:00.000Z"],
    ["Monday - 1 is Friday", "2026-11-23T15:00:00Z", -1, "2026-11-20T15:00:00.000Z"],
    ["+ 0 stays put", "2026-11-21T15:00:00Z", 0, "2026-11-21T15:00:00.000Z"],
  ])("%s", (_label, instant, days, expected) => {
    expect(addBusinessDays(new Date(instant), days, EASTERN).toISOString()).toBe(expected);
  });

  it("refuses part days", () => {
    expect(() => addBusinessDays(new Date(), 1.5, EASTERN)).toThrow(RangeError);
  });
});
