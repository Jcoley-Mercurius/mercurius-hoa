"use client";

import { MAX_FILE_BYTES } from "@/server/files/file-types";

/**
 * How a form sends a file (D-123), in the Workspace or the Staff Console: the
 * chosen file goes from the browser to a one-time address in quarantine, and the
 * form's action gets the upload's id in place of the file, for its command to
 * check and keep, with the file's own name as <uploadField>Name.
 */
export async function withUploadedFile<State extends { problem: string | null; values?: Record<string, string> }>(
  form: FormData,
  {
    fileField,
    uploadField,
    what,
    begin,
  }: {
    /** The file input's name. */
    fileField: string;
    /** The name the upload's id is sent under. */
    uploadField: string;
    /** "The document", "The Bid's file": named in a problem. */
    what: string;
    begin: () => Promise<{ uploadId: string; url: string }>;
  },
  action: (form: FormData) => Promise<State>,
): Promise<State> {
  // Every form state's other fields are optional, so a problem alone is one.
  const problem = (message: string) => ({ problem: message, values: valuesOf(form) }) as State;
  const file = form.get(fileField);
  form.delete(fileField);
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_FILE_BYTES) {
      return problem(`${what} must be at most ${MAX_FILE_BYTES / (1024 * 1024)} MB.`);
    }
    const upload = await begin();
    const response = await fetch(upload.url, {
      method: "PUT",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
    }).catch(() => null);
    if (!response?.ok) {
      return problem(`${what} didn't upload. Check your connection and try again.`);
    }
    form.set(uploadField, upload.uploadId);
    form.set(`${uploadField}Name`, file.name);
  }
  return action(form);
}

function valuesOf(form: FormData): Record<string, string> {
  return Object.fromEntries([...form.entries()].map(([key, value]) => [key, String(value)]));
}
