import { afterEach, describe, expect, it, vi } from "vitest";

import { SHARED_MAILBOX_REFUSAL } from "@/server/people/addresses";
import { staffLoginProblem } from "@/server/staff-console/logins";
import { checkNewStaffInvitation } from "@/server/staff-console/staff-invitations";

const PASSWORD = "a long enough passphrase";

describe("a shared Mercurius mailbox is never a staff login (D-292)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is refused as the first staff login, at every approved domain", () => {
    vi.stubEnv("MERCURIUS_EMAIL_DOMAINS", "mercuriusmarketplace.com,mercuriuscommunities.com,mercuriushoa.com");
    for (const email of ["help@mercuriuscommunities.com", "Referrals@MercuriusHOA.com", "staff@mercuriusmarketplace.com"]) {
      expect(staffLoginProblem({ name: "Team", email, password: PASSWORD })).toBe(SHARED_MAILBOX_REFUSAL);
    }
    expect(staffLoginProblem({ name: "Josh", email: "josh@mercuriuscommunities.com", password: PASSWORD })).toBeNull();
  });

  it("is refused as an invited colleague", () => {
    vi.stubEnv("MERCURIUS_EMAIL_DOMAINS", "mercuriuscommunities.com");
    expect(checkNewStaffInvitation({ name: "Sales", email: "sales@mercuriuscommunities.com" })).toEqual({
      email: SHARED_MAILBOX_REFUSAL,
    });
    expect(checkNewStaffInvitation({ name: "Pat", email: "pat@mercuriuscommunities.com" })).toEqual({});
  });

  it("is only a mailbox at a Mercurius domain: help@ elsewhere is still refused for not being Mercurius", () => {
    vi.stubEnv("MERCURIUS_EMAIL_DOMAINS", "mercuriuscommunities.com");
    expect(staffLoginProblem({ name: "Help", email: "help@test.invalid", password: PASSWORD })).toBe(
      "A staff login needs a Mercurius e-mail address (D-126).",
    );
  });
});
