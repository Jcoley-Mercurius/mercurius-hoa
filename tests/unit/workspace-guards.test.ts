import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Every way into an Association's Workspace asks for itself whether the person
 * is its Manager (#233, D-120). Read from the source, because a request can't
 * always tell: the layout around the pages asks too, so a page that forgot would
 * still answer "Not found" when opened, though Next.js can render a page without
 * its layout. What each guard refuses is in tests/e2e/manager-isolation.spec.ts.
 */

const root = path.resolve("src/app/workspace/associations/[associationId]");
const sources = readdirSync(root, { recursive: true, encoding: "utf8" })
  .filter((file) => /\.tsx?$/.test(file))
  .map((file) => ({ file, source: readFileSync(path.join(root, file), "utf8") }));

const ASKS = /await (requireManagerOf|managerActor)\(associationId\)/;
/** The action's first statement, but for turning back a form whose box isn't ticked. */
const ASKS_FIRST = new RegExp(
  // From the function's own opening brace: its signature is one line, or one line for each parameter.
  String.raw`^export async function \w+\((.*|\n(  .*\n)+\).*) \{\n(  if \(form\.get\("confirm"\) !== "yes"\) return \{ problem: "[^"\n]*" \};\n)?  (const actor = )?${ASKS.source}`,
);

describe("every way into an Association's Workspace asks whether the person is its Manager", () => {
  const pages = sources.filter(({ file }) => /^(page|layout)\.tsx$/.test(path.basename(file)));
  it.each(pages)("page $file", ({ source }) => expect(source).toMatch(ASKS));

  const routes = sources.filter(({ file }) => path.basename(file) === "route.ts");
  it.each(routes)("download $file", ({ source }) => {
    // One handler each: a second would need its own check, and its own case in the browser test.
    expect(source.match(/^export async function (GET|POST|PUT|PATCH|DELETE)\b/gm)).toHaveLength(1);
    expect(source).toMatch(/await managedAssociations\(|return pdfExport\(/);
  });

  const actions = sources
    .filter(({ source }) => source.startsWith('"use server"'))
    .flatMap(({ source }) => source.split(/^(?=(?:export )?(?:async )?function |(?:export )?const )/m))
    .flatMap((source) => {
      const name = /^export async function (\w+)/.exec(source)?.[1];
      return name ? [{ name, source }] : [];
    });
  it.each(actions)("action $name, before anything else", ({ source }) => expect(source).toMatch(ASKS_FIRST));

  it("finds them all", () => {
    expect(pages.length).toBeGreaterThan(20);
    expect(routes.length).toBeGreaterThan(5);
    expect(actions.length).toBeGreaterThan(100);
  });
});
