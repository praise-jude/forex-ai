import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, readCredentialKey } from "../credentials";

const key = randomBytes(32);

describe("encryptSecret / decryptSecret", () => {
  it("round-trips a token", () => {
    const token = "eyJhbGciOiJIUzI1NiJ9.payload.signature";
    expect(decryptSecret(encryptSecret(token, key), key)).toBe(token);
  });
  it("never stores the token as readable text, and differs each time", () => {
    const a = encryptSecret("secret-token-value", key);
    const b = encryptSecret("secret-token-value", key);
    expect(a).not.toContain("secret-token-value");
    expect(a).not.toBe(b);
  });
  it("returns null for the wrong key, a tampered blob or garbage, and never throws", () => {
    const blob = encryptSecret("abc", key);
    expect(decryptSecret(blob, randomBytes(32))).toBeNull();
    expect(decryptSecret(blob.slice(0, -2) + "xx", key)).toBeNull();
    expect(decryptSecret("not a blob", key)).toBeNull();
    expect(decryptSecret("", key)).toBeNull();
  });
});

describe("readCredentialKey", () => {
  it("accepts a 32-byte base64 key", () => {
    expect(readCredentialKey({ MEMBER_CRED_KEY: randomBytes(32).toString("base64") })?.length).toBe(32);
  });
  it("is null when missing, blank or the wrong size, which switches the pilot off", () => {
    expect(readCredentialKey({})).toBeNull();
    expect(readCredentialKey({ MEMBER_CRED_KEY: "  " })).toBeNull();
    expect(readCredentialKey({ MEMBER_CRED_KEY: randomBytes(16).toString("base64") })).toBeNull();
  });
});
