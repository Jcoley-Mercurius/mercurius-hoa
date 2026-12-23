import { describe, expect, it } from "vitest";

import { checkDemoOwner, DemoOwnerOutcomeUnknown, demoOwnerPasswordProblem, failureReport } from "@/server/demo/owner-password";

describe("the new password", () => {
  it("takes 12 to 128 characters, like every login", () => {
    expect(demoOwnerPasswordProblem("short")).toMatch(/at least 12/);
    expect(demoOwnerPasswordProblem("x".repeat(129))).toMatch(/at most 128/);
    expect(demoOwnerPasswordProblem("a long enough passphrase")).toBeNull();
  });
});

describe("the login it may change", () => {
  it("refuses any address that isn't a fictional one, before reading the database", async () => {
    const client = {
      query: () => {
        throw new Error("read the database");
      },
    } as unknown as Parameters<typeof checkDemoOwner>[0];
    for (const email of ["jcoley@mercuriusmarketplace.com", "owner@test.invalid", "not an address"]) {
      expect(await checkDemoOwner(client, { email, name: "Pat Alvarez" })).toEqual({
        kind: "refused",
        reasons: ["Only a fictional demo login, at example.com, can be changed here (D-150)."],
      });
    }
  });
});

describe("what a failed run says", () => {
  it("says the outcome is unknown when the connection was lost while saving, never that nothing was written", () => {
    const said = failureReport(new DemoOwnerOutcomeUnknown(), true).join("\n");
    expect(said).toMatch(/UNKNOWN: .*may or may not have been saved/);
    expect(said).toMatch(/Don't run this again yet/);
    expect(said).not.toMatch(/nothing was written|rolled back/i);
  });

  it("says nothing was written after any other failure, without the connection string", () => {
    const said = failureReport(new Error("can't use postgresql://postgres:made-up@db.example/postgres"), true).join("\n");
    expect(said).toMatch(/nothing was written/);
    expect(said).not.toMatch(/made-up/);
  });
});
