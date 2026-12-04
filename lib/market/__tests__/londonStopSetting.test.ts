import { afterEach, describe, expect, it, vi } from "vitest";

const getOptionalDb = vi.fn();
vi.mock("../../db/optionalClient", () => ({ getOptionalDb: (...a: unknown[]) => getOptionalDb(...a) }));

import { loadExecutionConfig } from "../executionConfig";
import { LONDON_WIDER_STOP_MULTIPLE } from "../londonStop";
import { resetLondonStopSettingForTests, setLondonStopOverride } from "../londonStopSetting";

describe("londonStopSetting", () => {
  afterEach(() => {
    resetLondonStopSettingForTests();
    getOptionalDb.mockReset();
    vi.unstubAllEnvs();
  });

  it("is OFF by default: the stop stays at the far side of the range (multiple 1)", () => {
    getOptionalDb.mockReturnValue(null);
    expect(loadExecutionConfig("live").londonStopMultiple).toBe(1);
  });

  it("the dashboard switch turns the wider stop on and off for the live account", () => {
    getOptionalDb.mockReturnValue(null);
    setLondonStopOverride(true);
    expect(loadExecutionConfig("live").londonStopMultiple).toBe(LONDON_WIDER_STOP_MULTIPLE);
    setLondonStopOverride(false);
    expect(loadExecutionConfig("live").londonStopMultiple).toBe(1);
  });

  it("the dashboard choice wins over LONDON_WIDER_STOP_ENABLED, and the env var alone can turn it on", () => {
    getOptionalDb.mockReturnValue(null);
    vi.stubEnv("LONDON_WIDER_STOP_ENABLED", "true");
    expect(loadExecutionConfig("live").londonStopMultiple).toBe(LONDON_WIDER_STOP_MULTIPLE);
    setLondonStopOverride(false);
    expect(loadExecutionConfig("live").londonStopMultiple).toBe(1);
  });

  it("applies to the demo account too (demo mirrors live)", () => {
    getOptionalDb.mockReturnValue(null);
    setLondonStopOverride(true);
    expect(loadExecutionConfig("demo").londonStopMultiple).toBe(loadExecutionConfig("live").londonStopMultiple);
    expect(loadExecutionConfig("demo").londonStopMultiple).toBeGreaterThan(1);
  });
});
