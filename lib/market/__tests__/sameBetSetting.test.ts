import { afterEach, describe, expect, it, vi } from "vitest";

const getOptionalDb = vi.fn();
vi.mock("../../db/optionalClient", () => ({ getOptionalDb: (...a: unknown[]) => getOptionalDb(...a) }));

import { loadExecutionConfig } from "../executionConfig";
import { getSameBetOverride, hydrateSameBetSetting, resetSameBetSettingForTests, setSameBetOverride } from "../sameBetSetting";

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

describe("sameBetSetting", () => {
  afterEach(() => {
    resetSameBetSettingForTests();
    getOptionalDb.mockReset();
    vi.unstubAllEnvs();
  });

  it("is off by default, and the dashboard switch turns the same-bet cap on and off for live AND demo (demo mirrors live, 2026-12-04)", () => {
    getOptionalDb.mockReturnValue(null);
    vi.stubEnv("BREAKOUT_CORRELATION_CAP_ENABLED", "");
    expect(getSameBetOverride()).toBeNull();
    expect(loadExecutionConfig("live").breakoutCorrelationCapEnabled).toBe(false);
    setSameBetOverride(true);
    expect(loadExecutionConfig("live").breakoutCorrelationCapEnabled).toBe(true);
    expect(loadExecutionConfig("demo").breakoutCorrelationCapEnabled).toBe(true);
    setSameBetOverride(false);
    expect(loadExecutionConfig("live").breakoutCorrelationCapEnabled).toBe(false);
    expect(loadExecutionConfig("demo").breakoutCorrelationCapEnabled).toBe(false);
  });

  it("restores the saved choice after a restart, retrying a failed DB read", async () => {
    getOptionalDb.mockReturnValue(fakeDb("on", 2));
    await hydrateSameBetSetting(() => Promise.resolve());
    expect(getSameBetOverride()).toBe(true);
  });

  it("never overwrites a choice made while the restore was still retrying", async () => {
    getOptionalDb.mockReturnValue(fakeDb("on", 1));
    setSameBetOverride(false);
    await hydrateSameBetSetting(() => Promise.resolve());
    expect(getSameBetOverride()).toBe(false);
  });
});
