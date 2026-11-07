import { describe, expect, it, vi } from "vitest";
import { candleStore } from "../candleStore";
import { predictionStore } from "../predictionStore";
import { TIMEFRAME_MS } from "../timeframes";
import type { Candle, Pair, Signal, SignalEvaluation, Timeframe } from "../types";

const smcResult = vi.hoisted(() => ({ value: null as unknown }));
const smcSeen = vi.hoisted(() => ({ lastLength: 0 }));

vi.mock("../signalEngine", () => ({
  evaluateSignalDualDirection: (candles: unknown[]) => {
    smcSeen.lastLength = candles.length;
    return smcResult.value;
  },
}));
vi.mock("../rangeEngine", () => ({
  evaluateRangeSignal: (): SignalEvaluation => ({ status: "no_trade", reason: { code: "not_ranging" } as never }),
}));
vi.mock("../trendContinuationEngine", () => ({
  evaluateTrendContinuation: (): SignalEvaluation => ({ status: "no_trade", reason: { code: "not_trending" } as never }),
}));

const engineOn = vi.hoisted(() => ({ value: true }));
vi.mock("../signalVisibility", () => ({ isEngineOn: () => engineOn.value }));

const { primePredictionsFromHistory } = await import("../predictionPrimer");

const NO_TRADE: SignalEvaluation = { status: "no_trade", reason: { code: "no_setup" } as never };

/** `count` bars ending with a bar that is still forming at `now`. */
function seedEndingWithFormingBar(pair: Pair, timeframe: Timeframe, count: number, now: number): void {
  const step = TIMEFRAME_MS[timeframe];
  const formingStart = Math.floor(now / step) * step;
  const candles: Candle[] = Array.from({ length: count }, (_, i) => {
    const price = 1 + 0.001 * Math.sin(i);
    return { time: formingStart - (count - 1 - i) * step, open: price, high: price + 0.001, low: price - 0.001, close: price, tickVolume: 100 };
  });
  candleStore.seed(pair, timeframe, candles);
}

describe("primePredictionsFromHistory", () => {
  const now = Date.UTC(2026, 9, 27, 10, 22, 0);

  it("fills empty slots from closed bars only, for every engine on 15m and SMC on higher timeframes", () => {
    const pair: Pair = "NZD/USD";
    seedEndingWithFormingBar(pair, "15m", 60, now);
    seedEndingWithFormingBar(pair, "1h", 60, now);
    smcResult.value = NO_TRADE;

    const primed = primePredictionsFromHistory([pair], ["15m", "1h"], now);

    expect(primed).toBe(4); // smc+range+trend on 15m, smc on 1h
    expect(smcSeen.lastLength).toBe(59); // the forming bar was dropped
    expect(predictionStore.get(pair, "15m", "smc")?.evaluation.status).toBe("no_trade");
    expect(predictionStore.get(pair, "15m", "mean_reversion")).toBeDefined();
    expect(predictionStore.get(pair, "15m", "trend_continuation")).toBeDefined();
    expect(predictionStore.get(pair, "1h", "mean_reversion")).toBeUndefined();
  });

  it("never stores a signal -- a restart must not show (or offer) one for a bar the old process already handled", () => {
    const pair: Pair = "USD/CHF";
    seedEndingWithFormingBar(pair, "15m", 60, now);
    smcResult.value = { status: "signal", signal: { id: "x" } as Signal };

    primePredictionsFromHistory([pair], ["15m"], now);

    expect(predictionStore.get(pair, "15m", "smc")).toBeUndefined();
    expect(predictionStore.get(pair, "15m", "mean_reversion")).toBeDefined();
  });

  it("never overwrites a reading a live candle close already stored", () => {
    const pair: Pair = "AUD/USD";
    seedEndingWithFormingBar(pair, "15m", 60, now);
    const live = { pair, timeframe: "15m" as const, source: "smc" as const, evaluation: NO_TRADE, time: 123 };
    predictionStore.set(pair, "15m", live as never);
    smcResult.value = NO_TRADE;

    primePredictionsFromHistory([pair], ["15m"], now);

    expect(predictionStore.get(pair, "15m", "smc")?.time).toBe(123);
  });

  it("primes nothing for engines that are switched off", () => {
    const pair: Pair = "EUR/USD";
    seedEndingWithFormingBar(pair, "15m", 60, now);
    smcResult.value = NO_TRADE;
    engineOn.value = false;
    try {
      primePredictionsFromHistory([pair], ["15m"], now);
    } finally {
      engineOn.value = true;
    }

    for (const source of ["smc", "mean_reversion", "trend_continuation"] as const) expect(predictionStore.get(pair, "15m", source)).toBeUndefined();
  });
});
