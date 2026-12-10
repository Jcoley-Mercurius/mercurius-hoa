import { defineConfig } from "@playwright/test";

import { localSupabaseServiceRoleKey } from "./src/server/env";
import { E2E_PORT } from "./tests/e2e/addresses";

// Invitation links made in the test process point at the test server.
process.env.HOA_PORT = String(E2E_PORT);

// Needs the local database (`npm run db:start`) and a build (`npm run build`).
// Global setup resets the database and runs the Heron Reach seed with R pinned.
export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // The first page of a cold server, plus an axe scan, can pass 30 s on a small machine.
  timeout: 60_000,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    browserName: "chromium",
    reducedMotion: "reduce",
    trace: "retain-on-failure",
    // An Association's own domain in the tests is a .example name, which Chromium
    // sends to the test server like *.localhost (D-065).
    launchOptions: { args: ["--host-resolver-rules=MAP *.example 127.0.0.1"] },
  },
  webServer: {
    command: `node node_modules/next/dist/bin/next start --port ${E2E_PORT}`,
    // Every bare-host URL is a 404 by design, so wait for the port instead.
    port: E2E_PORT,
    reuseExistingServer: false,
    env: {
      DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:54422/postgres",
      HOA_DOMAIN: "localhost",
      HOA_PORT: String(E2E_PORT),
      PEOPLE_AUTH_SECRET: "end-to-end-test-secret-not-for-any-deployment",
      STAFF_AUTH_SECRET: "end-to-end-staff-secret-not-for-any-deployment",
      // Referral Request alerts go here (D-109); the test server only logs them.
      MERCURIUS_STAFF_EMAIL: "referrals@mercurius-hoa.localhost",
      // The Mercurius-wide Accessibility page's contact (D-162).
      MERCURIUS_HELP_EMAIL: "help@mercurius-hoa.localhost",
      // The test server has no Resend key; it logs any e-mail it would send.
      HOA_ALLOW_UNSENT_EMAIL: "1",
      // The test server's human check is the fake its own form passes (D-165).
      HOA_FAKE_HUMAN_CHECK: "1",
      // The test server connects own domains to fake hosting, whose checks find them configured.
      HOA_FAKE_DOMAIN_HOSTING: "1",
      // The local stack's Storage (`npm run db:start`).
      SUPABASE_URL: "http://127.0.0.1:54421",
      SUPABASE_SERVICE_ROLE_KEY: localSupabaseServiceRoleKey(),
    },
  },
});
