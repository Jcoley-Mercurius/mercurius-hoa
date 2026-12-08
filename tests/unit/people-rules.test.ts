import { describe, expect, it } from "vitest";

import { withheldAsDemonstration } from "@/server/mail/outbox";
import { isFictionalAddress, isMercuriusAddress, normaliseEmail } from "@/server/people/addresses";
import { invitationExpiry, invitationStatus, managerInvitationStatus } from "@/server/people/invitation-status";
import { readCode } from "@/server/people/sign-in";
import { describeWait, secondsToWait } from "@/server/people/throttle";

const T = new Date("2026-11-16T15:00:00Z");
const seconds = (n: number) => new Date(T.getTime() + n * 1000);
/** `count` failures, newest first, the latest at T. */
const failures = (count: number) => Array.from({ length: count }, (_, i) => seconds(-i));

describe("the wait after failures (D-126: slow down, never lock)", () => {
  it.each([
    [0, 0],
    [4, 0],
    [5, 15],
    [6, 30],
    [7, 60],
    [8, 120],
    [9, 240],
    [10, 300],
    [40, 300],
  ])("after %i failures waits %i seconds", (count, wait) => {
    expect(secondsToWait(failures(count), T)).toBe(wait);
  });

  it("counts down from the latest failure and ends", () => {
    expect(secondsToWait(failures(6), seconds(10))).toBe(20);
    expect(secondsToWait(failures(6), seconds(30))).toBe(0);
    expect(secondsToWait(failures(40), seconds(300))).toBe(0);
  });

  it("describes a wait in words", () => {
    expect(describeWait(1)).toBe("1 second");
    expect(describeWait(30)).toBe("30 seconds");
    expect(describeWait(240)).toBe("4 minutes");
  });
});

describe("the one code box (D-164)", () => {
  it.each([
    ["123456", { kind: "totp", code: "123456" }],
    [" 123 456 ", { kind: "totp", code: "123456" }],
    ["123-456", { kind: "totp", code: "123456" }],
    ["AbC12-dE345", { kind: "backup", code: "AbC12-dE345" }],
    ["AbC12dE345", { kind: "backup", code: "AbC12-dE345" }],
    ["12345", null],
    ["", null],
    ["not a code!", null],
  ])("reads %j", (raw, expected) => {
    expect(readCode(raw)).toEqual(expected);
  });
});

describe("invitation status (D-068)", () => {
  const expiresAt = invitationExpiry(T);

  it("lasts exactly 7 days", () => {
    expect(expiresAt.toISOString()).toBe("2026-11-23T15:00:00.000Z");
    expect(invitationStatus({ expiresAt, accepted: false, replaced: false }, seconds(7 * 86400 - 1))).toBe("open");
    expect(invitationStatus({ expiresAt, accepted: false, replaced: false }, seconds(7 * 86400))).toBe("expired");
  });

  it("is accepted or replaced whatever the time", () => {
    expect(invitationStatus({ expiresAt, accepted: true, replaced: false }, seconds(30 * 86400))).toBe("accepted");
    expect(invitationStatus({ expiresAt, accepted: false, replaced: true }, T)).toBe("replaced");
  });

  it("for a Manager, is withdrawn by a later change of Management Firm unless already accepted (D-067)", () => {
    const facts = { expiresAt, accepted: false, replaced: false, withdrawn: true };
    expect(managerInvitationStatus(facts, T)).toBe("withdrawn");
    expect(managerInvitationStatus({ ...facts, replaced: true }, seconds(30 * 86400))).toBe("withdrawn");
    expect(managerInvitationStatus({ ...facts, accepted: true }, T)).toBe("accepted");
    expect(managerInvitationStatus({ ...facts, withdrawn: false }, seconds(7 * 86400))).toBe("expired");
  });
});

describe("demo e-mail (D-151)", () => {
  it.each([
    [false, "anyone@bayline.example.com", "other", false],
    [true, "presenter@mercuriusmarketplace.com", "manager", false],
    [true, "dana.whitfield@bayline.example.com", "manager", true],
    [true, "owner@gmail.com", "other", true],
  ] as const)("demo %s, to %s as %s: withheld %s", (demo, to, audience, withheld) => {
    expect(withheldAsDemonstration({ demo, to, audience })).toBe(withheld);
  });
});

describe("addresses", () => {
  it("normalises an e-mail address or rejects it", () => {
    expect(normaliseEmail("  Dana@Example.COM ")).toBe("dana@example.com");
    expect(normaliseEmail("not an address")).toBeNull();
  });

  it("knows a Mercurius address, including subdomains, and nothing that merely contains it", () => {
    expect(isMercuriusAddress("a@mercuriusmarketplace.com", ["mercuriusmarketplace.com"])).toBe(true);
    expect(isMercuriusAddress("a@sales.mercuriusmarketplace.com", ["mercuriusmarketplace.com"])).toBe(true);
    expect(isMercuriusAddress("a@notmercuriusmarketplace.com", ["mercuriusmarketplace.com"])).toBe(false);
  });

  it("knows a fictional address", () => {
    expect(isFictionalAddress("dana@bayline.example.com")).toBe(true);
    expect(isFictionalAddress("dana@example.community")).toBe(false);
  });
});
