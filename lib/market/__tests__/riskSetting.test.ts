import { afterEach, describe, expect, it, vi } from "vitest";

const getOptionalDb = vi.fn();
vi.mock("../../db/optionalClient", () => ({ getOptionalDb: (...a: unknown[]) => getOptionalDb(...a) }));

import { getRiskPctOverride, hydrateRiskSetting, normalizeRiskPct, resetRiskSettingForTests, setRiskPctOverride } from "../riskSetting";

function fakeDb(stored: string | null, failures = 0) {
  let calls = 0;
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: () => (++calls <= failures ? Promise.reject(new Error("ETIMEDOUT")) : Promise.resolve(stored === null ? [] : [{ mode: stored }])),
        }),
      }),
    }),
    insert: () => ({ values: () => ({ onConflictDoUpdate: () => ({ catch: () => Promise.resolve() }) }) }),
  };
}

describe("riskSetting", () => {
  afterEach(() => {
    resetRiskSettingForTests();
    getOptionalDb.mockReset();
  });

  it("snaps to 0.25 steps inside 0.25-3% and rejects garbage", () => {
    expect(normalizeRiskPct(1.1)).toBe(1);
    expect(normalizeRiskPct(1.4)).toBe(1.5);
    expect(normalizeRiskPct(10)).toBe(3);
    expect(normalizeRiskPct(0)).toBe(0.25);
    expect(normalizeRiskPct(Number.NaN)).toBeNull();
  });

  it("has no override until set, then reports the dashboard's choice", () => {
    getOptionalDb.mockReturnValue(null);
    expect(getRiskPctOverride()).toBeNull();
    expect(setRiskPctOverride(1.5)).toBe(1.5);
    expect(getRiskPctOverride()).toBe(1.5);
  });

  it("restores the saved choice after a restart, retrying a failed DB read", async () => {
    getOptionalDb.mockReturnValue(fakeDb("1.25", 2));
    await hydrateRiskSetting(() => Promise.resolve());
    expect(getRiskPctOverride()).toBe(1.25);
  });

  it("never overwrites a choice made while the restore was still retrying", async () => {
    getOptionalDb.mockReturnValue(fakeDb("2", 1));
    setRiskPctOverride(0.5);
    await hydrateRiskSetting(() => Promise.resolve());
    expect(getRiskPctOverride()).toBe(0.5);
  });
});
