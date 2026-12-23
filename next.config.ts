import type { NextConfig } from "next";

/**
 * What a function that prints a PDF needs beside its traced imports (D-129). On
 * Vercel the browser is @sparticuz/chromium, whose compressed browser isn't
 * imported. Playwright reads its own browsers.json, package.json and
 * webp_codec.wasm from a path it works out at run time, which tracing can't
 * follow (#75: a missing browsers.json stopped every Notice action on staging),
 * so the whole package goes too: about 14 MB beside Chromium's 67 MB.
 */
const PRINTS_PDFS = ["./node_modules/@sparticuz/chromium/bin/**", "./node_modules/playwright-core/**"];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The functions that print: the Notice page, whose actions produce the Board
  // Packet, and the Notice's print and mailing-list exports. Each key is a glob
  // that Next.js matches anywhere in a route, so this one covers all three.
  //
  // A demo reset runs the Heron Reach seed inside the action of the page it is
  // started from (D-157), and the seed reads its photo and PDFs from disk.
  outputFileTracingIncludes: {
    "/workspace/associations/*/notices/*": PRINTS_PDFS,
    "/workspace/associations/*/record": ["./src/seed/files/**"],
    "/staff-console/associations/*": ["./src/seed/files/**"],
    "/staff-console/associations/new-demo": ["./src/seed/files/**"],
  },
};

export default nextConfig;
