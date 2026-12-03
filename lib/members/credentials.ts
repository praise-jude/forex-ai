import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Encrypts a member's MetaApi token before it is stored. AES-256-GCM with a key that lives only in the server's
 * settings (MEMBER_CRED_KEY, 32 random bytes as base64) and never in the database, so a copy of the database
 * alone does not reveal any token. No API ever returns a stored token.
 *
 * Without MEMBER_CRED_KEY the whole member pilot is switched off (nothing can be stored).
 */

/** The key from MEMBER_CRED_KEY, or null when it is missing or the wrong size. Make one with:
 *  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))" */
export function readCredentialKey(env: Record<string, string | undefined> = process.env): Buffer | null {
  const raw = env.MEMBER_CRED_KEY?.trim();
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  return key.length === 32 ? key : null;
}

/** Format: v1.<iv>.<auth tag>.<ciphertext>, each base64url. */
export function encryptSecret(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

/** The original text, or null when the blob is malformed, was altered, or the key is wrong. Never throws. */
export function decryptSecret(blob: string, key: Buffer): string | null {
  try {
    const [version, iv, tag, ct] = blob.split(".");
    if (version !== "v1" || !iv || !tag || !ct) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
