/**
 * Writes the demo kit (D-156) into `src/seed/kit/`: Caloosa's Bid, the three
 * signed Contracts and the run sheet, from `src/seed/demo-kit.ts`.
 *
 *   npm run demo-kit
 *
 * Run it after changing the kit's words or figures, and commit the files.
 */
import { mkdir, writeFile } from "node:fs/promises";

import { DEMO_KIT_FOLDER, demoKitFiles } from "@/seed/demo-kit";

await mkdir(DEMO_KIT_FOLDER, { recursive: true });
for (const { file, bytes } of demoKitFiles()) {
  await writeFile(file, bytes);
  console.log(`Wrote ${file}`);
}
