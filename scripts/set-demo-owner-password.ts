/**
 * Sets the password of Pat Alvarez's demo Owner Area login (D-150), once, when
 * nobody holds it: the seed was run without SEED_PAT_ALVAREZ_PASSWORD (#75).
 *
 *   npm run -s demo:pat-password -- --project-ref <ref> --preflight
 *   npm run -s demo:pat-password -- --project-ref <ref>
 *
 * It asks for the database's DATABASE_URL, and then the new password, in hidden
 * prompts. It never takes either from its arguments, the environment or a file,
 * and never prints them. The connection string must name the project given as
 * --project-ref.
 *
 * --preflight runs every check in a read-only transaction and writes nothing.
 * Without it, the same checks run again inside the write's own transaction, and
 * the change needs a typed phrase. It refuses, writing nothing, unless
 * pat.alvarez@example.com is exactly one login named Pat Alvarez, able to sign in,
 * with one password, that reaches only demo Associations.
 */
import { createInterface } from "node:readline/promises";

import {
  databaseProjectRef,
  DemoOwnerRefused,
  demoOwnerPasswordProblem,
  preflightDemoOwner,
  setDemoOwnerPassword,
  type DemoOwnerCheck,
} from "@/server/demo/owner-password";
import { PAT_ALVAREZ, PAT_ALVAREZ_EMAIL } from "@/seed/heron-reach-roster";

const LOGIN = { email: PAT_ALVAREZ_EMAIL, name: PAT_ALVAREZ };
const PHRASE = "set pat alvarez password";
const USAGE = "Usage: npm run -s demo:pat-password -- --project-ref <ref> [--preflight]";

function parseArguments(args: string[]): { projectRef: string; preflight: boolean } {
  let projectRef = "";
  let preflight = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--preflight") preflight = true;
    else if (arg === "--project-ref" && args[i + 1]) projectRef = args[++i]!;
    else throw new Error(`${USAGE}\n"${arg}" isn't one of its options.`);
  }
  if (!/^[a-z0-9]{20}$/.test(projectRef)) throw new Error(USAGE);
  return { projectRef, preflight };
}

/** Reads a line from the terminal without showing it. Refuses when not a terminal. */
async function askHidden(prompt: string): Promise<string> {
  const { stdin, stderr } = process;
  if (!stdin.isTTY) throw new Error("Run this in a terminal: it asks for secrets without showing them.");
  stderr.write(`${prompt} `);
  return new Promise((resolve, reject) => {
    let value = "";
    const finish = (error?: Error) => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      stderr.write("\n");
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: string) => {
      // A terminal may wrap a paste in bracketed-paste markers.
      for (const ch of chunk.replace(/\x1b\[20[01]~/g, "")) {
        if (ch === "\r" || ch === "\n") return finish();
        if (ch === "\u0003" || ch === "\u0004") return finish(new Error("Stopped: nothing was written."));
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else if (ch >= " ") value += ch;
      }
    };
    stdin.setEncoding("utf8");
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

async function askVisible(prompt: string): Promise<string> {
  const lines = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await lines.question(`${prompt} `)).trim();
  } finally {
    lines.close();
  }
}

function report(check: DemoOwnerCheck): void {
  if (check.kind === "refused") {
    console.log("✗ Refused, and nothing was written:");
    for (const reason of check.reasons) console.log(`  - ${reason}`);
    return;
  }
  const { demoAssociations, sessions, twoFactorEnabled } = check.facts;
  console.log(
    `✓ ${LOGIN.email} (${LOGIN.name}) is one login with one password. It opens the Owner Area of ${demoAssociations} demo Association(s) and reaches no real one.`,
  );
  console.log(`  It has ${sessions} session(s); two-factor sign-in is ${twoFactorEnabled ? "on" : "off"}.`);
}

/** An error's message, with anything that looks like a connection string taken out. */
function safeMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/postgres(ql)?:\/\/\S+/gi, "[connection string]");
}

/** Set once the change itself starts, so a failure is reported for what it is. */
let writing = false;

async function main(): Promise<number> {
  const { projectRef, preflight } = parseArguments(process.argv.slice(2));
  const connectionString = await askHidden(`DATABASE_URL for project ${projectRef} (hidden):`);
  if (databaseProjectRef(connectionString) !== projectRef) {
    console.log(`✗ That DATABASE_URL isn't project ${projectRef}'s. Nothing was read or written.`);
    return 1;
  }

  const check = await preflightDemoOwner(LOGIN, { connectionString });
  report(check);
  if (check.kind === "refused") return 1;
  if (preflight) {
    console.log("Preflight only: nothing was written.");
    return 0;
  }

  const password = await askHidden(`New password for ${LOGIN.name}, 12–128 characters (hidden):`);
  const problem = demoOwnerPasswordProblem(password);
  if (problem) {
    console.log(`✗ ${problem} Nothing was written.`);
    return 1;
  }
  if ((await askHidden("The same password again (hidden):")) !== password) {
    console.log("✗ The two passwords differ. Nothing was written.");
    return 1;
  }
  if ((await askVisible(`Type "${PHRASE}" to set it, or press Enter to stop:`)) !== PHRASE) {
    console.log("Stopped: nothing was written.");
    return 3;
  }

  writing = true;
  const { sessionsEnded } = await setDemoOwnerPassword(LOGIN, password, { connectionString });
  console.log(`✓ Set the password for ${LOGIN.email}, and ended ${sessionsEnded} session(s). Keep it in your password manager.`);
  return 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  if (error instanceof DemoOwnerRefused) {
    console.log("✗ Refused, and nothing was written:");
    for (const reason of error.reasons) console.log(`  - ${reason}`);
  } else {
    console.log(`✗ ${safeMessage(error)}`);
    console.log(
      writing
        ? "  The change is one transaction, so it rolled back: nothing was written. Run --preflight to see the login as it is."
        : "  Nothing was written.",
    );
  }
  process.exitCode = 1;
}
