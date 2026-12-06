import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The Board Packet prints in headless Chromium (D-129). On Vercel that is
  // @sparticuz/chromium, whose compressed browser isn't imported, so file
  // tracing has to be told to ship it with the Notice page's function. The
  // key is a glob, so the dynamic segments are written as *.
  outputFileTracingIncludes: {
    "/workspace/associations/*/notices/*": ["./node_modules/@sparticuz/chromium/bin/**"],
  },
};

export default nextConfig;
