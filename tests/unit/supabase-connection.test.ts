import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSecureContext, TLSSocket } from "node:tls";

import { X509Certificate } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SUPABASE_CA, supabaseConnection } from "@/server/db/supabase-connection";

const REF = "abcdefghijklmnopqrst";
const OTHER = "tsrqponmlkjihgfedcba";
const POOLED = `postgresql://postgres.${REF}:made-up@aws-0-us-east-1.pooler.supabase.com:6543/postgres`;
const DIRECT = `postgres://postgres:made-up@db.${REF}.supabase.co:5432/postgres`;

describe("which connection strings are a project's own", () => {
  it("accepts the project's pooler and direct addresses", () => {
    expect(supabaseConnection(POOLED, REF)).toMatchObject({ host: "aws-0-us-east-1.pooler.supabase.com", port: 6543, user: `postgres.${REF}` });
    expect(supabaseConnection(DIRECT, REF)).toMatchObject({ host: `db.${REF}.supabase.co`, port: 5432, user: "postgres" });
  });

  it.each([
    ["another server with the project's user", `postgresql://postgres.${REF}:made-up@other-host.example/postgres`],
    ["a name that only starts like Supabase's", `postgresql://postgres.${REF}:made-up@aws-0-us-east-1.pooler.supabase.com.example/postgres`],
    ["a name that only ends like Supabase's", `postgresql://postgres.${REF}:made-up@evil-pooler.supabase.com/postgres`],
    ["an escaped name", `postgresql://postgres.${REF}:made-up@other-host.example%2Faws-0-us-east-1.pooler.supabase.com/postgres`],
    ["another project's pooler user", POOLED.replace(REF, OTHER)],
    ["another project's direct host", DIRECT.replace(REF, OTHER)],
    ["another project's direct host with this project's user", `postgres://postgres.${REF}:made-up@db.${OTHER}.supabase.co/postgres`],
    ["a pooler without the project", `postgresql://postgres:made-up@aws-0-us-east-1.pooler.supabase.com:6543/postgres`],
    ["the local database", "postgres://postgres:postgres@127.0.0.1:54422/postgres"],
    ["another port", POOLED.replace("6543", "7000")],
    ["another database", POOLED.replace(/postgres$/, "other")],
    ["no password", `postgresql://postgres.${REF}@aws-0-us-east-1.pooler.supabase.com:6543/postgres`],
    ["another protocol", POOLED.replace("postgresql:", "https:")],
    ["something that isn't an address", "not a url"],
  ])("refuses %s", (_, connectionString) => {
    expect(supabaseConnection(connectionString, REF)).toBeNull();
  });

  it("keeps the checked server and the certificate check whatever the string's own parameters say", () => {
    for (const extra of ["?host=other-host.example", "?sslmode=disable", "?sslmode=no-verify", "?ssl=false&port=1&user=other"]) {
      expect(supabaseConnection(POOLED + extra, REF)).toEqual(supabaseConnection(POOLED, REF));
    }
    const client = new pg.Client(supabaseConnection(`${POOLED}?host=other-host.example&sslmode=disable`, REF)!);
    expect(client.host).toBe("aws-0-us-east-1.pooler.supabase.com");
    expect(client.ssl).toEqual({ ca: SUPABASE_CA, rejectUnauthorized: true });
  });

  it("trusts Supabase's published authority alone", () => {
    const ca = new X509Certificate(SUPABASE_CA);
    expect(ca.fingerprint256).toBe("80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA");
    expect(ca.subject).toContain("CN=Supabase Root 2021 CA");
  });
});

describe("what a server receives before it has proved its name", () => {
  let folder: string;
  const read = (name: string) => readFileSync(join(folder, name), "utf8");

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), "supabase-connection-"));
    const openssl = (...args: string[]) => execFileSync("openssl", args, { cwd: folder, stdio: "pipe" });
    const key = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"];
    openssl("req", "-x509", ...key, "-keyout", "ca.key", "-out", "ca.crt", "-days", "2", "-subj", "/CN=Test CA");
    for (const name of ["localhost", "other.example"]) {
      openssl("req", ...key, "-keyout", `${name}.key`, "-out", `${name}.csr`, "-subj", `/CN=${name}`);
      writeFileSync(join(folder, `${name}.ext`), `subjectAltName=DNS:${name}\n`);
      openssl("x509", "-req", "-in", `${name}.csr`, "-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial", "-days", "2", "-out", `${name}.crt`, "-extfile", `${name}.ext`);
    }
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  /** Connects to a stand-in server with `certificate`, or without TLS, trusting `ca`: the error, and all the server could read. */
  async function connectTo(certificate: string | null, ca: string) {
    let received = "";
    const server = createServer((socket) => {
      socket.on("error", () => undefined);
      socket.once("data", () => {
        if (!certificate) {
          socket.on("data", (data) => (received += data.toString("latin1")));
          return void socket.write("N");
        }
        socket.write("S");
        const secure = new TLSSocket(socket, {
          isServer: true,
          secureContext: createSecureContext({ key: read(`${certificate}.key`), cert: read(`${certificate}.crt`) }),
        });
        secure.on("error", () => undefined);
        secure.on("data", (data) => {
          received += data.toString("latin1");
          secure.destroy();
        });
      });
    });
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    const connection = supabaseConnection(POOLED, REF)!;
    const client = new pg.Client({
      ...connection,
      host: "localhost",
      port: (server.address() as AddressInfo).port,
      ssl: { ...connection.ssl, ca },
    });
    client.on("error", () => undefined);
    const error = (await client.connect().then(() => null, (thrown: unknown) => thrown)) as (Error & { code?: string }) | null;
    await client.end().catch(() => undefined);
    server.close();
    return { error, received };
  }

  it("gets nothing without TLS", async () => {
    const { error, received } = await connectTo(null, SUPABASE_CA);
    expect(error?.message).toMatch(/does not support SSL/);
    expect(received).toBe("");
  });

  it("gets nothing with a certificate Supabase didn't issue", async () => {
    const { error, received } = await connectTo("localhost", SUPABASE_CA);
    expect(error?.code).toMatch(/^(UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|SELF_SIGNED_CERT_IN_CHAIN)$/);
    expect(received).toBe("");
  });

  it("gets nothing with a trusted certificate for another name", async () => {
    const { error, received } = await connectTo("other.example", read("ca.crt"));
    expect(error?.code).toBe("ERR_TLS_CERT_ALTNAME_INVALID");
    expect(received).toBe("");
  });

  it("gets the user name once its certificate is trusted and in its name", async () => {
    const { received } = await connectTo("localhost", read("ca.crt"));
    expect(received).toContain(`postgres.${REF}`);
  });
});
