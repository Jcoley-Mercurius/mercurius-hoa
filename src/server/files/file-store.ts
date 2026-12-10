import { createHash, randomUUID } from "node:crypto";

import type { Tx } from "@/server/db/database";
import { CONTENT_TYPES, describeTypes, detectFileType, MAX_FILE_BYTES, type FileType } from "./file-types";
import { supabaseObjectStorage, type ObjectStorage } from "./object-storage";

/**
 * The file-store module (D-123). Every upload takes the same path:
 *
 *   1. The server hands the browser a one-time signed address in quarantine.
 *   2. The browser PUTs the file there directly.
 *   3. A command keeps it: the server checks its real type and size, moves it into
 *      records under a new key, and records it in the same transaction as the
 *      change that uses it.
 *
 * A file the app makes itself, such as retention rules made from the app's
 * draft (D-090), never passes through quarantine: the command that makes it
 * writes it straight into records and records it the same way.
 *
 * Nothing here deletes a kept file, and a kept file is never overwritten; the
 * records bucket itself refuses a delete (the records_keep_every_file trigger).
 *
 * The virus scanner is an adapter, asked about every file before it leaves
 * quarantine. The first release has none: NO_SCANNER passes every file unscanned,
 * a recorded risk, and a ClamAV service is a gate before the first live
 * Association (D-123).
 */

export { MAX_FILE_BYTES } from "./file-types";

/**
 * Where Mercurius-side files are kept (D-104, D-112): a Referral Terms document or
 * a signed acceptance belongs to no Association, so it is begun, kept and keyed
 * under this name in place of an Association's id, and recorded in the mercurius
 * schema rather than in stored_file.
 */
export const MERCURIUS_FILES = "mercurius";

export interface StoredFile {
  id: string;
  /** The Association it belongs to, or MERCURIUS_FILES for a Mercurius-side file. */
  associationId: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  storedAt: Date;
  /** The file's own name, as the browser gave it, when the use records one. */
  fileName?: string | null;
}

/** An upload address handed to the browser, and the id a command keeps it by. */
export interface Upload {
  uploadId: string;
  url: string;
}

/** An upload a command will not keep. The message says why, for the person uploading. */
export class FileRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FileRefused";
  }
}

/** What a virus scanner says about a file's bytes. */
export type ScanResult = { verdict: "clean" } | { verdict: "not_scanned" } | { verdict: "infected"; threat: string };

/** The scanner seam (D-132): a ClamAV service later, a fake in tests. */
export interface FileScanner {
  scan(bytes: Uint8Array): Promise<ScanResult>;
}

/** The first release's scanner: none. Every file is kept unscanned (a recorded risk, D-123). */
export const NO_SCANNER: FileScanner = {
  scan: () => Promise.resolve({ verdict: "not_scanned" }),
};

export interface KeepRequest {
  associationId: string;
  uploadId: string;
  /** The types this use accepts. */
  types: readonly FileType[];
  /** At most MAX_FILE_BYTES. */
  maxBytes: number;
  now: Date;
  /** The file's own name, kept for a download when its type alone wouldn't do (D-100). */
  fileName?: string | null;
  /** Called with the file's bytes once it passes every check, before it is kept. */
  inspect?: (bytes: Uint8Array) => void;
}

/** A file the app made itself, to keep in records. */
export interface MadeFile {
  associationId: string;
  bytes: Uint8Array;
  type: FileType;
  now: Date;
  /** The name it downloads under. */
  fileName: string;
}

export interface FileStore {
  /** A one-time address in quarantine for the browser to upload one file to. */
  beginUpload(associationId: string): Promise<Upload>;
  /** Checks a quarantined upload, moves it into records under a new key and records it. */
  keep(tx: Tx, request: KeepRequest): Promise<StoredFile>;
  /**
   * As keep, but leaves recording the file to the caller, for a Staff Console
   * function that records it in the same transaction as the change using it.
   */
  keepUnrecorded(request: KeepRequest): Promise<StoredFile & { storageKey: string }>;
  /** Writes a file the app made into records under a new key and records it. */
  keepMade(tx: Tx, file: MadeFile): Promise<StoredFile>;
  /** As keepMade, but leaves recording the file to the caller, as keepUnrecorded does. */
  keepMadeUnrecorded(file: MadeFile): Promise<StoredFile & { storageKey: string }>;
  /** A kept file of the transaction's Association, with its bytes, or null. */
  read(tx: Tx, fileId: string): Promise<{ file: StoredFile; bytes: Uint8Array } | null>;
  /**
   * The bytes of a kept file by its records key, for a command that has checked
   * the file may be read and returned its key: a Staff Console function, or the
   * records export, which reads its files after its transaction (D-073).
   */
  readKept(storageKey: string): Promise<Uint8Array>;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export function createFileStore(
  storage: ObjectStorage = supabaseObjectStorage(),
  scanner: FileScanner = NO_SCANNER,
): FileStore {
  async function keepUnrecorded({
    associationId,
    uploadId,
    types,
    maxBytes,
    now,
    fileName,
    inspect,
  }: KeepRequest): Promise<StoredFile & { storageKey: string }> {
    if (!new RegExp(`^${associationId}/${UUID}$`).test(uploadId)) {
      throw new FileRefused("That upload doesn't belong to this Association.");
    }
    const bytes = await storage.read("quarantine", uploadId);
    if (!bytes) throw new FileRefused("The upload didn't arrive, or was already used. Choose the file again.");
    if (bytes.length === 0) throw new FileRefused("The file is empty.");
    const limit = Math.min(maxBytes, MAX_FILE_BYTES);
    if (bytes.length > limit) {
      throw new FileRefused(
        `The file is ${megabytes(bytes.length, "up")}; the most allowed is ${megabytes(limit, "down")}.`,
      );
    }
    const type = detectFileType(bytes) ?? "other";
    if (!types.includes(type)) throw new FileRefused(`The file must be ${describeTypes(types)}.`);
    // A file the scanner refuses stays in quarantine and is never kept.
    const scan = await scanner.scan(bytes);
    if (scan.verdict === "infected") {
      throw new FileRefused("The virus check found a problem in this file, so it wasn't kept. Ask the sender for a clean copy.");
    }

    const file: StoredFile = {
      id: randomUUID(),
      associationId,
      contentType: CONTENT_TYPES[type],
      sizeBytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      storedAt: now,
      fileName: keptName(fileName),
    };
    inspect?.(bytes);
    const storageKey = `${associationId}/${file.id}`;
    await storage.move({ bucket: "quarantine", key: uploadId }, { bucket: "records", key: storageKey });
    return { ...file, storageKey };
  }

  async function keepMadeUnrecorded({
    associationId,
    bytes,
    type,
    now,
    fileName,
  }: MadeFile): Promise<StoredFile & { storageKey: string }> {
    if (bytes.length === 0 || bytes.length > MAX_FILE_BYTES) throw new Error(`A made file must hold 1 byte to ${MAX_FILE_BYTES}.`);
    if (detectFileType(bytes) !== type) throw new Error(`A made file isn't the ${type} it claims to be.`);
    const file: StoredFile = {
      id: randomUUID(),
      associationId,
      contentType: CONTENT_TYPES[type],
      sizeBytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      storedAt: now,
      fileName: keptName(fileName),
    };
    const storageKey = `${associationId}/${file.id}`;
    await storage.write("records", storageKey, bytes, file.contentType);
    return { ...file, storageKey };
  }

  return {
    async beginUpload(associationId) {
      // The quarantine key names the Association, so an upload can only ever be
      // kept for the Association it was begun for.
      const uploadId = `${associationId}/${randomUUID()}`;
      return { uploadId, url: await storage.signUpload("quarantine", uploadId) };
    },

    async keep(tx, request) {
      const { storageKey, ...file } = await keepUnrecorded(request);
      await tx.insertInto("storedFile").values({ ...file, storageKey }).execute();
      return file;
    },

    keepUnrecorded,

    async keepMade(tx, made) {
      const { storageKey, ...file } = await keepMadeUnrecorded(made);
      await tx.insertInto("storedFile").values({ ...file, storageKey }).execute();
      return file;
    },

    keepMadeUnrecorded,

    async read(tx, fileId) {
      if (!new RegExp(`^${UUID}$`).test(fileId)) return null;
      const row = await tx.selectFrom("storedFile").selectAll().where("id", "=", fileId).executeTakeFirst();
      if (!row) return null;
      const bytes = await storage.read("records", row.storageKey);
      if (!bytes) throw new Error(`Stored file ${row.id} is missing from records.`);
      const file: StoredFile = {
        id: row.id,
        associationId: row.associationId,
        contentType: row.contentType,
        sizeBytes: Number(row.sizeBytes),
        sha256: row.sha256,
        storedAt: row.storedAt,
        fileName: row.fileName,
      };
      return { file, bytes };
    },

    async readKept(storageKey) {
      const bytes = await storage.read("records", storageKey);
      if (!bytes) throw new Error(`Stored file ${storageKey} is missing from records.`);
      return bytes;
    },
  };
}

/** A browser's file name, without any folder, trimmed to what stored_file allows; null when there's none. */
function keptName(name: string | null | undefined): string | null {
  const base = (name ?? "").split(/[\\/]/).at(-1)!.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return base === "" ? null : base.slice(0, 255);
}

/**
 * How a kept file is served (D-123): with its recorded type, never sniffed, and
 * downloaded rather than opened, except PDFs. An image still shows in an <img>.
 * A file kept with its own name is offered under that name.
 */
export function fileResponse(file: StoredFile, bytes: Uint8Array, { cache }: { cache: "private" | "public" }): Response {
  const inline = file.contentType === CONTENT_TYPES.pdf;
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": file.contentType,
      "Content-Length": String(bytes.length),
      "Content-Disposition": `${inline ? "inline" : "attachment"}${file.fileName ? `; filename*=UTF-8''${encodeURIComponent(file.fileName)}` : ""}`,
      "X-Content-Type-Options": "nosniff",
      // Protected files are never cached (D-119). Public ones are rechecked on each
      // use, so a site taken offline stops serving them at once.
      "Cache-Control": cache === "private" ? "private, no-store" : "public, no-cache",
      ETag: `"${file.sha256}"`,
    },
  });
}

/** To one decimal place, rounded so a file just over a limit never reads as equal to it. */
function megabytes(bytes: number, rounding: "up" | "down"): string {
  const tenths = (rounding === "up" ? Math.ceil : Math.floor)((bytes / (1024 * 1024)) * 10) / 10;
  return `${String(tenths)} MB`;
}
