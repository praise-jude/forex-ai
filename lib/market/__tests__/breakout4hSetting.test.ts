import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../db/optionalClient", () => ({ getOptionalDb: () => null }));

import { resetBreakout4hSettingForTests, setBreakout4hOverride } from "../breakout4hSetting";
import { loadExecutionConfig } from "../executionConfig";
import { shouldCopyToLiveMembers, shouldCopyToMembers } from "../../members/pilotModel";

describe("4h breakout switch", () => {
  afterEach(() => {
    resetBreakout4hSettingForTests();
    vi.unstubAllEnvs();
  });

  it("joins an explicit autopilot list by default, and the dashboard can remove it", () => {
    vi.stubEnv("AUTOPILOT_SOURCES", "london_breakout");
    expect(loadExecutionConfig("live").autopilotSources).toContain("breakout_4h");
    setBreakout4hOverride(false);
    expect(loadExecutionConfig("live").autopilotSources).not.toContain("breakout_4h");
    expect(loadExecutionConfig("live").autopilotSources).toContain("london_breakout");
  });

  it("leaves an empty list (every engine) as it is", () => {
    vi.stubEnv("AUTOPILOT_SOURCES", "");
    expect(loadExecutionConfig("live").autopilotSources).toEqual([]);
  });

  it("is never copied to members", () => {
    const input = { enabled: true, mode: "live", source: "breakout_4h", autopilotSources: ["london_breakout", "breakout_4h"] };
    expect(shouldCopyToMembers(input)).toBe(false);
    expect(shouldCopyToLiveMembers(input)).toBe(false);
  });
});
