import { afterEach, describe, expect, it, vi } from "vitest";

const getOptionalDb = vi.fn();
vi.mock("../../db/optionalClient", () => ({ getOptionalDb: (...a: unknown[]) => getOptionalDb(...a) }));

import { loadExecutionConfig } from "../executionConfig";
import { resetGrowthLadderSettingForTests, setGrowthLadderOverride } from "../growthLadderSetting";

describe("growthLadderSetting", () => {
  afterEach(() => {
    resetGrowthLadderSettingForTests();
    getOptionalDb.mockReset();
    vi.unstubAllEnvs();
  });

  it("is OFF by default: nothing changes the risk until the operator turns it on", () => {
    getOptionalDb.mockReturnValue(null);
    expect(loadExecutionConfig("live").growthLadderEnabled).toBe(false);
  });

  it("the dashboard switch turns it on and off for the live account", () => {
    getOptionalDb.mockReturnValue(null);
    setGrowthLadderOverride(true);
    expect(loadExecutionConfig("live").growthLadderEnabled).toBe(true);
    setGrowthLadderOverride(false);
    expect(loadExecutionConfig("live").growthLadderEnabled).toBe(false);
  });

  it("the dashboard choice wins over GROWTH_LADDER_ENABLED, and the env var alone can turn it on", () => {
    getOptionalDb.mockReturnValue(null);
    vi.stubEnv("GROWTH_LADDER_ENABLED", "true");
    expect(loadExecutionConfig("live").growthLadderEnabled).toBe(true);
    setGrowthLadderOverride(false);
    expect(loadExecutionConfig("live").growthLadderEnabled).toBe(false);
  });

  it("applies to the demo account too (demo mirrors live)", () => {
    getOptionalDb.mockReturnValue(null);
    setGrowthLadderOverride(true);
    expect(loadExecutionConfig("demo").growthLadderEnabled).toBe(true);
    setGrowthLadderOverride(false);
    expect(loadExecutionConfig("demo").growthLadderEnabled).toBe(false);
  });

  it("caps the ladder at 1.5% unless GROWTH_LADDER_MAX_RISK_PCT says otherwise", () => {
    getOptionalDb.mockReturnValue(null);
    expect(loadExecutionConfig("live").growthLadderMaxRiskPct).toBe(1.5);
    vi.stubEnv("GROWTH_LADDER_MAX_RISK_PCT", "1.25");
    expect(loadExecutionConfig("live").growthLadderMaxRiskPct).toBe(1.25);
  });
});
