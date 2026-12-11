import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { checkPdfAccessibility } from "@/server/files/pdf-accessibility";
import { CALOOSA_BID, DEMO_KIT_FOLDER, demoKitFiles, KIT_CONTRACTS } from "@/seed/demo-kit";

/**
 * The demo kit (D-156): the files in `src/seed/kit/` are the ones its module
 * makes, and nothing a reset runs reads them.
 */

const shown = (bytes: Uint8Array) =>
  [...Buffer.from(bytes).toString("latin1").matchAll(/\((.*?)\) Tj/g)].map((match) => match[1]).join(" ");

describe("the demo kit", () => {
  it("is in the repo as its module makes it (run `npm run demo-kit` after a change)", async () => {
    const files = demoKitFiles();
    for (const { file, bytes } of files) {
      expect(Buffer.from(await readFile(file)).equals(Buffer.from(bytes)), path.basename(file)).toBe(true);
    }
    expect((await readdir(DEMO_KIT_FOLDER)).sort()).toEqual(files.map(({ file }) => path.basename(file)).sort());
  });

  it("holds Caloosa's Bid as D-155 gives it, and one signed Contract per bidding Vendor", () => {
    const [caloosa, ...contracts] = demoKitFiles().filter(({ file }) => file.endsWith(".pdf"));
    expect(caloosa!.file).toBe(CALOOSA_BID.file);
    const words = shown(caloosa!.bytes);
    expect(words).toContain("$61,500 a year");
    expect(words).toContain("12 months");
    expect(words).toContain("30 days' written notice");
    expect(words).not.toMatch(/debris/i);

    expect(KIT_CONTRACTS.map((contract) => contract.party)).toEqual([
      "Caloosa Turf & Tree Co.",
      "Gulfline Grounds LLC",
      "Palmetto Edge Landscaping Inc.",
    ]);
    // A posted copy of a Contract is checked at upload (D-159): these pass.
    for (const { bytes } of contracts) expect(checkPdfAccessibility(bytes)).toEqual({ hasTextLayer: true, tagged: true });
  });

  it("is never read by the seed or a reset", async () => {
    const sources = [
      ...(await readdir(path.join(process.cwd(), "src", "seed")))
        .filter((name) => name.endsWith(".ts") && name !== "demo-kit.ts")
        .map((name) => path.join("src", "seed", name)),
      ...(await readdir(path.join(process.cwd(), "src", "server", "demo"))).map((name) => path.join("src", "server", "demo", name)),
    ];
    for (const source of sources) {
      const text = await readFile(source, "utf8");
      expect(text, source).not.toMatch(/demo-kit|["'/]kit["'/]/);
    }
  });
});
