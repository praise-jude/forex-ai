import { describe, expect, it } from "vitest";
import { buildMarketSigns, type MarketSign, type MarketSignsInput } from "../marketSigns";
import type { Candle } from "../types";

const BAR = 15 * 60 * 1000;
const START = Date.UTC(2026, 10, 2, 0, 0);

const bar = (i: number, open: number, close: number, wick = 0.1): Candle => ({
  time: START + i * BAR,
  open,
  close,
  high: Math.max(open, close) + wick,
  low: Math.min(open, close) - wick,
  tickVolume: 10,
});

/** Calm back-and-forth candles between `price` and `price + 0.4`. */
function calm(count: number, price = 100): Candle[] {
  return Array.from({ length: count }, (_, i) => bar(i, i % 2 ? price + 0.4 : price, i % 2 ? price : price + 0.4));
}

/** A peak at 105 that turned back, a calm stretch, a strong climb back to it, then a pause. */
function stallAtOldHigh(): Candle[] {
  const candles = calm(30);
  const peak = [101, 102, 103, 104, 105, 104, 103, 102, 101, 100].map((close, i) => bar(30 + i, close - 0.2, close, 0.1));
  const base = calm(10).map((c, i) => ({ ...c, time: START + (40 + i) * BAR }));
  const climb = [101, 102, 103, 104, 104.6, 104.9].map((close, i) => bar(50 + i, close - 1, close, 0.1));
  const pause = [0, 1, 2].map((i) => bar(56 + i, 104.9, 104.95, 0.05));
  return [...candles, ...peak, ...base, ...climb, ...pause];
}

function signs(overrides: Partial<MarketSignsInput>) {
  const candles = overrides.candles ?? calm(50);
  const input: MarketSignsInput = {
    direction: "long",
    candles,
    trends: { h1: "bullish", h4: "bullish", d1: "bullish" },
    regime: "strong_uptrend",
    now: candles[candles.length - 1].time + BAR + 60_000,
    ...overrides,
  };
  const result = buildMarketSigns(input);
  const find = (key: MarketSign["key"]) => result.signs.find((s) => s.key === key) as MarketSign;
  return { ...result, find };
}

describe("buildMarketSigns", () => {
  it("reads the last closed candle against the chosen side", () => {
    const candles = [...calm(49), bar(49, 100, 101)];
    expect(signs({ candles }).find("candle")).toMatchObject({ tone: "good", title: "Last 15-minute candle: strong UP" });
    expect(signs({ candles, direction: "short" }).find("candle")).toMatchObject({ tone: "caution" });
  });

  it("says so when the candle is undecided, and counts down to the next close", () => {
    const candles = [...calm(49), { ...bar(49, 100, 100.01), high: 101, low: 99 }];
    const sign = signs({ candles }).find("candle");
    expect(sign).toMatchObject({ tone: "caution", title: "Last 15-minute candle: UNDECIDED" });
    expect(sign.detail).toContain("closes in 14 min");
  });

  it("waits when candles have stopped arriving", () => {
    const candles = calm(50);
    const now = candles[49].time + 10 * BAR;
    expect(signs({ candles, now }).find("candle")).toMatchObject({ tone: "waiting", title: "No new 15-minute candles" });
  });

  it("compares the 1-hour and 4-hour trend with the chosen side", () => {
    expect(signs({}).find("trend").tone).toBe("good");
    expect(signs({ direction: "short" }).find("trend")).toMatchObject({ tone: "bad", title: "Bigger trend: 1-hour UP · 4-hour UP · Daily UP" });
    expect(signs({ trends: { h1: "bullish", h4: "neutral", d1: "bearish" } }).find("trend")).toMatchObject({ tone: "caution", title: "Bigger trend: 1-hour UP · 4-hour UNCLEAR · Daily DOWN" });
  });

  it("flags a sideways market and covers every other market type", () => {
    expect(signs({ regime: "range" }).find("sideways")).toMatchObject({ tone: "bad", title: "Market is moving sideways" });
    expect(signs({ regime: "consolidation" }).find("sideways").tone).toBe("bad");
    expect(signs({ regime: "strong_downtrend" }).find("sideways").tone).toBe("good");
    for (const regime of ["breakout", "high_volatility", "news_driven", "low_volatility"] as const) expect(signs({ regime }).find("sideways").tone).toBe("caution");
    expect(signs({ regime: null }).find("sideways").tone).toBe("waiting");
  });

  it("spots a strong move stalling at a level it turned back from", () => {
    const result = signs({ candles: stallAtOldHigh() });
    expect(result.find("stall").tone).toBe("bad");
    expect(result.find("stall").title).toContain("stalled near 105");
    expect(result.stallLevel).toBeCloseTo(105.1);
  });

  it("only cautions when the trade is against the stalled move", () => {
    expect(signs({ candles: stallAtOldHigh(), direction: "short" }).find("stall").tone).toBe("caution");
  });

  it("doesn't call a stall without an old level, a strong move, or a pause", () => {
    const noOldLevel = [...calm(44), ...stallAtOldHigh().slice(-9).map((c, i) => ({ ...c, time: START + (44 + i) * BAR }))];
    expect(signs({ candles: noOldLevel })).toMatchObject({ stallLevel: null });
    expect(signs({ candles: noOldLevel }).find("stall")).toMatchObject({ tone: "good", detail: "Price has paused, but not at a level it failed at before." });
    expect(signs({ candles: calm(50) }).find("stall").tone).toBe("good");

    const stillMoving = stallAtOldHigh().slice(0, -3);
    expect(signs({ candles: [...stillMoving, ...[0, 1, 2].map((i) => bar(56 + i, 105 + i, 106 + i))] }).stallLevel).toBeNull();
  });

  it("waits for enough history", () => {
    expect(signs({ candles: calm(10) }).find("stall")).toMatchObject({ tone: "waiting", title: "Stall check not ready" });
  });
});
