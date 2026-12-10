import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The Board Packet prints in headless Chromium (D-129). On Vercel that is
  // @sparticuz/chromium, whose compressed browser isn't imported, so file
  // tracing has to be told to ship it with the Notice page's function. The
  // key is a glob, so the dynamic segments are written as *.
  //
  // A demo reset runs the Heron Reach seed inside the action of the page it is
  // started from (D-157), and the seed reads its photo and PDFs from disk.
  outputFileTracingIncludes: {
    "/workspace/associations/*/notices/*": ["./node_modules/@sparticuz/chromium/bin/**"],
    "/workspace/associations/*/record": ["./src/seed/files/**"],
    "/staff-console/associations/*": ["./src/seed/files/**"],
    "/staff-console/associations/new-demo": ["./src/seed/files/**"],
  },
};

export default nextConfig;
