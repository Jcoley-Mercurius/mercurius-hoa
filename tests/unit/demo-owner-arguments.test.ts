import { spawnSync } from "node:child_process";

import { describe, expect, it } from "vitest";

const REF = "abcdefghijklmnopqrst";
const SECRET = "made-up-secret-value";

/** Runs the script itself, with no terminal (without -s, npm prints the command it was given before this starts): everything it prints, and its exit code. */
function run(...args: string[]) {
  const { stdout, stderr, status } = spawnSync(process.execPath, ["--import", "tsx", "scripts/set-demo-owner-password.ts", ...args], {
    encoding: "utf8",
    input: "",
  });
  return { said: stdout + stderr, status };
}

describe("a secret typed as an argument by mistake", () => {
  it.each([
    ["a password option", ["--project-ref", REF, `--password=${SECRET}`]],
    ["a password as its own argument", ["--project-ref", REF, "--password", SECRET]],
    ["a database address", [`postgresql://postgres.${REF}:${SECRET}@aws-0-us-east-1.pooler.supabase.com:6543/postgres`]],
    ["a database address as the project", ["--project-ref", `postgresql://postgres:${SECRET}@db.${REF}.supabase.co/postgres`]],
  ])("is never printed back: %s", (_, args) => {
    const { said, status } = run(...args);
    expect(status).toBe(1);
    expect(said).toContain("Usage: npm run -s demo:pat-password");
    expect(said).toContain("Nothing was written.");
    expect(said).not.toContain(SECRET);
    expect(said).not.toContain("--password");
    expect(said).toContain("npm or your shell may have shown or kept it");
  });
});
