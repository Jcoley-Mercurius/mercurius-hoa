import "server-only";

import { createFileStore, type FileStore } from "./file-store";

const globalForFiles = globalThis as typeof globalThis & { __hoaFiles?: FileStore };

/** The process-wide file store, on the configured Storage. */
export function getFileStore(): FileStore {
  globalForFiles.__hoaFiles ??= createFileStore();
  return globalForFiles.__hoaFiles;
}
