import type pg from "pg";

/**
 * Supabase Root 2021 CA, the certificate authority behind every hosted project's
 * database and pooler, as Supabase publishes it. It is public, and valid to
 * 2031-04-26. Node's own list doesn't have it.
 * SHA-256 80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA
 */
export const SUPABASE_CA = `-----BEGIN CERTIFICATE-----
MIIDxDCCAqygAwIBAgIUbLxMod62P2ktCiAkxnKJwtE9VPYwDQYJKoZIhvcNAQEL
BQAwazELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5l
dyBDYXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJh
c2UgUm9vdCAyMDIxIENBMB4XDTIxMDQyODEwNTY1M1oXDTMxMDQyNjEwNTY1M1ow
azELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5ldyBD
YXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJhc2Ug
Um9vdCAyMDIxIENBMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqQXW
QyHOB+qR2GJobCq/CBmQ40G0oDmCC3mzVnn8sv4XNeWtE5XcEL0uVih7Jo4Dkx1Q
DmGHBH1zDfgs2qXiLb6xpw/CKQPypZW1JssOTMIfQppNQ87K75Ya0p25Y3ePS2t2
GtvHxNjUV6kjOZjEn2yWEcBdpOVCUYBVFBNMB4YBHkNRDa/+S4uywAoaTWnCJLUi
cvTlHmMw6xSQQn1UfRQHk50DMCEJ7Cy1RxrZJrkXXRP3LqQL2ijJ6F4yMfh+Gyb4
O4XajoVj/+R4GwywKYrrS8PrSNtwxr5StlQO8zIQUSMiq26wM8mgELFlS/32Uclt
NaQ1xBRizkzpZct9DwIDAQABo2AwXjALBgNVHQ8EBAMCAQYwHQYDVR0OBBYEFKjX
uXY32CztkhImng4yJNUtaUYsMB8GA1UdIwQYMBaAFKjXuXY32CztkhImng4yJNUt
aUYsMA8GA1UdEwEB/wQFMAMBAf8wDQYJKoZIhvcNAQELBQADggEBAB8spzNn+4VU
tVxbdMaX+39Z50sc7uATmus16jmmHjhIHz+l/9GlJ5KqAMOx26mPZgfzG7oneL2b
VW+WgYUkTT3XEPFWnTp2RJwQao8/tYPXWEJDc0WVQHrpmnWOFKU/d3MqBgBm5y+6
jB81TU/RG2rVerPDWP+1MMcNNy0491CTL5XQZ7JfDJJ9CCmXSdtTl4uUQnSuv/Qx
Cea13BX2ZgJc7Au30vihLhub52De4P/4gonKsNHYdbWjg7OWKwNv/zitGDVDB9Y2
CMTyZKG3XEu5Ghl1LEnI3QmEKsqaCLv12BnVjbkSeZsMnevJPs1Ye6TjjJwdik5P
o/bKiIz+Fq8=
-----END CERTIFICATE-----`;

const POOLER = /^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/;

/**
 * How to connect to one Supabase project, from a connection string someone
 * pasted; null unless it names that project at Supabase's own server: its direct
 * host, or a pooler with the project in the user name. A pooler's user alone
 * proves nothing, since any host can be given one.
 *
 * The driver is given each part, never the string: a string's own parameters
 * (`?host=`, `?sslmode=`) would override the host checked here and the
 * certificate check. The driver sends the user name and password only after the
 * server has proved its name with a certificate from Supabase.
 */
export function supabaseConnection(connectionString: string, projectRef: string) {
  let url: URL;
  let user: string;
  let password: string;
  try {
    url = new URL(connectionString);
    user = decodeURIComponent(url.username);
    password = decodeURIComponent(url.password);
  } catch {
    return null;
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") return null;
  if (!/^[a-z0-9]{20}$/.test(projectRef) || !password) return null;
  const direct = url.hostname === `db.${projectRef}.supabase.co` && user === "postgres";
  const pooled = POOLER.test(url.hostname) && user === `postgres.${projectRef}`;
  if (!direct && !pooled) return null;
  if (!["", "5432", "6543"].includes(url.port) || url.pathname !== "/postgres") return null;
  return {
    host: url.hostname,
    port: Number(url.port || "5432"),
    user,
    password,
    database: "postgres",
    ssl: { ca: SUPABASE_CA, rejectUnauthorized: true },
    // A connection that goes quiet ends as a failure, not a wait without end.
    connectionTimeoutMillis: 15_000,
    query_timeout: 30_000,
  } satisfies pg.ClientConfig;
}
