import { beforeEach, describe, expect, it, vi } from "vitest";

const config = { rangeEngineEnabled: false, trendContinuationEnabled: true, autopilotSources: [] as string[] };
vi.mock("../executionConfig", () => ({ loadExecutionConfig: () => config }));

import { isEngineOn, isFromDisabledEngine } from "../signalVisibility";

describe("isFromDisabledEngine", () => {
  beforeEach(() => {
    config.rangeEngineEnabled = false;
    config.trendContinuationEnabled = true;
    config.autopilotSources = [];
  });

  it("hides Range signals while Range is off, and shows them once it's on", () => {
    expect(isFromDisabledEngine({ source: "mean_reversion" })).toBe(true);
    config.rangeEngineEnabled = true;
    expect(isFromDisabledEngine({ source: "mean_reversion" })).toBe(false);
  });

  it("hides Trend signals only while Trend is off", () => {
    expect(isFromDisabledEngine({ source: "trend_continuation" })).toBe(false);
    config.trendContinuationEnabled = false;
    expect(isFromDisabledEngine({ source: "trend_continuation" })).toBe(true);
  });

  it("without AUTOPILOT_SOURCES never hides SMC, manual or TradingView signals", () => {
    for (const source of ["smc", "manual", "tradingview"] as const) expect(isFromDisabledEngine({ source })).toBe(false);
  });
});

describe("isEngineOn with AUTOPILOT_SOURCES set", () => {
  beforeEach(() => {
    config.rangeEngineEnabled = true;
    config.trendContinuationEnabled = true;
    config.autopilotSources = ["london_breakout"];
  });

  it("runs only the engines the autopilot trades", () => {
    expect(isEngineOn("london_breakout")).toBe(true);
    for (const source of ["smc", "mean_reversion", "trend_continuation", "breakout_4h"] as const) expect(isEngineOn(source)).toBe(false);
  });

  it("never switches off manual or TradingView signals", () => {
    for (const source of ["manual", "tradingview", "manual_test"] as const) expect(isFromDisabledEngine({ source })).toBe(false);
  });
});
