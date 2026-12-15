import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../db/optionalClient", () => ({ getOptionalDb: () => null }));

import { resetSmcDemoSettingForTests, setSmcDemoOverride } from "../smcDemoSetting";
import { isEngineOn, isSmcDemoOnly } from "../signalVisibility";

describe("SMC (demo only) switch", () => {
  afterEach(() => {
    resetSmcDemoSettingForTests();
    vi.unstubAllEnvs();
  });

  it("is off by default, so SMC stays off while the live list names other engines", () => {
    vi.stubEnv("AUTOPILOT_SOURCES", "london_breakout");
    expect(isEngineOn("smc")).toBe(false);
    expect(isSmcDemoOnly()).toBe(false);
  });

  it("turns the SMC engine on, as demo only, when the live list leaves smc out", () => {
    vi.stubEnv("AUTOPILOT_SOURCES", "london_breakout");
    setSmcDemoOverride(true);
    expect(isEngineOn("smc")).toBe(true);
    expect(isSmcDemoOnly()).toBe(true);
    setSmcDemoOverride(false);
    expect(isEngineOn("smc")).toBe(false);
  });

  it("is not demo only when the live list already includes smc", () => {
    vi.stubEnv("AUTOPILOT_SOURCES", "london_breakout,smc");
    setSmcDemoOverride(true);
    expect(isSmcDemoOnly()).toBe(false);
  });
});
