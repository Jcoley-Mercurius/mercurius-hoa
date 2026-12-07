import { describe, expect, it } from "vitest";

import {
  DEFAULT_SHARE_LINK_EXPIRY,
  hashShareLinkToken,
  isShareLinkExpiry,
  isShareLinkTokenShaped,
  newShareLinkToken,
  SHARE_LINK_EXPIRIES,
  shareLinkExpiresOn,
  shareLinkStatus,
} from "@/server/board-packets/share-link";

/** A Board Packet share link's rules (D-055, D-127). */

describe("a share link's expiry", () => {
  it("defaults to 7 days after the meeting, offered first", () => {
    expect(DEFAULT_SHARE_LINK_EXPIRY).toBe("seven_days_after");
    expect(SHARE_LINK_EXPIRIES.map((option) => option.label)).toEqual([
      "7 days after the meeting",
      "On the meeting date",
      "30 days after the meeting",
    ]);
  });

  it("is the meeting date, or 7 or 30 days after it, across a month and a year", () => {
    expect(shareLinkExpiresOn("2026-12-14", "meeting_date")).toBe("2026-12-14");
    expect(shareLinkExpiresOn("2026-12-28", "seven_days_after")).toBe("2027-01-04");
    expect(shareLinkExpiresOn("2027-02-10", "thirty_days_after")).toBe("2027-03-12");
  });

  it("accepts only the three choices", () => {
    expect(isShareLinkExpiry("thirty_days_after")).toBe(true);
    expect(isShareLinkExpiry("never")).toBe(false);
  });
});

describe("a share link's status", () => {
  it("opens through its last day, and is expired the day after", () => {
    expect(shareLinkStatus({ expiresOn: "2026-12-21", turnedOff: false }, "2026-12-21")).toBe("open");
    expect(shareLinkStatus({ expiresOn: "2026-12-21", turnedOff: false }, "2026-12-22")).toBe("expired");
  });

  it("is turned off from the moment a Manager turns it off, expired or not", () => {
    expect(shareLinkStatus({ expiresOn: "2026-12-21", turnedOff: true }, "2026-12-01")).toBe("turned_off");
    expect(shareLinkStatus({ expiresOn: "2026-12-21", turnedOff: true }, "2027-01-01")).toBe("turned_off");
  });
});

describe("a share link's token", () => {
  it("is 128 random bits, URL-safe, and different each time", () => {
    const token = newShareLinkToken();
    expect(isShareLinkTokenShaped(token)).toBe(true);
    expect(Buffer.from(token, "base64url")).toHaveLength(16);
    expect(newShareLinkToken()).not.toBe(token);
  });

  it("is kept as its SHA-256, which doesn't contain it", () => {
    // FIPS 180-2's test vector.
    expect(hashShareLinkToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    const token = newShareLinkToken();
    expect(hashShareLinkToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashShareLinkToken(token)).not.toContain(token);
  });

  it("is recognised by its shape before the database is asked", () => {
    expect(isShareLinkTokenShaped("A".repeat(22))).toBe(true);
    expect(isShareLinkTokenShaped("A".repeat(21))).toBe(false);
    expect(isShareLinkTokenShaped(`${"A".repeat(21)}/`)).toBe(false);
  });
});
