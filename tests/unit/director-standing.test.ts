import { describe, expect, it } from "vitest";

import { describeStanding } from "@/app/workspace/associations/[associationId]/documents/describe";

/**
 * How a director's entry reads its standing (D-093): a condominium director's
 * two documents each renew on their own, so a certified condominium entry gives
 * each one's date and renewal date (D-286, D-288). Chapter 720 is unchanged.
 */
describe("a director's standing on their entry", () => {
  it("gives a certified Chapter 720 director's education certificate date and renewal", () => {
    expect(describeStanding({ kind: "certified", certifiedOn: "2023-05-10", renewalDueOn: "2027-05-10" })).toBe(
      "Certified May 10, 2023. Renewal due May 10, 2027",
    );
  });

  it("gives a certified condominium director's written certification and education certificate, each with its own renewal", () => {
    expect(
      describeStanding({
        kind: "certified",
        certifiedOn: "2026-10-20",
        renewalDueOn: "2033-10-20",
        written: { on: "2026-10-10", renewalDueOn: "2033-10-10" },
      }),
    ).toBe(
      "Certified. Written certification October 10, 2026, renewal due October 10, 2033. " +
        "Education certificate October 20, 2026, renewal due October 20, 2033",
    );
  });

  it("still names what a pending director needs", () => {
    expect(describeStanding({ kind: "pending", dueOn: "2027-01-05" })).toBe("Pending: certificate due January 5, 2027");
    expect(describeStanding({ kind: "pending", dueOn: "2027-01-05", missing: ["written_certification"] })).toBe(
      "Pending: written certification due January 5, 2027",
    );
  });
});
