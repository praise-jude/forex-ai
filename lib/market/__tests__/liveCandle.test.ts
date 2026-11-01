import { describe, expect, it } from "vitest";
import { candleFromTick, isPlausibleTick, withLiveTick } from "../liveCandle";
import type { Candle } from "../types";

const BAR_15M = 15 * 60 * 1000;
const T = Date.UTC(2026, 10, 2, 8, 0);
const bar = (overrides: Partial<Candle> = {}): Candle => ({ time: T, open: 1.1, high: 1.12, low: 1.09, close: 1.11, tickVolume: 5, ...overrides });

describe("candleFromTick", () => {
  it("moves the forming bar and stretches its high and low", () => {
    expect(candleFromTick(bar(), "15m", { bid: 1.13, time: T + 1000 })).toMatchObject({ time: T, open: 1.1, close: 1.13, high: 1.13, low: 1.09, tickVolume: 5 });
    expect(candleFromTick(bar(), "15m", { bid: 1.08, time: T + 1000 })).toMatchObject({ close: 1.08, high: 1.12, low: 1.08 });
  });

  it("opens the next bar on the clock once the time is up, starting from the last close", () => {
    const time = T + BAR_15M + 7000;
    expect(candleFromTick(bar(), "15m", { bid: 1.12, time })).toEqual({ time: T + BAR_15M, open: 1.11, high: 1.12, low: 1.11, close: 1.12, tickVolume: 0 });
  });

  it("skips empty bars after a gap, so the new bar still lands on its own start time", () => {
    const time = T + 5 * BAR_15M + 7000;
    expect(candleFromTick(bar(), "15m", { bid: 1.12, time })?.time).toBe(T + 5 * BAR_15M);
  });

  it("leaves 4h and daily bars for the broker, whose start hour isn't known here", () => {
    const fourHours = 4 * 60 * 60 * 1000;
    expect(candleFromTick(bar(), "4h", { bid: 1.12, time: T + fourHours })).toBeNull();
    expect(candleFromTick(bar(), "4h", { bid: 1.12, time: T + 1000 })).toMatchObject({ time: T, close: 1.12 });
  });

  it("ignores bad and old quotes", () => {
    expect(candleFromTick(bar(), "15m", { bid: 0, time: T + 1000 })).toBeNull();
    expect(candleFromTick(bar(), "15m", { bid: 2, time: T + 1000 })).toBeNull();
    expect(candleFromTick(bar(), "15m", { bid: 1.12, time: T - 1000 })).toBeNull();
    expect(candleFromTick(undefined, "15m", { bid: 1.12, time: T })).toBeNull();
  });
});

describe("withLiveTick", () => {
  it("replaces the forming bar or appends the next one, leaving the input alone", () => {
    const candles = [bar({ time: T - BAR_15M }), bar()];
    expect(withLiveTick(candles, "15m", { bid: 1.12, time: T + 1000 }).map((c) => c.close)).toEqual([1.11, 1.12]);
    expect(withLiveTick(candles, "15m", { bid: 1.12, time: T + BAR_15M }).map((c) => c.time)).toEqual([T - BAR_15M, T, T + BAR_15M]);
    expect(candles[1].close).toBe(1.11);
  });

  it("returns the broker's candles untouched with no usable quote", () => {
    const candles = [bar()];
    expect(withLiveTick(candles, "15m", undefined)).toBe(candles);
    expect(withLiveTick([], "15m", { bid: 1.1, time: T })).toEqual([]);
  });
});

describe("isPlausibleTick", () => {
  it("rejects a zero, NaN or wildly jumped price", () => {
    expect(isPlausibleTick(1.1, 1.1)).toBe(true);
    expect(isPlausibleTick(0, 1.1)).toBe(false);
    expect(isPlausibleTick(Number.NaN, 1.1)).toBe(false);
    expect(isPlausibleTick(1.3, 1.1)).toBe(false);
  });
});
