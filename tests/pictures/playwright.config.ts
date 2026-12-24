import { resolve } from "node:path";

import { defineConfig } from "@playwright/test";

import base from "../../playwright.config";

// The end-to-end tests' own server and browser, for take.spec.ts alone. run.ts
// has already reset and filled the database, so there is no global setup.
export default defineConfig({
  ...base,
  testDir: ".",
  outputDir: "../../test-results/pictures",
  globalSetup: undefined,
  timeout: 20 * 60_000,
  reporter: "list",
  use: { ...base.use, trace: "off" },
  webServer: { ...(base.webServer as Extract<typeof base.webServer, { command: string }>), cwd: resolve(import.meta.dirname, "../..") },
});
