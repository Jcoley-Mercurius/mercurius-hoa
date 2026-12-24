import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { choosePictures, widthsOf, type Person, type Surface } from "./screens";

/**
 * The folder a run of the pictures fills, which CI uploads whole (#235): a plan
 * of every picture the change needs, the pictures of each side, and an index of
 * them. The index is made from the plan, so a picture that wasn't taken is a
 * line in it and not a gap.
 */

/** Main without the pull request, and with it. */
export type Side = "before" | "after";

export interface PlannedPicture {
  id: string;
  /** The screen's, in screens.ts. */
  screenId: string;
  surface: Surface;
  screen: string;
  person: Person;
  /** Whose records it shows. All of them are fictional. */
  data: string;
  route: string;
  /** The window's, in CSS pixels; null for a page of a PDF. */
  width: number | null;
}

export interface Plan {
  /** The commits pictured, and the merge of the two that the "after" pictures are of. */
  commits: { before: string; after: string; merge: string };
  /** The demo's reset moment, the same for both sides, so its dates are too. */
  moment: string;
  files: string[];
  surfaces: Surface[];
  pictures: PlannedPicture[];
}

/** What a side has to show, by picture id. */
type Taken = Record<string, { picture: string; at: string } | { missing: string }>;

/** `mergedInto`: "after" is the pull request's head merged into main, not its head alone. */
type Shown = { commit: string; mergedInto?: string } & ({ picture: string; at: string } | { missing: string });

export interface IndexedPicture extends PlannedPicture {
  before: Shown;
  after: Shown;
  result: "same" | "different" | "missing";
}

const readJson = <T>(...path: string[]): T => JSON.parse(readFileSync(join(...path), "utf8")) as T;
const readTaken = (folder: string, side: Side): Taken =>
  existsSync(join(folder, side, "taken.json")) ? readJson(folder, side, "taken.json") : {};
const writeJson = (value: unknown, ...path: string[]) => writeFileSync(join(...path), `${JSON.stringify(value, null, 1)}\n`);

export const readPlan = (folder: string): Plan => readJson(folder, "plan.json");

/** Decides what to picture for a change to `files`, and writes it down before anything is taken. */
export function planPictures(folder: string, { files, commits, moment }: Pick<Plan, "files" | "commits" | "moment">): Plan {
  const { surfaces, screens, widths } = choosePictures(files);
  const pictures = screens.flatMap((screen) =>
    (screen.pdfPage ? [null] : widthsOf(screen, widths)).map((width) => ({
      id: `${screen.id}-${width ?? "page"}`,
      screenId: screen.id,
      surface: screen.surface,
      screen: screen.name,
      person: screen.person,
      data: screen.data,
      route: `${screen.host}.localhost${screen.path}`,
      width,
    })),
  );
  const plan: Plan = { commits, moment, files, surfaces, pictures };
  mkdirSync(folder, { recursive: true });
  writeJson(plan, folder, "plan.json");
  return plan;
}

/** Keeps a side's picture, or why there is none. Written as each is taken, so a run that dies loses nothing. */
export function keep(folder: string, side: Side, id: string, result: Uint8Array | string | Error, at = new Date()) {
  mkdirSync(join(folder, side), { recursive: true });
  const taken = readTaken(folder, side);
  if (result instanceof Error) {
    taken[id] = { missing: why(result) };
  } else {
    const picture = `${side}/${id}.png`;
    writeFileSync(join(folder, picture), result);
    taken[id] = { picture, at: at.toISOString() };
  }
  writeJson(taken, folder, side, "taken.json");
}

/** Records why a side ended early: the reason given for each picture it didn't get to. */
export function stop(folder: string, side: Side, error: Error) {
  mkdirSync(join(folder, side), { recursive: true });
  writeFileSync(join(folder, side, "stopped.txt"), why(error));
}

/** A failure's first line, without the terminal's colours. */
const why = (error: Error) => stripVTControlCharacters(error.message).split("\n")[0]!.slice(0, 300) || error.name;

/** Writes index.html, for a person, and index.json, for a program, from what the run left. */
export function buildIndex(folder: string): IndexedPicture[] {
  const plan = readPlan(folder);
  const before = readSide(folder, "before");
  const after = readSide(folder, "after");
  const pictures = plan.pictures.map((planned): IndexedPicture => {
    const pair = {
      before: { commit: plan.commits.before, ...before(planned.id) },
      after: { commit: plan.commits.after, mergedInto: plan.commits.before, ...after(planned.id) },
    };
    return { ...planned, ...pair, result: compare(folder, pair.before, pair.after) };
  });
  writeJson({ commits: plan.commits, moment: plan.moment, surfaces: plan.surfaces, pictures }, folder, "index.json");
  writeFileSync(join(folder, "index.html"), html(plan, pictures));
  return pictures;
}

function compare(folder: string, before: Shown, after: Shown): IndexedPicture["result"] {
  if ("missing" in before || "missing" in after) return "missing";
  const [old, now] = [before, after].map(({ picture }) => readFileSync(join(folder, picture)));
  return old!.equals(now!) ? "same" : "different";
}

/** "2 different, 30 the same, 0 missing", or that there is nothing to look at. */
export function summary(pictures: readonly IndexedPicture[]): string {
  if (pictures.length === 0) return "This change touches no screen, so no pictures were taken.";
  const count = (result: IndexedPicture["result"]) => pictures.filter((row) => row.result === result).length;
  return `${count("different")} different, ${count("same")} the same, ${count("missing")} missing.`;
}

/** The line that makes GitHub warn about missing pictures, or null. Counts only: a reason may hold the pull request's text. */
export function missingWarning(pictures: readonly IndexedPicture[]): string | null {
  const count = (side: Side) => `${pictures.filter((row) => "missing" in row[side]).length} of ${pictures.length} ${side} pictures`;
  if (!pictures.some((row) => row.result === "missing")) return null;
  const message = `${count("before")} and ${count("after")} weren't taken.\nThe index in the artifact gives the reason for each.`;
  const escaped = message.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  return `::warning title=Pictures missing::${escaped}`;
}

/** What a side shows for a picture. A side that stopped early, or never started, still answers for each. */
function readSide(folder: string, side: Side): (id: string) => Taken[string] {
  const taken = readTaken(folder, side);
  const stopped = join(folder, side, "stopped.txt");
  const missing = existsSync(stopped) ? readFileSync(stopped, "utf8") : "the run ended before this picture";
  return (id) => taken[id] ?? { missing };
}

// ---------------------------------------------------------------------------
// The page a reviewer opens
// ---------------------------------------------------------------------------

/** File names, and what a page said when it failed, come from the pull request: text, never markup. */
const text = (value: string) =>
  value.replace(/[&<>"']/g, (character) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot", "'": "#39" }[character]};`);
const utc = (at: string) => `${at.slice(0, 19).replace("T", " ")} UTC`;
const titleOf = ({ surface, screen, width }: PlannedPicture) => `${surface}: ${screen}, ${width === null ? "PDF page" : `${width} px`}`;
const RESULT = { same: "The same", different: "Different", missing: "Missing" } as const;

function html(plan: Plan, pictures: IndexedPicture[]): string {
  const { before, after, merge } = plan.commits;
  const links = (result: IndexedPicture["result"]) =>
    pictures.filter((row) => row.result === result).map((row) => `<li><a href="#${row.id}">${text(titleOf(row))}</a></li>`);
  const missing = pictures.flatMap((row) =>
    (["before", "after"] as const).flatMap((side) => {
      const shown = row[side];
      return "missing" in shown ? [`<li>${text(`${titleOf(row)}, ${side}: ${shown.missing}`)}</li>`] : [];
    }),
  );
  const list = (items: string[]) => (items.length === 0 ? "<p>None.</p>" : `<ul>\n${items.join("\n")}\n</ul>`);
  const lists = `<h2>Different</h2>\n${list(links("different"))}\n<h2>Missing pictures</h2>\n${list(missing)}\n<h2>Every picture</h2>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Before and after pictures</title>
<style>
body { font: 16px/1.5 system-ui, sans-serif; margin: 2rem; }
section { border-top: 1px solid #999; margin-top: 2rem; }
.pair { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; align-items: start; }
figure { margin: 0; }
img { border: 1px solid #999; max-width: 100%; }
code { overflow-wrap: anywhere; }
</style>
</head>
<body>
<h1>Before and after pictures</h1>
<p>${text(summary(pictures))}</p>
<dl>
<dt>Before</dt><dd>main at <code>${text(before)}</code></dd>
<dt>After</dt><dd>the pull request at <code>${text(after)}</code>, merged into that main as <code>${text(merge)}</code></dd>
<dt>Surfaces touched</dt><dd>${text(plan.surfaces.join(", ") || "none")}</dd>
<dt>Data</dt><dd>Fictional. Each side has a new database with the same data, its demo reset at ${utc(plan.moment)}.</dd>
</dl>
<details><summary>Files changed: ${plan.files.length}</summary>
${list(plan.files.map((file) => `<li><code>${text(file)}</code></li>`))}
</details>
${pictures.length === 0 ? "" : `${lists}\n${pictures.map(pair).join("\n")}`}
</body>
</html>
`;
}

function pair(row: IndexedPicture): string {
  const side = (name: string, shown: Shown) => {
    const sha = (commit: string) => `<code>${text(commit.slice(0, 12))}</code>`;
    const caption = `${name}, ${sha(shown.commit)}${shown.mergedInto ? ` merged into ${sha(shown.mergedInto)}` : ""}`;
    if ("missing" in shown) return `<figure><figcaption>${caption}</figcaption><p>Missing: ${text(shown.missing)}</p></figure>`;
    const alt = text(`${name}: ${titleOf(row)}`);
    return `<figure><figcaption>${caption}, ${utc(shown.at)}</figcaption><a href="${shown.picture}"><img loading="lazy" src="${shown.picture}" alt="${alt}"></a></figure>`;
  };
  return `<section id="${row.id}">
<h3>${text(titleOf(row))}</h3>
<p>${RESULT[row.result]}. Signed in: ${text(row.person)}. Data: ${text(row.data)}. Route: <code>${text(row.route)}</code></p>
<div class="pair">
${side("Before", row.before)}
${side("After", row.after)}
</div>
</section>`;
}
