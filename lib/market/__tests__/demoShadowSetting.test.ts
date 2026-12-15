import { afterEach, describe, expect, it, vi } from "vitest";

const getOptionalDb = vi.fn();
vi.mock("../../db/optionalClient", () => ({ getOptionalDb: (...a: unknown[]) => getOptionalDb(...a) }));

import { loadExecutionConfig } from "../executionConfig";
import { LONDON_WIDER_STOP_MULTIPLE } from "../londonStop";
import { isDemoShadowEnabled, resetDemoShadowSettingForTests, setDemoShadowOverride, shouldShadowToDemo, type ShadowDecisionInput } from "../demoShadowSetting";

const base: ShadowDecisionInput = { enabled: true, demoConfigured: true, mode: "live", locked: false, source: "london_breakout", autopilotSources: [] };

describe("demoShadowSetting", () => {
  afterEach(() => {
    resetDemoShadowSettingForTests();
    getOptionalDb.mockReset();
    vi.unstubAllEnvs();
  });

  it("is OFF by default", () => {
    getOptionalDb.mockReturnValue(null);
    expect(isDemoShadowEnabled()).toBe(false);
  });

  it("the dashboard switch turns it on and off, and wins over DEMO_SHADOW_ENABLED", () => {
    getOptionalDb.mockReturnValue(null);
    vi.stubEnv("DEMO_SHADOW_ENABLED", "true");
    expect(isDemoShadowEnabled()).toBe(true);
    setDemoShadowOverride(false);
    expect(isDemoShadowEnabled()).toBe(false);
    setDemoShadowOverride(true);
    expect(isDemoShadowEnabled()).toBe(true);
  });

  it("the demo account follows live's wider-stop and growth-ladder switches, not the shadow switch", () => {
    getOptionalDb.mockReturnValue(null);
    setDemoShadowOverride(true);
    expect(loadExecutionConfig("demo").londonStopMultiple).toBe(1); // live's own switch is off
    expect(loadExecutionConfig("demo").growthLadderEnabled).toBe(false);
    vi.stubEnv("LONDON_WIDER_STOP_ENABLED", "true");
    vi.stubEnv("GROWTH_LADDER_ENABLED", "true");
    expect(loadExecutionConfig("live").londonStopMultiple).toBe(LONDON_WIDER_STOP_MULTIPLE);
    expect(loadExecutionConfig("demo").londonStopMultiple).toBe(LONDON_WIDER_STOP_MULTIPLE);
    expect(loadExecutionConfig("demo").growthLadderEnabled).toBe(true);
    setDemoShadowOverride(false);
    expect(loadExecutionConfig("demo").londonStopMultiple).toBe(LONDON_WIDER_STOP_MULTIPLE); // the shadow no longer decides it
  });

  it("mirrors a London or Tokyo breakout only while ON, configured, LIVE and unlocked", () => {
    expect(shouldShadowToDemo(base)).toBe(true);
    expect(shouldShadowToDemo({ ...base, source: "tokyo_breakout" })).toBe(true);
    expect(shouldShadowToDemo({ ...base, enabled: false })).toBe(false);
    expect(shouldShadowToDemo({ ...base, demoConfigured: false })).toBe(false);
    expect(shouldShadowToDemo({ ...base, mode: "demo" })).toBe(false);
    expect(shouldShadowToDemo({ ...base, mode: "analysis" })).toBe(false);
    expect(shouldShadowToDemo({ ...base, locked: true })).toBe(false);
  });

  it("ignores other engines and respects AUTOPILOT_SOURCES", () => {
    expect(shouldShadowToDemo({ ...base, source: "unknown_engine" })).toBe(false);
    expect(shouldShadowToDemo({ ...base, autopilotSources: ["london_breakout"] })).toBe(true);
    expect(shouldShadowToDemo({ ...base, autopilotSources: ["tokyo_breakout"] })).toBe(false);
  });
});
