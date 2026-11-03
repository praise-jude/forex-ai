import { describe, expect, it } from "vitest";
import { calibratedMultiplier, computeLotSize, confidenceAdjustedRiskPct, confluenceAdjustedMultiplier, roundToTick } from "../positionSizing";
import { buildSignal, buildSpec } from "./fixtures";
import type { ConfidenceCalibrationBucket, ConfluenceBreakdownBucket } from "../tradeJournal";

const BASE_CONFIG = { confidenceSizingEnabled: true, riskMultiplierBuy: 1.0, riskMultiplierStrongBuy: 1.5 };

describe("roundToTick", () => {
  it("snaps a price to the nearest real multiple of the symbol's tick size", () => {
    // XAU/USD-shaped: point 0.01, an ATR-derived price with far more precision than the
    // broker will accept -- the exact failure shape confirmed in production ("Validation
    // failed" from MT5 on an order whose stopLoss/takeProfit never landed on a real tick).
    expect(roundToTick(4618.7049999999999, 0.01)).toBe(4618.71);
    expect(roundToTick(4618.7049999999999, 0.02)).toBe(4618.7);
    expect(roundToTick(4618.706, 0.01)).toBe(4618.71);
  });

  it("handles a finer FX-major tick size (5dp) without reintroducing float noise", () => {
    expect(roundToTick(1.10032847123, 0.00001)).toBe(1.10033);
  });

  it("returns the price unchanged when point is non-positive (no real tick info)", () => {
    expect(roundToTick(4618.7049999999999, 0)).toBe(4618.7049999999999);
  });
});

describe("computeLotSize", () => {
  it("sizes to risk exactly the requested percentage of equity", () => {
    // 20 pip stop, $10 pip value/lot, 1% of $10,000 = $100 risk -> 0.5 lots.
    const signal = buildSignal({ pair: "EUR/USD", entry: 1.105, stopLoss: 1.103 });
    const result = computeLotSize(signal, 10000, 1, buildSpec());

    expect(result).toEqual({ lots: 0.5 });
  });

  it("rounds down to the broker's volume step rather than up", () => {
    // 20 pip stop, $10 pip value/lot, 1% of $10,100 = $101 risk -> raw lots 0.505,
    // which must round down to 0.50 on a 0.01 step, never up to 0.51.
    const signal = buildSignal({ entry: 1.105, stopLoss: 1.103 });
    const result = computeLotSize(signal, 10100, 1, buildSpec());

    expect(result).toEqual({ lots: 0.5 });
  });

  it("skips rather than rounding up to the minimum when the risk-correct size is too small", () => {
    const signal = buildSignal({ entry: 1.105, stopLoss: 1.103 });
    const result = computeLotSize(signal, 100, 1, buildSpec({ volumeMin: 0.01 }));

    expect(result).toEqual({ skipped: true, reason: expect.stringContaining("below the broker minimum") });
  });

  it("caps at the broker's maximum volume", () => {
    const signal = buildSignal({ entry: 1.105, stopLoss: 1.1045 });
    const result = computeLotSize(signal, 1_000_000, 1, buildSpec({ volumeMax: 100 }));

    expect(result).toEqual({ lots: 100 });
  });

  it("skips when entry and stop loss are equal", () => {
    const signal = buildSignal({ entry: 1.105, stopLoss: 1.105 });
    const result = computeLotSize(signal, 10000, 1, buildSpec());

    expect(result).toEqual({ skipped: true, reason: expect.stringContaining("zero pip distance") });
  });

  it("floors to the broker minimum instead of skipping when floorToBrokerMinimum is true", () => {
    const signal = buildSignal({ entry: 1.105, stopLoss: 1.103 });
    const result = computeLotSize(signal, 100, 1, buildSpec({ volumeMin: 0.01 }), undefined, true);

    expect(result).toEqual({ lots: 0.01 });
  });

  it("rounds up to the broker minimum when its real risk is within the autopilot cap", () => {
    // 20 pips x $10/pip/lot x 0.01 lot = $2 risk; 1% of $100 is $1 (too small), cap 2% = $2.
    const signal = buildSignal({ entry: 1.105, stopLoss: 1.103 });
    const result = computeLotSize(signal, 100, 1, buildSpec({ volumeMin: 0.01 }), undefined, false, 2);

    expect(result).toEqual({ lots: 0.01 });
  });

  it("still skips when the minimum lot's real risk is above the autopilot cap", () => {
    const signal = buildSignal({ entry: 1.105, stopLoss: 1.103 });
    const result = computeLotSize(signal, 100, 1, buildSpec({ volumeMin: 0.01 }), undefined, false, 1.5);

    expect(result).toEqual({ skipped: true, reason: expect.stringContaining("above the 1.5% cap") });
  });

  it("still skips a zero pip distance even with floorToBrokerMinimum -- that's a different, unfixable problem", () => {
    const signal = buildSignal({ entry: 1.105, stopLoss: 1.105 });
    const result = computeLotSize(signal, 10000, 1, buildSpec(), undefined, true);

    expect(result).toEqual({ skipped: true, reason: expect.stringContaining("zero pip distance") });
  });
});

describe("confidenceAdjustedRiskPct", () => {
  it("passes the base risk % through unchanged when disabled", () => {
    expect(confidenceAdjustedRiskPct(1, "strong_buy", { ...BASE_CONFIG, confidenceSizingEnabled: false })).toBe(1);
  });

  it("applies riskMultiplierBuy for a buy-tier signal", () => {
    expect(confidenceAdjustedRiskPct(1, "buy", { ...BASE_CONFIG, riskMultiplierBuy: 1.2 })).toBeCloseTo(1.2);
  });

  it("applies riskMultiplierStrongBuy for a strong_buy-tier signal", () => {
    expect(confidenceAdjustedRiskPct(1, "strong_buy", { ...BASE_CONFIG, riskMultiplierStrongBuy: 1.5 })).toBeCloseTo(1.5);
  });

  it("never amplifies a watch-tier signal even when enabled", () => {
    expect(confidenceAdjustedRiskPct(1, "watch", { ...BASE_CONFIG, riskMultiplierBuy: 2, riskMultiplierStrongBuy: 3 })).toBe(1);
  });

  it("defaults to no scaling (1.0x) when both multipliers are left at their defaults", () => {
    expect(confidenceAdjustedRiskPct(0.25, "buy", BASE_CONFIG)).toBeCloseTo(0.25);
  });

  function buildBucket(overrides: Partial<ConfidenceCalibrationBucket> = {}): ConfidenceCalibrationBucket {
    return { tier: "buy", sampleSize: 30, status: "calibrated", winRate: 60, averageR: 0.4, expectancy: 0.4, ...overrides };
  }

  it("falls back to the manual multiplier when no calibration data is supplied at all (every pre-existing call site)", () => {
    expect(confidenceAdjustedRiskPct(1, "strong_buy", { ...BASE_CONFIG, riskMultiplierStrongBuy: 1.5 })).toBeCloseTo(1.5);
  });

  it("falls back to the manual multiplier when the tier's bucket is still insufficient_data", () => {
    const calibration = [buildBucket({ tier: "buy", status: "insufficient_data", sampleSize: 12, expectancy: null })];
    expect(confidenceAdjustedRiskPct(1, "buy", { ...BASE_CONFIG, riskMultiplierBuy: 1.2 }, calibration)).toBeCloseTo(1.2);
  });

  it("uses the real calibrated multiplier once a tier has enough samples, overriding the manual one", () => {
    // expectancy +0.4R -> calibrated multiplier 1.4x, not the manual 1.2x.
    const calibration = [buildBucket({ tier: "buy", expectancy: 0.4 })];
    expect(confidenceAdjustedRiskPct(1, "buy", { ...BASE_CONFIG, riskMultiplierBuy: 1.2 }, calibration)).toBeCloseTo(1.4);
  });

  it("a tier with real negative expectancy sizes DOWN, even with confidence sizing enabled", () => {
    const calibration = [buildBucket({ tier: "strong_buy", expectancy: -0.3 })];
    expect(confidenceAdjustedRiskPct(1, "strong_buy", BASE_CONFIG, calibration)).toBeCloseTo(0.7);
  });

  it("only affects the tier it has real data for -- the other tier still falls back to its own manual multiplier", () => {
    const calibration = [buildBucket({ tier: "buy", expectancy: 0.4 })];
    expect(confidenceAdjustedRiskPct(1, "strong_buy", { ...BASE_CONFIG, riskMultiplierStrongBuy: 1.5 }, calibration)).toBeCloseTo(1.5);
  });
});

describe("calibratedMultiplier", () => {
  function buildBucket(overrides: Partial<ConfidenceCalibrationBucket> = {}): ConfidenceCalibrationBucket {
    return { tier: "buy", sampleSize: 30, status: "calibrated", winRate: 60, averageR: 0.4, expectancy: 0.4, ...overrides };
  }

  it("is null when there's no bucket at all", () => {
    expect(calibratedMultiplier(undefined)).toBeNull();
  });

  it("is null when the bucket is still insufficient_data", () => {
    expect(calibratedMultiplier(buildBucket({ status: "insufficient_data", expectancy: null }))).toBeNull();
  });

  it("is 1 + expectancy once calibrated", () => {
    expect(calibratedMultiplier(buildBucket({ expectancy: 0.4 }))).toBeCloseTo(1.4);
    expect(calibratedMultiplier(buildBucket({ expectancy: 0 }))).toBeCloseTo(1.0);
    expect(calibratedMultiplier(buildBucket({ expectancy: -0.4 }))).toBeCloseTo(0.6);
  });

  it("clamps to the [0.5, 2.0] safety band even with an extreme real expectancy", () => {
    expect(calibratedMultiplier(buildBucket({ expectancy: 5 }))).toBe(2.0);
    expect(calibratedMultiplier(buildBucket({ expectancy: -5 }))).toBe(0.5);
  });
});

describe("confluenceAdjustedMultiplier", () => {
  function buildBreakdownBucket(overrides: Partial<ConfluenceBreakdownBucket> = {}): ConfluenceBreakdownBucket {
    return { confluence: "fvg", sampleSize: 10, status: "ok", winRate: 60, averageR: 0.4, ...overrides };
  }

  it("returns 1 (no adjustment) when disabled, regardless of breakdown data", () => {
    const breakdown = [buildBreakdownBucket({ confluence: "fvg", averageR: 0.4 })];
    expect(confluenceAdjustedMultiplier(["fvg"], { confluenceSizingEnabled: false }, breakdown)).toBe(1);
  });

  it("returns 1 when enabled but no breakdown was supplied at all (every pre-existing call site)", () => {
    expect(confluenceAdjustedMultiplier(["fvg"], { confluenceSizingEnabled: true })).toBe(1);
  });

  it("returns 1 when none of the signal's confluences appear in the breakdown", () => {
    const breakdown = [buildBreakdownBucket({ confluence: "macd_crossover", averageR: 0.4 })];
    expect(confluenceAdjustedMultiplier(["fvg"], { confluenceSizingEnabled: true }, breakdown)).toBe(1);
  });

  it("returns 1 when the matching confluence is still insufficient_data", () => {
    const breakdown = [buildBreakdownBucket({ confluence: "fvg", status: "insufficient_data", averageR: null })];
    expect(confluenceAdjustedMultiplier(["fvg"], { confluenceSizingEnabled: true }, breakdown)).toBe(1);
  });

  it("scales by 1 + expectancy for a single calibrated confluence present on the signal", () => {
    const breakdown = [buildBreakdownBucket({ confluence: "fvg", averageR: 0.4 })];
    expect(confluenceAdjustedMultiplier(["fvg"], { confluenceSizingEnabled: true }, breakdown)).toBeCloseTo(1.4);
  });

  it("averages across every calibrated confluence present on the signal, not just the first", () => {
    const breakdown = [
      buildBreakdownBucket({ confluence: "fvg", averageR: 0.4 }),
      buildBreakdownBucket({ confluence: "macd_crossover", averageR: 0.0 }),
    ];
    // (0.4 + 0.0) / 2 = 0.2 expectancy -> 1.2x.
    expect(confluenceAdjustedMultiplier(["fvg", "macd_crossover"], { confluenceSizingEnabled: true }, breakdown)).toBeCloseTo(1.2);
  });

  it("ignores an un-calibrated confluence when averaging, using only the ones with real data", () => {
    const breakdown = [
      buildBreakdownBucket({ confluence: "fvg", averageR: 0.4 }),
      buildBreakdownBucket({ confluence: "macd_crossover", status: "insufficient_data", averageR: null }),
    ];
    expect(confluenceAdjustedMultiplier(["fvg", "macd_crossover"], { confluenceSizingEnabled: true }, breakdown)).toBeCloseTo(1.4);
  });

  it("a confluence with real negative expectancy sizes DOWN", () => {
    const breakdown = [buildBreakdownBucket({ confluence: "fvg", averageR: -0.3 })];
    expect(confluenceAdjustedMultiplier(["fvg"], { confluenceSizingEnabled: true }, breakdown)).toBeCloseTo(0.7);
  });

  it("clamps to the [0.5, 2.0] safety band even with extreme real expectancy", () => {
    const highBreakdown = [buildBreakdownBucket({ confluence: "fvg", averageR: 5 })];
    expect(confluenceAdjustedMultiplier(["fvg"], { confluenceSizingEnabled: true }, highBreakdown)).toBe(2.0);
    const lowBreakdown = [buildBreakdownBucket({ confluence: "fvg", averageR: -5 })];
    expect(confluenceAdjustedMultiplier(["fvg"], { confluenceSizingEnabled: true }, lowBreakdown)).toBe(0.5);
  });
});
