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
 * --project-ref, at Supabase's own server. Nothing in it is sent until that server
 * has proved its name with a certificate from Supabase.
 *
 * --preflight runs every check in a read-only transaction and writes nothing.
 * Without it, the same checks run again inside the write's own transaction, and
 * the change needs a typed phrase. It refuses, writing nothing, unless
 * pat.alvarez@example.com is exactly one login named Pat Alvarez, able to sign in,
 * with one password and two-factor sign-in off, that reaches only demo
 * Associations and opens the Owner Area of at least one now.
 *
 * It exits 4 when the connection was lost, or it was stopped, while saving: the
 * password may or may not have changed, and it says how to find out. It never tries again by itself.
 */
import { createInterface } from "node:readline/promises";

import type pg from "pg";

import { supabaseConnection } from "@/server/db/supabase-connection";
import {
  DemoOwnerOutcomeUnknown,
  demoOwnerPasswordProblem,
  failureReport,
  preflightDemoOwner,
  setDemoOwnerPassword,
  type DemoOwnerCheck,
} from "@/server/demo/owner-password";
import { PAT_ALVAREZ, PAT_ALVAREZ_EMAIL } from "@/seed/heron-reach-roster";
import { HiddenPrompts } from "./hidden-prompt";
import { reportingInterruption } from "./interruption";

const LOGIN = { email: PAT_ALVAREZ_EMAIL, name: PAT_ALVAREZ };
const PHRASE = "set pat alvarez password";
const USAGE = "Usage: npm run -s demo:pat-password -- --project-ref <ref> [--preflight]";
/** What was typed is never shown: it could be a password or an address put here by mistake. */
const WRONG_ARGUMENTS = `${USAGE}
  What you typed isn't shown here. If it held a secret, change that secret: npm or your shell may have shown or kept it.`;

function parseArguments(args: string[]): { projectRef: string; preflight: boolean } {
  let projectRef = "";
  let preflight = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--preflight") preflight = true;
    else if (arg === "--project-ref" && args[i + 1]) projectRef = args[++i]!;
    else throw new Error(WRONG_ARGUMENTS);
  }
  if (!/^[a-z0-9]{20}$/.test(projectRef)) throw new Error(WRONG_ARGUMENTS);
  return { projectRef, preflight };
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
  const { demoAssociations, sessions } = check.facts;
  console.log(
    `✓ ${LOGIN.email} (${LOGIN.name}) is one login with one password. It opens the Owner Area of ${demoAssociations} demo Association(s) and reaches no real one.`,
  );
  console.log(`  It has ${sessions} session(s), and two-factor sign-in is off.`);
}

/** Set once the change itself starts, so a failure is reported for what it is. */
let writing = false;

async function main(): Promise<number> {
  const { projectRef, preflight } = parseArguments(process.argv.slice(2));
  // Before anything is printed: nothing pasted from here on is shown.
  const hidden = new HiddenPrompts(process.stdin, process.stderr, () => {
    process.stdin.setRawMode(false);
    console.log("Stopped: nothing was written.");
    process.exit(130);
  });
  let secrets: { connection: pg.ClientConfig; password: string } | number;
  try {
    secrets = await askSecrets(hidden, projectRef, preflight);
  } finally {
    hidden.close();
  }
  if (typeof secrets === "number") return secrets;

  if ((await askVisible(`Type "${PHRASE}" to set it, or press Enter to stop:`)) !== PHRASE) {
    console.log("Stopped: nothing was written.");
    return 3;
  }

  writing = true;
  const { sessionsEnded } = await reportingInterruption(() =>
    setDemoOwnerPassword(LOGIN, secrets.password, { connection: secrets.connection }),
  );
  console.log(`✓ Set the password for ${LOGIN.email}, and ended ${sessionsEnded} session(s). Keep it in your password manager.`);
  return 0;
}

/** The connection and new password, once the checks pass; or the exit code to stop with. */
async function askSecrets(
  hidden: HiddenPrompts,
  projectRef: string,
  preflight: boolean,
): Promise<{ connection: pg.ClientConfig; password: string } | number> {
  const connection = supabaseConnection(await hidden.ask("DATABASE_URL for the project you named (hidden):"), projectRef);
  if (!connection) {
    console.log(`✗ That DATABASE_URL isn't the address of the project you named, at Supabase's own server. Nothing was sent, read or written.`);
    return 1;
  }

  const check = await preflightDemoOwner(LOGIN, { connection });
  report(check);
  if (check.kind === "refused") return 1;
  if (preflight) {
    console.log("Preflight only: nothing was written.");
    return 0;
  }

  const password = await hidden.ask(`New password for ${LOGIN.name}, 12–128 characters (hidden):`);
  const problem = demoOwnerPasswordProblem(password);
  if (problem) {
    console.log(`✗ ${problem} Nothing was written.`);
    return 1;
  }
  if ((await hidden.ask("The same password again (hidden):")) !== password) {
    console.log("✗ The two passwords differ. Nothing was written.");
    return 1;
  }
  return { connection, password };
}

try {
  process.exitCode = await main();
} catch (error) {
  for (const line of failureReport(error, writing)) console.log(line);
  process.exitCode = error instanceof DemoOwnerOutcomeUnknown ? 4 : 1;
}
// A server that never hangs up mustn't keep the script running.
process.exit();
