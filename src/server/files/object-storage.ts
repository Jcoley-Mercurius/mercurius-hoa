import { supabaseServiceRoleKey, supabaseUrl } from "@/server/env";

/**
 * The storage adapter under the file-store module (D-117, D-123, ADR-0003). Only
 * the file-store module uses it. It has no delete operation: a kept file is never
 * removed, and moving an upload out of quarantine is the only way one goes away.
 */
export interface ObjectStorage {
  /** A one-time address the browser PUTs one object to. It refuses a second upload. */
  signUpload(bucket: Bucket, key: string): Promise<string>;
  /** The object's bytes, or null if there is none. */
  read(bucket: Bucket, key: string): Promise<Uint8Array | null>;
  /** Moves an object to another bucket and key. */
  move(from: { bucket: Bucket; key: string }, to: { bucket: Bucket; key: string }): Promise<void>;
  /** Writes a new object. It refuses one that already exists. */
  write(bucket: Bucket, key: string, bytes: Uint8Array, contentType: string): Promise<void>;
}

export type Bucket = "quarantine" | "records";

/** Supabase Storage, called with the service key from server code only. */
export function supabaseObjectStorage({
  url = supabaseUrl(),
  serviceKey = supabaseServiceRoleKey(),
}: { url?: string; serviceKey?: string } = {}): ObjectStorage {
  const api = `${url}/storage/v1`;
  const headers = { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey };
  const path = (bucket: Bucket, key: string) => `${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;

  async function failed(response: Response, doing: string): Promise<never> {
    const body = await response.text().catch(() => "");
    throw new Error(`Storage refused to ${doing} (${response.status}): ${body.slice(0, 200)}`);
  }

  return {
    async signUpload(bucket, key) {
      const response = await fetch(`${api}/object/upload/sign/${path(bucket, key)}`, { method: "POST", headers });
      if (!response.ok) await failed(response, "sign an upload");
      const { url: signed } = (await response.json()) as { url: string };
      return `${api}${signed}`;
    },

    async read(bucket, key) {
      const response = await fetch(`${api}/object/${path(bucket, key)}`, { headers, cache: "no-store" });
      // Storage answers a missing object with 400 or 404.
      if (response.status === 404 || response.status === 400) return null;
      if (!response.ok) await failed(response, "read an object");
      return new Uint8Array(await response.arrayBuffer());
    },

    async move(from, to) {
      const response = await fetch(`${api}/object/move`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          bucketId: from.bucket,
          sourceKey: from.key,
          destinationBucket: to.bucket,
          destinationKey: to.key,
        }),
      });
      if (!response.ok) await failed(response, "move an object");
    },

    async write(bucket, key, bytes, contentType) {
      const response = await fetch(`${api}/object/${path(bucket, key)}`, {
        method: "POST",
        headers: { ...headers, "Content-Type": contentType, "x-upsert": "false" },
        body: new Uint8Array(bytes),
      });
      if (!response.ok) await failed(response, "write an object");
    },
  };
}
