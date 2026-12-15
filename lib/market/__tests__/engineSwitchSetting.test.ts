import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../db/optionalClient", () => ({ getOptionalDb: () => null }));

import { resetEngineSwitchSettingsForTests, setEngineSwitch } from "../engineSwitchSetting";
import { isDemoOnlyEngine, isEngineOn } from "../signalVisibility";
import { loadExecutionConfig } from "../executionConfig";

describe("engine test switches (SMC, Range, Trend)", () => {
  afterEach(() => {
    resetEngineSwitchSettingsForTests();
    vi.unstubAllEnvs();
  });

  it("are off by default, so the engines stay off while the live list names other engines", () => {
    vi.stubEnv("AUTOPILOT_SOURCES", "london_breakout");
    for (const engine of ["smc", "mean_reversion", "trend_continuation"] as const) {
      expect(isEngineOn(engine)).toBe(false);
      expect(isDemoOnlyEngine(engine)).toBe(false);
    }
  });

  it("the demo switch runs an engine as demo only, per engine", () => {
    vi.stubEnv("AUTOPILOT_SOURCES", "london_breakout");
    setEngineSwitch("mean_reversion", "demo", true);
    expect(isEngineOn("mean_reversion")).toBe(true);
    expect(isDemoOnlyEngine("mean_reversion")).toBe(true);
    expect(isEngineOn("trend_continuation")).toBe(false);
    expect(loadExecutionConfig("live").autopilotSources).not.toContain("mean_reversion");
    setEngineSwitch("mean_reversion", "demo", false);
    expect(isEngineOn("mean_reversion")).toBe(false);
  });

  it("the live switch puts the engine on the live list, so live and demo both trade it", () => {
    vi.stubEnv("AUTOPILOT_SOURCES", "london_breakout");
    setEngineSwitch("trend_continuation", "live", true);
    expect(loadExecutionConfig("live").autopilotSources).toContain("trend_continuation");
    expect(isEngineOn("trend_continuation")).toBe(true);
    expect(isDemoOnlyEngine("trend_continuation")).toBe(false);
    setEngineSwitch("trend_continuation", "live", false);
    expect(loadExecutionConfig("live").autopilotSources).not.toContain("trend_continuation");
  });

  it("is not demo only when the live list already includes the engine", () => {
    vi.stubEnv("AUTOPILOT_SOURCES", "london_breakout,smc");
    setEngineSwitch("smc", "demo", true);
    expect(isDemoOnlyEngine("smc")).toBe(false);
  });
});
