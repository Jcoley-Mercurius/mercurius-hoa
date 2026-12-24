import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildIndex, keep, missingWarning, planPictures, stop, type Side } from "../pictures/artifact";

/** The folder a run leaves behind, which CI uploads as one artifact (#235, D-307). */

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "pictures-"));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const COMMITS = { before: "b".repeat(40), after: "a".repeat(40), merge: "c".repeat(40) };
const VENDORS = "src/app/staff-console/vendors/page.tsx";

/** A side's run: each picture's bytes, or the failure that left none. */
function took(side: Side, results: Record<string, string | Error>) {
  for (const [id, result] of Object.entries(results)) keep(folder, side, id, result, new Date("2026-12-24T01:02:03Z"));
}

const index = () => ({
  json: JSON.parse(readFileSync(join(folder, "index.json"), "utf8")),
  html: readFileSync(join(folder, "index.html"), "utf8"),
});

describe("the index of a pull request's pictures", () => {
  it("gives each picture's surface, person, route, width, commit and time, before beside after", () => {
    planPictures(folder, { files: [VENDORS], commits: COMMITS, moment: "2026-12-24T01:00:00.000Z" });
    took("before", { "staff-vendors-390": "old" });
    took("after", { "staff-vendors-390": "new" });
    buildIndex(folder);

    const { json, html } = index();
    expect(json.pictures.find((row: { id: string }) => row.id === "staff-vendors-390")).toEqual({
      id: "staff-vendors-390",
      screenId: "staff-vendors",
      surface: "Staff Console",
      screen: "Vendors",
      person: "A staff member",
      data: "Both Associations",
      route: "staff.localhost/vendors",
      width: 390,
      before: { commit: COMMITS.before, at: "2026-12-24T01:02:03.000Z", picture: "before/staff-vendors-390.png" },
      after: { commit: COMMITS.after, mergedInto: COMMITS.before, at: "2026-12-24T01:02:03.000Z", picture: "after/staff-vendors-390.png" },
      result: "different",
    });
    const row = html.slice(html.indexOf('id="staff-vendors-390"'));
    const cells = row.slice(0, row.indexOf("</section>"));
    expect(cells).toContain("After, <code>aaaaaaaaaaaa</code> merged into <code>bbbbbbbbbbbb</code>");
    for (const fact of ["Staff Console", "Vendors", "A staff member", "staff.localhost/vendors", "390 px", "bbbbbbbbbbbb", "aaaaaaaaaaaa", "2026-12-24 01:02:03 UTC"]) {
      expect(cells).toContain(fact);
    }
    expect(cells.indexOf('src="before/staff-vendors-390.png"')).toBeGreaterThan(-1);
    expect(cells.indexOf('src="after/staff-vendors-390.png"')).toBeGreaterThan(cells.indexOf('src="before/staff-vendors-390.png"'));
  });

  it("lists every picture that is missing, on either side, with why", () => {
    planPictures(folder, { files: [VENDORS], commits: COMMITS, moment: "2026-12-24T01:00:00.000Z" });
    took("before", { "staff-vendors-390": new Error("it answered 404") });
    took("after", { "staff-vendors-390": "new" });
    stop(folder, "after", new Error("the browser run failed"));
    const rows = buildIndex(folder);

    // Nothing planned is left out, whatever the run managed.
    const planned = JSON.parse(readFileSync(join(folder, "plan.json"), "utf8")).pictures;
    expect(planned.length).toBeGreaterThan(1);
    expect(rows.map((row) => row.id)).toEqual(planned.map((picture: { id: string }) => picture.id));

    const { json, html } = index();
    const find = (id: string) => json.pictures.find((row: { id: string }) => row.id === id);
    expect(find("staff-vendors-390")).toMatchObject({ before: { missing: "it answered 404" }, result: "missing" });
    expect(find("staff-vendors-1440")).toMatchObject({
      before: { missing: "the run ended before this picture" },
      after: { missing: "the browser run failed" },
      result: "missing",
    });
    const list = html.slice(html.indexOf("<h2>Missing pictures</h2>"));
    expect(list).toContain("Staff Console: Vendors, 390 px, before: it answered 404");
    expect(list).toContain("Staff Console: Vendors, 1440 px, after: the browser run failed");
  });

  it("lists them all as missing when a side never started", () => {
    planPictures(folder, { files: [VENDORS], commits: COMMITS, moment: "2026-12-24T01:00:00.000Z" });
    expect(new Set(buildIndex(folder).map((row) => row.result))).toEqual(new Set(["missing"]));
  });

  it("says which pictures are the same on both sides", () => {
    planPictures(folder, { files: [VENDORS], commits: COMMITS, moment: "2026-12-24T01:00:00.000Z" });
    took("before", { "staff-vendors-390": "same", "staff-vendors-1440": "old" });
    took("after", { "staff-vendors-390": "same", "staff-vendors-1440": "new" });
    const results = new Map(buildIndex(folder).map((row) => [row.id, row.result]));
    expect(results.get("staff-vendors-390")).toBe("same");
    expect(results.get("staff-vendors-1440")).toBe("different");
    expect(index().html).toContain("1 different, 1 the same, 6 missing");
  });

  it("says so when the change touches nothing anyone sees", () => {
    planPictures(folder, { files: ["docs/adr/0001.md"], commits: COMMITS, moment: "2026-12-24T01:00:00.000Z" });
    expect(buildIndex(folder)).toEqual([]);
    expect(index().json).toMatchObject({ surfaces: [], pictures: [] });
    expect(index().html).toContain("This change touches no screen, so no pictures were taken.");
  });

  it("names the Association whose data each picture shows", () => {
    planPictures(folder, { files: ["src/app/workspace/page.tsx"], commits: COMMITS, moment: "2026-12-24T01:00:00.000Z" });
    const data = new Map(buildIndex(folder).map((row) => [row.id, row.data]));
    expect(data.get("workspace-roster-390")).toBe("Heron Reach, the demo seed (Chapter 720)");
    expect(data.get("workspace-718-notice-draft-390")).toBe("Mangrove Key, made by the tests (Chapter 718)");
    expect(data.get("workspace-sign-in-390")).toBe("None");
  });

  it("shows what a pull request or a page supplied as text, never as markup", () => {
    const file = "src/app/staff-console/<img src=x onerror=alert(1)>.tsx";
    planPictures(folder, { files: [file], commits: COMMITS, moment: "2026-12-24T01:00:00.000Z" });
    took("before", { "staff-vendors-390": new Error(`it said "<script>alert(1)</script>" & stopped`) });
    buildIndex(folder);
    const { html } = index();
    expect(html).toContain("src/app/staff-console/&lt;img src=x onerror=alert(1)&gt;.tsx");
    expect(html).toContain("it said &quot;&lt;script&gt;alert(1)&lt;/script&gt;&quot; &amp; stopped");
    expect(html).not.toMatch(/<script|<img src=x/);
  });

  it("gives a failure's first line, without the terminal's colours", () => {
    planPictures(folder, { files: [VENDORS], commits: COMMITS, moment: "2026-12-24T01:00:00.000Z" });
    took("after", { "staff-vendors-390": new Error("\u001b[31mTimed out\u001b[39m after 30 s\n    at take.spec.ts:1") });
    expect(buildIndex(folder).find((row) => row.id === "staff-vendors-390")!.after).toEqual({
      commit: COMMITS.after,
      mergedInto: COMMITS.before,
      missing: "Timed out after 30 s",
    });
  });

  it("warns on the pull request when pictures are missing, with counts and none of its text", () => {
    planPictures(folder, { files: [VENDORS], commits: COMMITS, moment: "2026-12-24T01:00:00.000Z" });
    took("before", { "staff-vendors-390": new Error("50% done\r\n::error::not ours") });
    took("after", Object.fromEntries(buildIndex(folder).map(({ id }) => [id, "new"])));
    expect(missingWarning(buildIndex(folder))).toBe(
      "::warning title=Pictures missing::8 of 8 before pictures and 0 of 8 after pictures weren't taken.%0AThe index in the artifact gives the reason for each.",
    );
  });

  it("gives no warning when every picture was taken, or none was wanted", () => {
    planPictures(folder, { files: [VENDORS], commits: COMMITS, moment: "2026-12-24T01:00:00.000Z" });
    const all = Object.fromEntries(buildIndex(folder).map(({ id }) => [id, "same"]));
    took("before", all);
    took("after", all);
    expect(missingWarning(buildIndex(folder))).toBeNull();
    expect(missingWarning([])).toBeNull();
  });
});
