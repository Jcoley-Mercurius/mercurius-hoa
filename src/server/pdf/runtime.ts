import "server-only";

import { chromiumRenderer, type PdfRenderer } from "./renderer";

const globalForPdf = globalThis as typeof globalThis & { __hoaPdf?: PdfRenderer };

/** The process-wide PDF renderer: headless Chromium, launched for each render (D-129). */
export function getPdfRenderer(): PdfRenderer {
  globalForPdf.__hoaPdf ??= chromiumRenderer();
  return globalForPdf.__hoaPdf;
}
