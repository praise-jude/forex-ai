import { afterEach, describe, expect, it, vi } from "vitest";

const getOptionalDb = vi.fn();
vi.mock("../../db/optionalClient", () => ({ getOptionalDb: (...a: unknown[]) => getOptionalDb(...a) }));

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
    expect(shouldShadowToDemo({ ...base, source: "smc" })).toBe(false);
    expect(shouldShadowToDemo({ ...base, autopilotSources: ["london_breakout"] })).toBe(true);
    expect(shouldShadowToDemo({ ...base, autopilotSources: ["tokyo_breakout"] })).toBe(false);
  });
});
