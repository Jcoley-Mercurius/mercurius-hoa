import { describe, expect, it } from "vitest";

import { checkDemoOwner, databaseProjectRef, demoOwnerPasswordProblem } from "@/server/demo/owner-password";

const REF = "abcdefghijklmnopqrst";

describe("which project a DATABASE_URL names", () => {
  it("reads the transaction pooler's user and the direct host", () => {
    expect(databaseProjectRef(`postgresql://postgres.${REF}:secret@aws-0-us-east-1.pooler.supabase.com:6543/postgres`)).toBe(REF);
    expect(databaseProjectRef(`postgres://postgres:secret@db.${REF}.supabase.co:5432/postgres`)).toBe(REF);
  });

  it("names no project for anything else, so the script refuses it", () => {
    expect(databaseProjectRef("postgres://postgres:postgres@127.0.0.1:54422/postgres")).toBeNull();
    expect(databaseProjectRef(`https://postgres.${REF}@example.com/`)).toBeNull();
    expect(databaseProjectRef("not a url")).toBeNull();
    expect(databaseProjectRef(`postgres://postgres.${REF}x:secret@pooler.supabase.com/postgres`)).toBeNull();
  });
});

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
