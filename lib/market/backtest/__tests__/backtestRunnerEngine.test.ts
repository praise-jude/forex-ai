import { describe, expect, it } from "vitest";
import { backtestRunner } from "../backtestRunner";
import { BACKTEST_ENGINE_CHOICES, BACKTEST_ENGINE_LABEL } from "../constants";

describe("backtest engine choice", () => {
  it("offers SMC and Trend, and keeps a label for past Range runs", () => {
    expect(BACKTEST_ENGINE_CHOICES).toEqual(["smc", "trend_continuation"]);
    expect(BACKTEST_ENGINE_LABEL.mean_reversion).toBe("Range engine");
  });

  it("refuses a Trend backtest on a timeframe the Trend engine never trades", () => {
    const result = backtestRunner.start({ pairs: ["EUR/USD"], timeframe: "1h", lookbackDays: 30, engine: "trend_continuation" });
    expect("status" in result).toBe(false);
    expect(result).toMatchObject({ error: expect.stringContaining("15m") });
  });
});
