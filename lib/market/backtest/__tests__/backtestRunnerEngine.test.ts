import { describe, expect, it } from "vitest";
import { backtestRunner } from "../backtestRunner";
import { BACKTEST_ENGINE_CHOICES, BACKTEST_ENGINE_LABEL } from "../constants";

describe("backtest engine choice", () => {
  it("offers the breakouts first, then SMC and Trend, and keeps a label for past Range runs", () => {
    expect(BACKTEST_ENGINE_CHOICES).toEqual(["london_breakout", "tokyo_breakout", "breakout_4h", "smc", "trend_continuation"]);
    expect(BACKTEST_ENGINE_LABEL.mean_reversion).toBe("Range engine");
  });

  it("refuses a breakout backtest on a timeframe it never trades", () => {
    expect(backtestRunner.start({ pairs: ["EUR/USD"], timeframe: "1h", lookbackDays: 30, engine: "london_breakout" })).toMatchObject({ error: expect.stringContaining("15m") });
    expect(backtestRunner.start({ pairs: ["EUR/USD"], timeframe: "15m", lookbackDays: 30, engine: "breakout_4h" })).toMatchObject({ error: expect.stringContaining("4h") });
  });

  it("refuses a Trend backtest on a timeframe the Trend engine never trades", () => {
    const result = backtestRunner.start({ pairs: ["EUR/USD"], timeframe: "1h", lookbackDays: 30, engine: "trend_continuation" });
    expect("status" in result).toBe(false);
    expect(result).toMatchObject({ error: expect.stringContaining("15m") });
  });
});
