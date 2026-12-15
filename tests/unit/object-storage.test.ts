import { describe, expect, it } from "vitest";

import { storageHeaders } from "@/server/files/object-storage";

describe("Storage's service-key headers (#202)", () => {
  it("send a secret key on apikey only, never as a Bearer token", () => {
    expect(storageHeaders("sb_secret_abc")).toEqual({ apikey: "sb_secret_abc" });
  });

  it("send a legacy service-role JWT on both headers", () => {
    expect(storageHeaders("eyJ.a.b")).toEqual({ Authorization: "Bearer eyJ.a.b", apikey: "eyJ.a.b" });
  });

  it("refuse a publishable key, which can't reach the private buckets", () => {
    expect(() => storageHeaders("sb_publishable_abc")).toThrow(/publishable key/);
  });
});
