import { afterEach, describe, expect, it, vi } from "vitest";

const getOptionalDb = vi.fn();
vi.mock("../../db/optionalClient", () => ({ getOptionalDb: (...a: unknown[]) => getOptionalDb(...a) }));

import { loadExecutionConfig } from "../executionConfig";
import { resetTokyoSettingForTests, setTokyoOverride } from "../tokyoSetting";

describe("tokyoSetting", () => {
  afterEach(() => {
    resetTokyoSettingForTests();
    getOptionalDb.mockReset();
    vi.unstubAllEnvs();
  });

  it("adds the Tokyo breakout to the live autopilot list by default, and the switch takes it out", () => {
    getOptionalDb.mockReturnValue(null);
    vi.stubEnv("BREAKOUT_4H_ENABLED", "false"); // the 4h switch has its own tests
    vi.stubEnv("AUTOPILOT_SOURCES", "london_breakout");
    expect(loadExecutionConfig("live").autopilotSources).toEqual(["london_breakout", "tokyo_breakout"]);
    setTokyoOverride(false);
    expect(loadExecutionConfig("live").autopilotSources).toEqual(["london_breakout"]);
    setTokyoOverride(true);
    expect(loadExecutionConfig("live").autopilotSources).toEqual(["london_breakout", "tokyo_breakout"]);
  });

  it("leaves an empty list (every engine) alone, and trades Tokyo at its own 0.25% risk", () => {
    getOptionalDb.mockReturnValue(null);
    vi.stubEnv("AUTOPILOT_SOURCES", "");
    expect(loadExecutionConfig("live").autopilotSources).toEqual([]);
    expect(loadExecutionConfig("live").tokyoRiskPerTradePct).toBe(0.25);
  });
});
