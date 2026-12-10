import { Zip, ZipDeflate, ZipPassThrough } from "fflate";

/**
 * A ZIP archive written as a stream, one entry at a time, so a large export
 * never sits in memory whole: an entry's bytes are asked for only when the
 * reader is ready for them.
 */

export interface ZipEntry {
  /** Its path in the archive, with forward slashes. */
  path: string;
  /** Its bytes, or how to read them when their turn comes. */
  content: Uint8Array | (() => Promise<Uint8Array>);
  /** Deflate it: worth it for text, not for PDFs and photos, which are compressed already. */
  compress?: boolean;
}

export function zipStream(entries: readonly ZipEntry[], { modified }: { modified: Date }): ReadableStream<Uint8Array> {
  let next = 0;
  let zip: Zip;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      zip = new Zip((error, chunk, final) => {
        if (error) {
          controller.error(error);
          return;
        }
        controller.enqueue(chunk);
        if (final) controller.close();
      });
    },
    // One entry per pull, so the next file is read only once the last has gone.
    async pull() {
      const entry = entries[next++];
      if (!entry) {
        zip.end();
        return;
      }
      const bytes = typeof entry.content === "function" ? await entry.content() : entry.content;
      const file = entry.compress ? new ZipDeflate(entry.path, { level: 6 }) : new ZipPassThrough(entry.path);
      file.mtime = modified;
      zip.add(file);
      file.push(bytes, true);
    },
    cancel() {
      zip.terminate();
    },
  });
}
