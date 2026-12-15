import { describe, expect, it } from "vitest";

import { objectNotFound, storageHeaders } from "@/server/files/object-storage";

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

describe("Storage's missing-object answer (#202)", () => {
  // Bodies as Storage v1.70 sends them locally, and as its error-code page documents.
  const missing = {
    "current, with the legacy fields": '{"statusCode":"404","error":"not_found","message":"Object not found","code":"NoSuchKey"}',
    "current only": '{"code":"NoSuchKey","message":"The specified key does not exist."}',
    "legacy, naming the object": '{"statusCode":"404","error":"not_found","message":"Object not found"}',
    "legacy code field, naming the object": '{"httpStatusCode":404,"code":"not_found","message":"Object not found"}',
  };
  const failures = {
    "a bucket the key can't see": '{"statusCode":"404","error":"Bucket not found","message":"Bucket not found","code":"NoSuchBucket"}',
    "access denied": '{"code":"AccessDenied","message":"Access to the specified resource is denied."}',
    "a bad token": '{"code":"InvalidJWT","message":"The provided JWT (JSON Web Token) is invalid."}',
    "a bare legacy not_found": '{"statusCode":"404","error":"not_found","message":"not found or you don\'t have permission"}',
    "legacy not_found for a bucket": '{"statusCode":"404","error":"not_found","message":"Bucket not found"}',
    "a current code that isn't NoSuchKey, despite the legacy field": '{"error":"not_found","message":"Object not found","code":"NoSuchBucket"}',
    "a body that isn't JSON": "<html>Bad gateway</html>",
    "JSON null": "null",
    "an empty body": "",
  };

  it.each(Object.entries(missing))("reads %s as a missing object", (_, body) => {
    expect(objectNotFound(body)).toBe(true);
  });

  it.each(Object.entries(failures))("reads %s as a failure, never as missing", (_, body) => {
    expect(objectNotFound(body)).toBe(false);
  });
});
