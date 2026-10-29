import { beforeEach, describe, expect, it, vi } from "vitest";

const config = { rangeEngineEnabled: false, trendContinuationEnabled: true };
vi.mock("../executionConfig", () => ({ loadExecutionConfig: () => config }));

import { isFromDisabledEngine } from "../signalVisibility";

describe("isFromDisabledEngine", () => {
  beforeEach(() => {
    config.rangeEngineEnabled = false;
    config.trendContinuationEnabled = true;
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

  it("never hides SMC, manual or TradingView signals", () => {
    for (const source of ["smc", "manual", "tradingview"] as const) expect(isFromDisabledEngine({ source })).toBe(false);
  });
});
