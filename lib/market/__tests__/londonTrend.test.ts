import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../db/optionalClient", () => ({ getOptionalDb: () => null }));

import { applyDailyTrendFilter } from "../londonTrend";
import { isLondonTrendFilterOn, resetLondonTrendSettingForTests, setLondonTrendOverride } from "../londonTrendSetting";
import type { Candle, SignalEvaluation } from "../types";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 14, 9, 0);
const TODAY = Date.UTC(2026, 11, 14);

/** `count` closed daily bars ending yesterday, each `step` above the one before. */
const daily = (count: number, step: number): Candle[] =>
  Array.from({ length: count }, (_, i) => {
    const close = 100 + i * step;
    return { time: TODAY - (count - i) * DAY, open: close, high: close, low: close, close, tickVolume: 1, spread: 0 };
  });

const signal = (direction: "long" | "short") => ({ status: "signal", signal: { pair: "GBP/USD", direction } }) as unknown as SignalEvaluation;

describe("applyDailyTrendFilter", () => {
  it("keeps a breakout that agrees with the daily trend and drops one against it", () => {
    expect(applyDailyTrendFilter(signal("long"), daily(60, 1), NOW).status).toBe("signal");
    expect(applyDailyTrendFilter(signal("short"), daily(60, -1), NOW).status).toBe("signal");
    expect(applyDailyTrendFilter(signal("short"), daily(60, 1), NOW)).toEqual({
      status: "no_trade",
      reason: { code: "daily_trend_against", impliedDirection: "short", d1: "bullish" },
    });
    expect(applyDailyTrendFilter(signal("long"), daily(60, -1), NOW).status).toBe("no_trade");
  });

  it("ignores today's still-forming daily bar", () => {
    const crash = { time: TODAY, open: 1, high: 1, low: 1, close: -100_000, tickVolume: 1, spread: 0 };
    expect(applyDailyTrendFilter(signal("long"), [...daily(60, 1), crash], NOW).status).toBe("signal");
  });

  it("leaves the breakout alone when there is too little daily history", () => {
    expect(applyDailyTrendFilter(signal("short"), daily(10, 1), NOW).status).toBe("signal");
  });
});

describe("London trend filter switch", () => {
  afterEach(() => {
    resetLondonTrendSettingForTests();
    vi.unstubAllEnvs();
  });

  it("is ON by default, and the dashboard choice wins over the env var", () => {
    expect(isLondonTrendFilterOn()).toBe(true);
    vi.stubEnv("LONDON_TREND_FILTER_ENABLED", "false");
    expect(isLondonTrendFilterOn()).toBe(false);
    setLondonTrendOverride(true);
    expect(isLondonTrendFilterOn()).toBe(true);
  });
});
