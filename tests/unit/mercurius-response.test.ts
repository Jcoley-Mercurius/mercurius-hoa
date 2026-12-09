import { describe, expect, it } from "vitest";

import { mercuriusResponse } from "@/server/referrals/response";

/** How the Manager sees Mercurius's answer to a Referral Request (D-102, D-109). */
describe("mercuriusResponse", () => {
  const answeredAt = new Date("2026-11-18T15:00:00Z");
  const base = { withdrawn: false, noFit: null, bidDueOn: "2026-11-20" };

  it("is waiting up to and on the bid due date", () => {
    expect(mercuriusResponse({ ...base, today: "2026-11-16" })).toEqual({ kind: "waiting" });
    expect(mercuriusResponse({ ...base, today: "2026-11-20" })).toEqual({ kind: "waiting" });
  });

  it("says Mercurius has not responded once the due date has passed", () => {
    expect(mercuriusResponse({ ...base, today: "2026-11-21" })).toEqual({ kind: "not_responded" });
  });

  it("shows a no-fit answer, before or after the due date", () => {
    const noFit = { answeredAt, reason: "None nearby." };
    expect(mercuriusResponse({ ...base, noFit, today: "2026-11-19" })).toEqual({ kind: "no_fit", ...noFit });
    expect(mercuriusResponse({ ...base, noFit, today: "2026-12-01" })).toEqual({ kind: "no_fit", ...noFit });
  });

  it("shows Referrals in place of a no-fit answer or no response, even once withdrawn", () => {
    const noFit = { answeredAt, reason: "None nearby." };
    expect(mercuriusResponse({ ...base, referrals: 2, today: "2026-11-19" })).toEqual({ kind: "referred", referrals: 2 });
    expect(mercuriusResponse({ ...base, referrals: 1, noFit, today: "2026-12-01" })).toEqual({ kind: "referred", referrals: 1 });
    expect(mercuriusResponse({ ...base, referrals: 1, withdrawn: true, today: "2026-12-01" })).toEqual({
      kind: "referred",
      referrals: 1,
    });
  });

  it("expects nothing once withdrawn", () => {
    expect(mercuriusResponse({ ...base, withdrawn: true, today: "2026-12-01" })).toEqual({ kind: "withdrawn" });
    expect(
      mercuriusResponse({ ...base, withdrawn: true, noFit: { answeredAt, reason: null }, today: "2026-12-01" }),
    ).toEqual({ kind: "withdrawn" });
  });
});
