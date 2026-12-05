import { describe, expect, it } from "vitest";

import { isShown, lastDayShown, type PostedItem } from "@/server/owner-area/visibility";

/**
 * The Owner Area visibility rules. Notices (D-081): a Notice is
 * shown for 12 months after its meeting, and a withdrawn one until the meeting
 * date. Days are calendar dates in the Association's time zone.
 */

const notice = (meetingDate: string, withdrawn = false): PostedItem => ({ kind: "notice", meetingDate, withdrawn });

describe("lastDayShown for a Notice", () => {
  it.each([
    ["an ordinary meeting", "2026-10-12", false, "2027-10-12"],
    ["a meeting on the last day of a month", "2026-08-31", false, "2027-08-31"],
    ["a meeting on 29 February", "2028-02-29", false, "2029-02-28"],
    ["a meeting at the turn of the year", "2026-12-31", false, "2027-12-31"],
    ["a withdrawn Notice", "2026-10-12", true, "2026-10-12"],
  ])("%s on %s (withdrawn: %s) is shown through %s", (_case, meetingDate, withdrawn, last) => {
    expect(lastDayShown(notice(meetingDate, withdrawn))).toBe(last);
  });
});

describe("isShown for a Notice", () => {
  it.each([
    ["before the meeting", "2026-10-12", false, "2026-10-01", true],
    ["on the meeting date", "2026-10-12", false, "2026-10-12", true],
    ["the day after", "2026-10-12", false, "2026-10-13", true],
    ["on the last day of the 12 months", "2026-10-12", false, "2027-10-12", true],
    ["the day after the 12 months", "2026-10-12", false, "2027-10-13", false],
    ["withdrawn, before the meeting", "2026-10-12", true, "2026-10-01", true],
    ["withdrawn, on the meeting date", "2026-10-12", true, "2026-10-12", true],
    ["withdrawn, the day after the meeting", "2026-10-12", true, "2026-10-13", false],
  ])("%s: meeting %s (withdrawn: %s), today %s → %s", (_case, meetingDate, withdrawn, today, shown) => {
    expect(isShown(notice(meetingDate, withdrawn), today)).toBe(shown);
  });
});

/**
 * A Published Bid List is shown for 12 months after the close of bidding it
 * lists (D-046; § 720.303(4)(b)1.e).
 */
const bidList = (closedOn: string): PostedItem => ({ kind: "bid_list", closedOn });

describe("a Bid List", () => {
  it.each([
    ["an ordinary close", "2026-11-17", "2027-11-17"],
    ["a close on 29 February", "2028-02-29", "2029-02-28"],
    ["a close on the last day of the year", "2026-12-31", "2027-12-31"],
  ])("%s on %s is shown through %s", (_case, closedOn, last) => {
    expect(lastDayShown(bidList(closedOn))).toBe(last);
  });

  it.each([
    ["on the close date", "2026-11-17", true],
    ["on the last day of the 12 months", "2027-11-17", true],
    ["the day after the 12 months", "2027-11-18", false],
  ])("closed 2026-11-17, %s (%s) → %s", (_case, today, shown) => {
    expect(isShown(bidList("2026-11-17"), today)).toBe(shown);
  });
});

/**
 * Ticket 22: a Contract is on the executory-contracts list from its start date
 * through its end date, or for as long as it has no fixed end date (D-047, D-086).
 */
describe("a Contract on the executory-contracts list", () => {
  const contract = (startsOn: string, endsOn: string | null): PostedItem => ({ kind: "contract", startsOn, endsOn });

  it.each([
    ["2026-01-15", false, "the day before it starts"],
    ["2026-01-16", true, "the day it starts"],
    ["2027-01-15", true, "its end date"],
    ["2027-01-16", false, "the day after it ends"],
  ])("on %s is shown: %s (%s)", (today, shown) => {
    expect(isShown(contract("2026-01-16", "2027-01-15"), today)).toBe(shown);
  });

  it("with no fixed end date stays from its start, and has no last day", () => {
    expect(lastDayShown(contract("2023-11-16", null))).toBeNull();
    expect(isShown(contract("2023-11-16", null), "2023-11-15")).toBe(false);
    expect(isShown(contract("2023-11-16", null), "2040-01-01")).toBe(true);
  });
});
