/**
 * What a file is, read from its own first bytes rather than its name or the type
 * a browser claims (D-123). Pure, so it is tested on its own.
 */

/** "other" is any file that is none of the rest, kept only where any file type is allowed. */
export type FileType = "jpeg" | "png" | "webp" | "pdf" | "other";

export const CONTENT_TYPES: Record<FileType, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
  other: "application/octet-stream",
};

/** The most any one file may be (D-123). */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** The photo types a browser shows everywhere. */
export const PHOTO_TYPES: readonly FileType[] = ["jpeg", "png", "webp"];

/** Any file at all, such as an original that stays in the Workspace (D-100). */
export const ANY_FILE_TYPES: readonly FileType[] = ["pdf", "jpeg", "png", "webp", "other"];

/** The largest photo, well under the 50 MB file limit, so a page that shows it stays quick to load. */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0) =>
  bytes.length >= offset + signature.length && signature.every((byte, i) => bytes[offset + i] === byte);

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

/** The file's type, or null when it is none of the types the app recognises ("other"). */
export function detectFileType(bytes: Uint8Array): FileType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) return "webp";
  if (startsWith(bytes, ascii("%PDF-"))) return "pdf";
  return null;
}

/** "a JPEG, PNG or WebP image" for the types a command accepts. */
export function describeTypes(types: readonly FileType[]): string {
  if (types.includes("other")) return "any file";
  const names = types.map((type) => (type === "pdf" ? "PDF" : type === "webp" ? "WebP" : type.toUpperCase()));
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : names[0];
  return types.every((type) => type !== "pdf") ? `a ${list} image` : `a ${list} file`;
}
