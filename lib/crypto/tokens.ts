import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Application-layer encryption for sensitive secrets we persist to Postgres
 * (currently: Google OAuth access/refresh tokens).
 *
 * Why this exists alongside Supabase's at-rest disk encryption:
 *   - At-rest disk encryption only protects against someone stealing the
 *     physical disk. Anyone who can SELECT from the database (a leaked
 *     service-role key, a SQL-injection bug, an exposed backup) sees
 *     plaintext.
 *   - App-layer encryption ensures the database never holds the plaintext
 *     in the first place. Decrypting requires TOKEN_ENCRYPTION_KEY, which
 *     lives only in server-side env vars.
 *
 * Format: ASCII string `v1:<base64(iv || authTag || ciphertext)>`
 *   - Version prefix is grep-able and lets us rotate algorithms/keys later
 *     by adding a v2 branch without breaking existing rows.
 *   - 12-byte IV (GCM standard), 16-byte auth tag, then ciphertext.
 */

const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

function getKey(): Buffer {
  const raw = process.env.TOKEN_ENCRYPTION_KEY;
  if (!raw) {
    throw new Error(
      "TOKEN_ENCRYPTION_KEY is not set. Generate one with `openssl rand -base64 32` and add it to .env.local.",
    );
  }
  const key = Buffer.from(raw, "base64");
  if (key.length !== KEY_BYTES) {
    throw new Error(
      `TOKEN_ENCRYPTION_KEY must decode to ${KEY_BYTES} bytes (got ${key.length}). Use \`openssl rand -base64 32\`.`,
    );
  }
  return key;
}

/**
 * Encrypt a UTF-8 string. Returns the versioned `v1:<base64>` envelope ready
 * to write to a `text` column.
 */
export function encryptToken(plaintext: string): string {
  const key = getKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  const envelope = Buffer.concat([iv, authTag, ciphertext]);
  return `${VERSION}:${envelope.toString("base64")}`;
}

/**
 * Decrypt a `v1:<base64>` envelope produced by `encryptToken`. Throws on
 * malformed input, unknown version, or auth-tag mismatch (i.e., tampering
 * or wrong key).
 */
export function decryptToken(envelope: string): string {
  const sep = envelope.indexOf(":");
  if (sep === -1) {
    throw new Error("encrypted token: missing version prefix");
  }
  const version = envelope.slice(0, sep);
  if (version !== VERSION) {
    throw new Error(`encrypted token: unknown version "${version}"`);
  }

  const buf = Buffer.from(envelope.slice(sep + 1), "base64");
  if (buf.length < IV_BYTES + TAG_BYTES) {
    throw new Error("encrypted token: payload too short");
  }

  const iv = buf.subarray(0, IV_BYTES);
  const authTag = buf.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = buf.subarray(IV_BYTES + TAG_BYTES);

  const key = getKey();
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return plaintext.toString("utf8");
}
