import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout } from "node:timers/promises";

import { buildIndex, missingWarning, planPictures, stop, summary, type Side } from "./artifact";

/**
 * Before and after pictures of a pull request (#235, D-307). CI runs this from
 * a checkout of the pull request merged into main, as GitHub makes it: main is
 * the merge's first parent, so what differs is the pull request and nothing else.
 *
 *   tsx tests/pictures/run.ts plan <folder>
 *   tsx tests/pictures/run.ts take <folder> before|after
 *   tsx tests/pictures/run.ts index <folder>
 *
 * `take` resets the local database, as the end-to-end tests do. What fails in it
 * is written in the index, not thrown: pictures never stop a merge.
 */

const [command, folderGiven, side] = process.argv.slice(2);
if (!folderGiven) throw new Error("Give the folder to fill.");
const folder = resolve(folderGiven);

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const commit = (revision: string) => git("rev-parse", "--verify", revision).trim();

function plan() {
  const commits = { merge: commit("HEAD"), before: commit("HEAD^1"), after: commit("HEAD^2") };
  // A renamed file counts at both its names.
  const files = git("diff", "--name-only", "--no-renames", "-z", commits.before, commits.merge).split("\0").filter(Boolean);
  const moment = new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString();
  const { surfaces, pictures } = planPictures(folder, { files, commits, moment });
  console.log(`Surfaces touched: ${surfaces.join(", ") || "none"}. Pictures wanted of each side: ${pictures.length}.`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `wanted=${pictures.length}\n`);
}

async function take(side: Side) {
  // Each side's app, commands, seed and migrations are its own.
  const checkout = side === "after" ? process.cwd() : `${folder}-main`;
  const world = `${folder}-${side}-world.json`;
  const step = async (what: string, file: string, args: string[], attempts = 1) => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        execFileSync(file, args, {
          cwd: checkout,
          stdio: "inherit",
          env: { ...process.env, PICTURES_FOLDER: folder, PICTURES_SIDE: side, PICTURES_WORLD: world },
        });
        return;
      } catch (error) {
        console.error(error);
        if (attempt === attempts) throw new Error(`${what} failed: see the job's log`);
        await setTimeout(5_000);
      }
    }
  };
  try {
    if (side === "before") {
      git("worktree", "add", "--detach", checkout, "HEAD^1");
      await step("Installing main's packages", "npm", ["ci"]);
      await step("Installing main's browser", "npx", ["playwright", "install", "chromium"]);
    }
    await step("Building the app", "npm", ["run", "build"]);
    if (side === "before") {
      // Main may not have this code, or may have older code: both sides are taken the same way. Copied after
      // the build, which typechecks tests/ too: this code need not fit main's types.
      cpSync("tests/pictures", resolve(checkout, "tests/pictures"), { recursive: true });
    }
    // The reset can reconnect before Postgres is ready, so it is tried again.
    await step("Resetting the database", "npx", ["supabase", "db", "reset", "--local"], 3);
    await step("Making the test data", "npx", ["tsx", "tests/pictures/world.ts", folder, world]);
    await step("The browser run", "npx", ["playwright", "test", "--config", "tests/pictures/playwright.config.ts"]);
  } catch (error) {
    console.error(error);
    stop(folder, side, error as Error);
  }
}

function index() {
  const pictures = buildIndex(folder);
  const result = summary(pictures);
  console.log(result);
  const warning = missingWarning(pictures);
  if (warning) console.log(warning);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Before and after pictures\n\n${result}\n`);
}

if (command === "plan") plan();
else if (command === "take" && (side === "before" || side === "after")) await take(side);
else if (command === "index") index();
else throw new Error("Usage: run.ts plan|index <folder>, or run.ts take <folder> before|after");
