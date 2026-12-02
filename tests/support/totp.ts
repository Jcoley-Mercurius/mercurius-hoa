import { createHmac } from "node:crypto";

/**
 * An authenticator app, for tests: reads the otpauth:// address or setup key the
 * app shows at enrolment and produces the current code (RFC 6238, SHA-1,
 * 6 digits, 30 seconds), as a phone or password manager would.
 */

function base32Decode(text: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of text.replace(/=+$/, "").replace(/\s/g, "").toUpperCase()) {
    const value = alphabet.indexOf(char);
    if (value < 0) throw new Error(`"${char}" is not base32.`);
    bits += value.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

export function setupKeyFromUri(totpUri: string): string {
  const key = new URL(totpUri).searchParams.get("secret");
  if (!key) throw new Error(`No secret in ${totpUri}`);
  return key;
}

export function totpCode(setupKey: string, at: Date = new Date(), stepOffset = 0): string {
  const counter = Math.floor(at.getTime() / 1000 / 30) + stepOffset;
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", base32Decode(setupKey)).update(message).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return binary.toString().padStart(6, "0");
}
