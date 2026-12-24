import { existsSync, globSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { planPictures } from "../pictures/artifact";
import { choosePictures, elsewhere, SCREENS } from "../pictures/screens";

/** Which screens a pull request's changed files put in front of a reviewer (#235, D-307). */

describe("the screens a change needs", () => {
  it("are those of the one surface it edits, at phone and desktop widths", () => {
    const { surfaces, screens, widths } = choosePictures([
      "src/app/workspace/associations/[associationId]/notices/[noticeId]/page.tsx",
    ]);
    expect(surfaces).toEqual(["Workspace"]);
    expect(new Set(screens.map((screen) => screen.surface))).toEqual(new Set(["Workspace"]));
    expect(screens.map((screen) => screen.name)).toContain("Notice with Board Packet");
    expect(widths).toEqual([390, 1440]);
  });

  it.each([
    "src/app/globals.css",
    "src/app/layout.tsx",
    "src/components/form.tsx",
    "src/lib/words.ts",
    "src/server/notices/queries.ts",
    "src/seed/heron-reach.ts",
    "supabase/migrations/20270201000000_new.sql",
    "package-lock.json",
    "tsconfig.json",
    // The local database and file storage both sides' records are made in.
    "supabase/config.toml",
    // Only the scheduled jobs under src/app/api show nowhere: anything else there might.
    "src/app/api/uploads/route.ts",
  ])("are all of them, at every width in the workflow, when it edits a shared file: %s", (file) => {
    const { surfaces, screens, widths } = choosePictures(["docs/adr/0001.md", file]);
    expect(surfaces).toEqual(["Public Site", "Owner Area", "Workspace", "Board", "Staff Console", "Shared"]);
    expect(screens).toEqual(SCREENS);
    expect(widths).toEqual([360, 390, 768, 1280, 1440]);
  });

  it.each([
    ["src/app/site/[subdomain]/notices/page.tsx", ["Public Site"]],
    ["src/app/site/[subdomain]/owner-area/documents/page.tsx", ["Owner Area"]],
    // The frame, and the forms the sign-in page shows too.
    ["src/app/site/[subdomain]/layout.tsx", ["Public Site", "Owner Area"]],
    ["src/app/site/[subdomain]/owner-forms.tsx", ["Public Site", "Owner Area"]],
    ["src/app/workspace/p/[token]/page.tsx", ["Board"]],
    ["src/app/workspace/layout.tsx", ["Workspace", "Board"]],
    ["src/app/staff-console/vendors/page.tsx", ["Staff Console"]],
  ])("follow the surface's own folder: %s", (file, expected) => {
    const { surfaces, widths } = choosePictures([file]);
    expect(surfaces).toEqual(expected);
    expect(widths).toEqual([390, 1440]);
  });

  it("are none when it touches nothing anyone sees", () => {
    const { surfaces, screens } = choosePictures([
      "docs/launch/visual-review.md",
      ".github/workflows/ci.yml",
      "tests/unit/words.test.ts",
      "supabase/tests/notices.test.sql",
      "scripts/seed.ts",
      "src/app/api/cron/reminder-digest/route.ts",
    ]);
    expect(surfaces).toEqual([]);
    expect(screens).toEqual([]);
  });

  it("are all of them when it edits how the pictures are taken", () => {
    expect(choosePictures(["tests/pictures/world.ts"]).screens).toEqual(SCREENS);
    expect(choosePictures([".github/workflows/pictures.yml"]).screens).toEqual(SCREENS);
  });

  it("include every surface whose pages import the file from another folder of src/app", () => {
    const missed: string[] = [];
    for (const page of globSync("src/app/**/{page,layout}.tsx")) {
      const seen = new Set([page]);
      for (const file of seen) {
        for (const [, from] of readFileSync(file, "utf8").matchAll(/from "(\.[^"]+)"/g)) {
          const imported = [".tsx", ".ts"].map((end) => join(dirname(file), from! + end)).find((path) => existsSync(path));
          if (imported) seen.add(imported);
        }
      }
      for (const file of seen) {
        const shown = choosePictures([file]).surfaces;
        for (const surface of choosePictures([page]).surfaces) if (!shown.includes(surface)) missed.push(`${file} shows on ${surface}: ${page}`);
      }
    }
    expect(missed).toEqual([]);
  });

  it("are all of them when it edits a file the picture code is built from", () => {
    const seen = new Set(globSync("tests/pictures/*.ts"));
    for (const file of seen) {
      for (const [, from] of readFileSync(file, "utf8").matchAll(/from "(\.[^"]+)"/g)) {
        const imported = `${join(dirname(file), from!)}.ts`;
        if (existsSync(imported)) seen.add(imported);
      }
    }
    expect([...seen]).toEqual(expect.arrayContaining(["playwright.config.ts", "tests/e2e/workspace.ts", "tests/integration/support.ts"]));
    expect([...seen].filter((file) => choosePictures([file]).screens.length < SCREENS.length)).toEqual([]);
  });

  it("are taken at more widths where a page has been wider than a phone's window (#226)", () => {
    const folder = mkdtempSync(join(tmpdir(), "pictures-"));
    const commits = { before: "b".repeat(40), after: "a".repeat(40), merge: "c".repeat(40) };
    const widthsTaken = (files: string[], screenId: string) =>
      planPictures(folder, { files, commits, moment: "2026-12-24T01:00:00.000Z" })
        .pictures.filter((picture) => picture.screenId === screenId)
        .map(({ width }) => width);
    const notice = ["src/app/workspace/associations/[associationId]/notices/forms.tsx"];
    for (const screenId of ["workspace-notice", "workspace-718-notice-draft"]) {
      expect(widthsTaken(notice, screenId)).toEqual([320, 390, 768, 1440]);
      expect(widthsTaken(["src/app/globals.css"], screenId)).toEqual([320, 360, 390, 768, 1280, 1440]);
    }
    expect(widthsTaken(notice, "workspace-roster")).toEqual([390, 1440]);
    rmSync(folder, { recursive: true });
  });

  it("include a form that refuses what was typed", () => {
    const { screens } = choosePictures(["src/app/workspace/forms.tsx"]);
    expect(screens.map((screen) => screen.name)).toContain("Sign-in, refused");
  });
});

describe("a page that opened somewhere else", () => {
  const wanted = "http://mangrove-key.localhost:3290/notices";

  it("is not the screen's picture, on another address with the same path too", () => {
    expect(elsewhere(wanted, "http://mangrove-key.localhost:3290/sign-in?next=%2Fnotices")).toBe("mangrove-key.localhost:3290/sign-in");
    expect(elsewhere(wanted, "http://heronreach-demo.localhost:3290/notices")).toBe("heronreach-demo.localhost:3290/notices");
  });

  it("is told from one that opened where it should", () => {
    expect(elsewhere(wanted, wanted)).toBeNull();
    expect(elsewhere("http://app.localhost:3290", "http://app.localhost:3290/")).toBeNull();
  });
});
