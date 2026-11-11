import { describe, expect, it } from "vitest";
import { evaluateBreakout4h, evaluateLondonBreakout, evaluatePullback1h, evaluateTokyoBreakout } from "../strategies/candidates";
import type { Candle } from "../types";

const MIN = 60_000;
const day = Date.UTC(2026, 10, 2);
const c = (time: number, open: number, high: number, low: number, close: number): Candle => ({ time, open, high, low, close, tickVolume: 1 });

describe("evaluateLondonBreakout", () => {
  // Asian range 1.1000-1.1020, 00:00-06:45 UTC on 15m bars.
  const asian = Array.from({ length: 28 }, (_, i) => c(day + i * 15 * MIN, 1.101, 1.102, 1.1, 1.101));

  it("buys the first close above the Asian high, stop at the Asian low", () => {
    const result = evaluateLondonBreakout([...asian, c(day + 7 * 60 * MIN, 1.101, 1.1025, 1.1005, 1.1024)], "EUR/USD", "15m");
    expect(result.status).toBe("signal");
    if (result.status === "signal") expect(result.signal).toMatchObject({ direction: "long", entry: 1.1024, stopLoss: 1.1 });
  });

  it("trades only the first break of the day", () => {
    const first = c(day + 7 * 60 * MIN, 1.101, 1.1025, 1.1005, 1.1024);
    expect(evaluateLondonBreakout([...asian, first, c(day + 7 * 60 * MIN + 15 * MIN, 1.1024, 1.103, 1.102, 1.1028)], "EUR/USD", "15m").status).toBe("no_trade");
  });

  it("does nothing inside the range or outside the London window", () => {
    expect(evaluateLondonBreakout([...asian, c(day + 7 * 60 * MIN, 1.101, 1.1015, 1.1005, 1.101)], "EUR/USD", "15m").status).toBe("no_trade");
    expect(evaluateLondonBreakout([...asian, c(day + 12 * 60 * MIN, 1.101, 1.103, 1.1005, 1.1028)], "EUR/USD", "15m").status).toBe("no_trade");
  });
});

describe("evaluateTokyoBreakout", () => {
  // day is Monday 2026-11-02 00:00 UTC; range bars 22:00-23:45 UTC the evening before.
  const range = Array.from({ length: 8 }, (_, i) => c(day - 2 * 60 * MIN + i * 15 * MIN, 1.101, 1.102, 1.1, 1.101));

  it("sells the first close below the evening range low, stop at its high, target 1.5R", () => {
    const result = evaluateTokyoBreakout([...range, c(day + 60 * MIN, 1.1005, 1.101, 1.0994, 1.0996)], "EUR/USD", "15m");
    expect(result.status).toBe("signal");
    if (result.status === "signal") expect(result.signal).toMatchObject({ direction: "short", entry: 1.0996, stopLoss: 1.102 });
  });

  it("trades only the first break, only 00:00-03:59 UTC, only on weekdays", () => {
    const first = c(day, 1.1005, 1.101, 1.0994, 1.0996);
    expect(evaluateTokyoBreakout([...range, first, c(day + 15 * MIN, 1.0996, 1.0998, 1.099, 1.0992)], "EUR/USD", "15m").status).toBe("no_trade");
    expect(evaluateTokyoBreakout([...range, c(day + 4 * 60 * MIN, 1.1005, 1.101, 1.0994, 1.0996)], "EUR/USD", "15m").status).toBe("no_trade");
    const saturday = day + 5 * 24 * 60 * MIN;
    const satRange = range.map((x) => ({ ...x, time: x.time + 5 * 24 * 60 * MIN }));
    expect(evaluateTokyoBreakout([...satRange, c(saturday + 60 * MIN, 1.1005, 1.101, 1.0994, 1.0996)], "EUR/USD", "15m").status).toBe("no_trade");
  });

  it("needs most of the range's bars", () => {
    expect(evaluateTokyoBreakout([...range.slice(0, 4), c(day + 60 * MIN, 1.1005, 1.101, 1.0994, 1.0996)], "EUR/USD", "15m").status).toBe("no_trade");
  });
});

describe("evaluateBreakout4h", () => {
  const flat = Array.from({ length: 40 }, (_, i) => c(day + i * 240 * MIN, 1.1, 1.101, 1.099, 1.1));

  it("buys the first close above the 20-bar high, stop 2 ATR back", () => {
    const result = evaluateBreakout4h([...flat, c(day + 40 * 240 * MIN, 1.1, 1.103, 1.0995, 1.1025)], "EUR/USD", "4h");
    expect(result.status).toBe("signal");
    if (result.status === "signal") {
      expect(result.signal.direction).toBe("long");
      expect(result.signal.stopLoss).toBeLessThan(1.1025);
    }
  });

  it("does nothing without a break", () => {
    expect(evaluateBreakout4h([...flat, c(day + 40 * 240 * MIN, 1.1, 1.1008, 1.0995, 1.1005)], "EUR/USD", "4h").status).toBe("no_trade");
  });
});

describe("evaluatePullback1h", () => {
  // A steady 4h uptrend, and 1h bars rising so the EMA20 trails below price.
  const h4 = Array.from({ length: 260 }, (_, i) => c(day + i * 240 * MIN, 1 + i * 0.001, 1 + i * 0.001 + 0.0006, 1 + i * 0.001 - 0.0004, 1 + i * 0.001 + 0.0005));
  const rising = Array.from({ length: 60 }, (_, i) => c(day + i * 60 * MIN, 1.1 + i * 0.0005, 1.1 + i * 0.0005 + 0.0004, 1.1 + i * 0.0005 - 0.0002, 1.1 + i * 0.0005 + 0.0003));
  const higher = { h1: [], h4, d1: [] };

  it("does nothing while price never comes back to the EMA", () => {
    expect(evaluatePullback1h(rising, "EUR/USD", "1h", higher).status).toBe("no_trade");
  });

  it("buys a green close back above the EMA after a dip to it, in a 4h uptrend", () => {
    const lastClose = rising[rising.length - 1].close;
    const dip = c(day + 60 * 60 * MIN, lastClose, lastClose, lastClose - 0.01, lastClose - 0.005);
    const bounce = c(day + 61 * 60 * MIN, lastClose - 0.005, lastClose + 0.001, lastClose - 0.006, lastClose + 0.0008);
    const result = evaluatePullback1h([...rising, dip, bounce], "EUR/USD", "1h", higher);
    expect(result.status).toBe("signal");
    if (result.status === "signal") {
      expect(result.signal.direction).toBe("long");
      expect(result.signal.stopLoss).toBeLessThan(dip.low);
    }
  });
});

describe("londonBreakoutVariant", () => {
  const asian = Array.from({ length: 28 }, (_, i) => c(day + i * 15 * MIN, 1.101, 1.102, 1.1, 1.101));
  const breakUp = c(day + 7 * 60 * MIN, 1.101, 1.1025, 1.1005, 1.1024);
  const trendingDays = (dir: 1 | -1) => Array.from({ length: 260 }, (_, i) => c(day - (260 - i) * 1440 * MIN, 1 + dir * i * 0.001, 1 + dir * i * 0.001 + 0.004, 1 + dir * i * 0.001 - 0.004, 1 + dir * i * 0.001));

  it("with no options trades exactly like the live London breakout", async () => {
    const { londonBreakoutVariant } = await import("../strategies/candidates");
    expect(londonBreakoutVariant({})([...asian, breakUp], "EUR/USD", "15m", { h1: [], h4: [], d1: [] }).status).toBe("signal");
  });

  it("the trend filter drops a break against the daily trend", async () => {
    const { londonBreakoutVariant } = await import("../strategies/candidates");
    const evaluate = londonBreakoutVariant({ trendFilter: true });
    expect(evaluate([...asian, breakUp], "EUR/USD", "15m", { h1: [], h4: [], d1: trendingDays(-1) }).status).toBe("no_trade");
    expect(evaluate([...asian, breakUp], "EUR/USD", "15m", { h1: [], h4: [], d1: trendingDays(1) }).status).toBe("signal");
  });

  it("two targets put the first at 1x and the second at 2x the stop", async () => {
    const { londonBreakoutVariant } = await import("../strategies/candidates");
    const result = londonBreakoutVariant({ twoTargets: true })([...asian, breakUp], "EUR/USD", "15m", { h1: [], h4: [], d1: [] });
    if (result.status !== "signal") throw new Error("expected a signal");
    expect(result.signal.takeProfit).toBeCloseTo(1.1048, 10);
    expect(result.signal.takeProfit2).toBeCloseTo(1.1072, 10);
  });
});

describe("newYorkBreakoutVariant", () => {
  it("knows New York's clock change", async () => {
    const { newYorkOffsetHours } = await import("../strategies/candidates");
    expect(newYorkOffsetHours(Date.UTC(2026, 6, 1))).toBe(-4);
    expect(newYorkOffsetHours(Date.UTC(2026, 10, 2))).toBe(-5); // after the first Sunday of November
    expect(newYorkOffsetHours(Date.UTC(2026, 2, 8, 6))).toBe(-5); // just before 2am on the second Sunday of March
    expect(newYorkOffsetHours(Date.UTC(2026, 2, 8, 8))).toBe(-4);
  });

  it("buys the first close above the 8:00-9:30 New York range, in winter time", async () => {
    const { newYorkBreakoutVariant } = await import("../strategies/candidates");
    const evaluate = newYorkBreakoutVariant({ rangeStartMin: 8 * 60, rangeEndMin: 9 * 60 + 30, tradeEndMin: 12 * 60 });
    // 2 Nov 2026 is New York winter time: 8:00 New York = 13:00 UTC.
    const range = Array.from({ length: 6 }, (_, i) => c(day + 13 * 60 * MIN + i * 15 * MIN, 1.101, 1.102, 1.1, 1.101));
    const breakUp = c(day + 14 * 60 * MIN + 30 * MIN, 1.101, 1.1025, 1.1005, 1.1024);
    const result = evaluate([...range, breakUp], "EUR/USD", "15m");
    expect(result.status).toBe("signal");
    if (result.status === "signal") expect(result.signal).toMatchObject({ direction: "long", entry: 1.1024, stopLoss: 1.1 });
    expect(evaluate([...range, breakUp, c(breakUp.time + 15 * MIN, 1.1024, 1.103, 1.102, 1.1028)], "EUR/USD", "15m").status).toBe("no_trade");
  });
});
