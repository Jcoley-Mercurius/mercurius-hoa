import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { localSupabaseServiceRoleKey, supabaseUrl } from "@/server/env";
import { createFileStore, FileRefused } from "@/server/files/file-store";
import { supabaseObjectStorage } from "@/server/files/object-storage";

/**
 * Storage with each kind of service key (#202): the legacy service-role JWT the
 * app uses today, and a secret key (sb_secret_…), which replaces it before
 * launch. The local stack's gateway accepts its own secret key, as the hosted
 * gateway accepts a project's own.
 */
const LOCAL_SECRET_KEY = localGatewayKey("secret");
const LOCAL_PUBLISHABLE_KEY = localGatewayKey("publishable");

/**
 * One of the local stack's own new-style keys, read from its running gateway's
 * configuration, so that no key is written into this repository.
 */
function localGatewayKey(kind: "secret" | "publishable"): string {
  const config = execFileSync("docker", ["exec", "supabase_kong_mercurius-hoa", "cat", "/home/kong/kong.yml"], {
    encoding: "utf8",
  });
  const key = new RegExp(`sb_${kind}_[A-Za-z0-9_-]+`).exec(config)?.[0];
  if (!key) throw new Error(`The local Supabase gateway has no ${kind} key: is the stack running?`);
  return key;
}

const PDF = new TextEncoder().encode("%PDF-1.4\n1 0 obj << >> endobj\n%%EOF\n");
const NOW = new Date("2026-12-14T15:00:00Z");
const api = () => `${supabaseUrl()}/storage/v1`;

async function browserPut(url: string, bytes: Uint8Array) {
  return fetch(url, { method: "PUT", headers: { "Content-Type": "application/pdf" }, body: new Uint8Array(bytes) });
}

describe.each([
  { kind: "a legacy service-role JWT", serviceKey: localSupabaseServiceRoleKey() },
  { kind: "a secret key", serviceKey: LOCAL_SECRET_KEY },
])("Storage with $kind", ({ serviceKey }) => {
  const storage = supabaseObjectStorage({ serviceKey });
  const files = createFileStore(storage);

  it("signs a one-time upload the browser PUTs to, keeps it in records and reads it back", async () => {
    const associationId = randomUUID();
    const { uploadId, url } = await files.beginUpload(associationId);
    expect((await browserPut(url, PDF)).ok).toBe(true);
    expect((await browserPut(url, PDF)).ok).toBe(false);

    const kept = await files.keepUnrecorded({ associationId, uploadId, types: ["pdf"], maxBytes: 1_000_000, now: NOW });
    expect(await storage.read("quarantine", uploadId)).toBeNull();
    expect(await files.readKept(kept.storageKey)).toEqual(PDF);
  });

  it("writes a file the app made, once only", async () => {
    const associationId = randomUUID();
    const made = await files.keepMadeUnrecorded({ associationId, bytes: PDF, type: "pdf", now: NOW, fileName: "made.pdf" });
    expect(await files.readKept(made.storageKey)).toEqual(PDF);
    await expect(storage.write("records", made.storageKey, PDF, "application/pdf")).rejects.toThrow(/write an object/);
  });

  it("keeps an upload only for the Association it was begun for", async () => {
    const ours = randomUUID();
    const { uploadId, url } = await files.beginUpload(randomUUID());
    expect((await browserPut(url, PDF)).ok).toBe(true);
    await expect(
      files.keepUnrecorded({ associationId: ours, uploadId, types: ["pdf"], maxBytes: 1_000_000, now: NOW }),
    ).rejects.toThrow(FileRefused);
  });

  it("answers a missing object as missing", async () => {
    expect(await storage.read("records", `${randomUUID()}/${randomUUID()}`)).toBeNull();
  });
});

describe("Storage refuses anyone without the service key (#202)", () => {
  async function keptKey() {
    const files = createFileStore(supabaseObjectStorage({ serviceKey: LOCAL_SECRET_KEY }));
    const made = await files.keepMadeUnrecorded({ associationId: randomUUID(), bytes: PDF, type: "pdf", now: NOW, fileName: "made.pdf" });
    return made.storageKey;
  }

  it("serves a kept file to no one unauthenticated, nor by a public address, nor with a publishable key", async () => {
    const key = await keptKey();
    for (const [path, headers] of [
      [`/object/records/${key}`, {}],
      [`/object/public/records/${key}`, {}],
      [`/object/records/${key}`, { apikey: LOCAL_PUBLISHABLE_KEY }],
      [`/object/authenticated/records/${key}`, { apikey: LOCAL_PUBLISHABLE_KEY }],
    ] as const) {
      const response = await fetch(`${api()}${path}`, { headers });
      expect(response.ok, path).toBe(false);
    }
  });

  it("lets no one unauthenticated sign an upload or move a file", async () => {
    const key = await keptKey();
    const sign = await fetch(`${api()}/object/upload/sign/quarantine/${randomUUID()}/${randomUUID()}`, { method: "POST" });
    expect(sign.ok).toBe(false);
    const move = await fetch(`${api()}/object/move`, {
      method: "POST",
      headers: { apikey: LOCAL_PUBLISHABLE_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ bucketId: "records", sourceKey: key, destinationBucket: "records", destinationKey: `${key}-x` }),
    });
    expect(move.ok).toBe(false);
  });

  it("fails loudly, rather than calling a file missing, when the service key is wrong", async () => {
    const key = await keptKey();
    const wrong = supabaseObjectStorage({ serviceKey: "sb_secret_wrong" });
    await expect(wrong.read("records", key)).rejects.toThrow(/read an object/);
    await expect(wrong.signUpload("quarantine", `${randomUUID()}/${randomUUID()}`)).rejects.toThrow(/sign an upload/);
  });

  it("won't take a publishable key as the service key", () => {
    expect(() => supabaseObjectStorage({ serviceKey: LOCAL_PUBLISHABLE_KEY })).toThrow(/publishable key/);
  });
});
