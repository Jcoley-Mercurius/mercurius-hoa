import { describe, expect, it } from "vitest";

import { consoleResendRefusal } from "@/server/staff-console/associations";

/** Which invitations staff may send a new link for from the Staff Console (D-238). */
describe("sending a new link from the Staff Console", () => {
  const fictional = { canSignIn: false };
  const real = { canSignIn: true };

  it("is allowed for a waiting or expired invitation while no Manager can sign in", () => {
    expect(consoleResendRefusal({ status: "open" }, [])).toBeNull();
    expect(consoleResendRefusal({ status: "expired" }, [])).toBeNull();
  });

  it("counts a demo's fictional Manager as no Manager who can sign in (D-175)", () => {
    expect(consoleResendRefusal({ status: "open" }, [fictional])).toBeNull();
  });

  it("is theirs from the Workspace once a Manager can sign in", () => {
    expect(consoleResendRefusal({ status: "open" }, [fictional, real])).toMatch(/Manager who can sign in/);
  });

  it("is refused for an invitation accepted, replaced or withdrawn by a change of Management Firm", () => {
    expect(consoleResendRefusal({ status: "accepted" }, [])).toMatch(/accepted/);
    expect(consoleResendRefusal({ status: "replaced" }, [])).toMatch(/newer invitation/);
    expect(consoleResendRefusal({ status: "withdrawn" }, [])).toMatch(/never resent/);
  });
});
