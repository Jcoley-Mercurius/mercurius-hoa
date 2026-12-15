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

/**
 * The headers that carry Storage's service key (#202). A secret key
 * (`sb_secret_…`) goes on `apikey` only, never as a Bearer token: the gateway
 * swaps it for a short-lived service JWT. A legacy service-role JWT goes on both.
 * A publishable key is refused: it can't reach the private buckets.
 */
export function storageHeaders(serviceKey: string): Record<string, string> {
  if (serviceKey.startsWith("sb_publishable_")) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY holds a publishable key; Storage needs a secret key.");
  }
  if (serviceKey.startsWith("sb_")) return { apikey: serviceKey };
  return { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey };
}

/** Supabase Storage, called with the service key from server code only. */
export function supabaseObjectStorage({
  url = supabaseUrl(),
  serviceKey = supabaseServiceRoleKey(),
}: { url?: string; serviceKey?: string } = {}): ObjectStorage {
  const api = `${url}/storage/v1`;
  const headers = storageHeaders(serviceKey);
  const path = (bucket: Bucket, key: string) => `${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;

  function refused(status: number, body: string, doing: string): never {
    throw new Error(`Storage refused to ${doing} (${status}): ${body.slice(0, 200)}`);
  }

  async function failed(response: Response, doing: string): Promise<never> {
    refused(response.status, await response.text().catch(() => ""), doing);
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
      // Storage answers a missing object with 400 or 404 and "not_found". It
      // answers a key it doesn't accept the same way but with "Bucket not
      // found", since the key sees no buckets: that is a failure, never "missing".
      if (response.status === 404 || response.status === 400) {
        const body = await response.text().catch(() => "");
        if (objectNotFound(body)) return null;
        refused(response.status, body, "read an object");
      }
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

/** Whether Storage's error body says the object, rather than its bucket, isn't there. */
function objectNotFound(body: string): boolean {
  try {
    const error = JSON.parse(body) as { error?: string; code?: string };
    return error.error === "not_found" || error.code === "NoSuchKey";
  } catch {
    return false;
  }
}
