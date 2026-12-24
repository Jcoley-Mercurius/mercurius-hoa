import type { Browser } from "playwright-core";

import { finishTaggedPdf, type PdfIdentity } from "./tagged-pdf";

/**
 * The renderer (D-129, D-160): headless Chromium prints a self-contained HTML
 * page, made from the same React components as the screens, to a tagged PDF with
 * a bookmark outline, which is then finished for PDF/UA-1. The page's print
 * stylesheet sets the page sizes (portrait, and landscape where it asks) and the
 * running footer.
 *
 * The page runs no script and loads nothing: everything it needs is inline.
 */

export interface PdfRenderer {
  render(html: string, identity: PdfIdentity): Promise<Uint8Array>;
}

/**
 * Chromium as the app runs it. On Vercel that is `@sparticuz/chromium`, built
 * for serverless functions; anywhere else, Playwright's own Chromium
 * (`npx playwright install chromium`), as in local development and CI.
 *
 * Playwright is loaded here, when a PDF is printed, and never when a module
 * that might print one is loaded. Every Notice action shares a module with the
 * Board Packet's, so a Playwright that can't load must fail only the PDF, not
 * the publishing or editing of a Notice (#75: on staging, a missing
 * `browsers.json` stopped Publish Notice with a 500).
 */
export async function launchChromium(): Promise<Browser> {
  const { chromium } = await import("playwright-core");
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    const { default: serverless } = await import("@sparticuz/chromium");
    return chromium.launch({ executablePath: await serverless.executablePath(), args: serverless.args, headless: true });
  }
  return chromium.launch({ headless: true });
}

export function chromiumRenderer(): PdfRenderer {
  return {
    async render(html, identity) {
      const browser = await launchChromium();
      try {
        const context = await browser.newContext({ javaScriptEnabled: false });
        await context.route("**/*", (route) => route.abort());
        const page = await context.newPage();
        await page.setContent(html, { waitUntil: "load" });
        const printed = await page.pdf({
          tagged: true,
          outline: true,
          preferCSSPageSize: true,
          printBackground: true,
        });
        return await finishTaggedPdf(printed, identity);
      } finally {
        await browser.close();
      }
    },
  };
}
