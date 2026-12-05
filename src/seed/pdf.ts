import { writePdf } from "@/server/files/pdf-writer";

/**
 * Short, watermarked fictional PDFs for the demo seed (D-154), made in code so
 * their words can be read and reviewed here: a heading, then paragraphs, under a
 * diagonal "DEMONSTRATION - FICTIONAL" mark.
 *
 * By default each is tagged (a Document of H1 and P elements, the watermark an
 * artifact), with a title and a language, so it passes the upload check (D-159).
 * Tests ask for an untagged one, or a scan-like one with no text at all.
 */

export interface FictionalPdf {
  title: string;
  /** Paragraphs, wrapped to the page. */
  paragraphs: string[];
  /** Tagged, with a structure tree (default), or not. */
  tagged?: boolean;
  /** False for a scan-like page: shapes only, no text layer. */
  text?: boolean;
}

export function fictionalPdf({ title, paragraphs, tagged = true, text = true }: FictionalPdf): Uint8Array {
  return writePdf({
    title,
    paragraphs,
    tagged,
    text,
    watermark: "DEMONSTRATION - FICTIONAL",
    producer: "Mercurius HOA demonstration seed",
  });
}
