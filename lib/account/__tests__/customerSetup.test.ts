import { describe, expect, it } from "vitest";
import { EMPTY_SETUP, SetupPatchSchema, applyPatch, looksLikeSecret, parseSetup } from "../customerSetupModel";

describe("looksLikeSecret", () => {
  it("catches a 64-hex token, a Resend key and a JWT-style MetaApi token", () => {
    expect(looksLikeSecret("a".repeat(64))).toBe(true);
    expect(looksLikeSecret("key is re_MKbwoKZ5_Lj8bFVMCNpGVs1PhMqih1cnz ok")).toBe(true);
    expect(looksLikeSecret("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghij")).toBe(true);
  });
  it("lets ordinary notes through", () => {
    expect(looksLikeSecret("Opened EBC demo, waiting for MetaApi to show Connected. Call Tuesday.")).toBe(false);
    expect(looksLikeSecret("MetaApi account id cdafc3db-3d48-4fcc-960d-fe660aef3495")).toBe(false);
  });
});

describe("SetupPatchSchema", () => {
  it("accepts a normal update", () => {
    expect(SetupPatchSchema.safeParse({ stage: "connected", broker: "EBC", notes: "all good" }).success).toBe(true);
  });
  it("rejects an unknown stage", () => {
    expect(SetupPatchSchema.safeParse({ stage: "rich" }).success).toBe(false);
  });
  it("rejects notes that contain a token", () => {
    const r = SetupPatchSchema.safeParse({ notes: `token ${"b".repeat(64)}` });
    expect(r.success).toBe(false);
  });
  it("rejects over-long notes", () => {
    expect(SetupPatchSchema.safeParse({ notes: "x".repeat(2001) }).success).toBe(false);
  });
});

describe("parseSetup / applyPatch", () => {
  it("falls back to defaults for a missing or broken row", () => {
    expect(parseSetup(null)).toEqual(EMPTY_SETUP);
    expect(parseSetup("{not json")).toEqual(EMPTY_SETUP);
    expect(parseSetup(JSON.stringify({ stage: "nonsense", broker: 5 }))).toEqual(EMPTY_SETUP);
  });
  it("reads a saved record back", () => {
    const saved = { stage: "ready", tier: "vip", disabled: true, broker: "EBC", contact: "0801", notes: "n", updatedAt: 5 };
    expect(parseSetup(JSON.stringify(saved))).toEqual(saved);
  });
  it("applies only the fields that were sent and stamps the time", () => {
    const next = applyPatch({ ...EMPTY_SETUP, broker: "EBC", notes: "keep" }, { stage: "connected" }, 99);
    expect(next).toEqual({ stage: "connected", tier: "standard", disabled: false, broker: "EBC", contact: "", notes: "keep", updatedAt: 99 });
  });
  it("keeps the VIP tier when only other fields change, and rejects an unknown tier", () => {
    const vip = { ...EMPTY_SETUP, tier: "vip" as const };
    expect(applyPatch(vip, { notes: "hello" }, 1).tier).toBe("vip");
    expect(SetupPatchSchema.safeParse({ tier: "platinum" }).success).toBe(false);
    expect(SetupPatchSchema.safeParse({ tier: "vip" }).success).toBe(true);
  });
});
