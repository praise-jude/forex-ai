import { describe, expect, it } from "vitest";
import { applyLondonStop, LONDON_WIDER_STOP_MULTIPLE } from "../londonStop";
import { evaluateLondonBreakout, londonBreakoutVariant, LONDON_REWARD_RISK } from "../strategies/candidates";
import type { Candle } from "../types";

const base = { entry: 1.311, stopLoss: 1.3, takeProfit: 1.3275, takeProfit2: 1.3275 };
const long = { direction: "long" as const, ...base };
const short = { direction: "short" as const, entry: 1.299, stopLoss: 1.31, takeProfit: 1.2825, takeProfit2: 1.2825 };

describe("applyLondonStop", () => {
  it("puts a long's stop 1.5x as far below the entry and re-bases the target to 1.5x the new stop", () => {
    const s = applyLondonStop(long, 1.5);
    expect(s.stopLoss).toBeCloseTo(1.311 - 0.011 * 1.5, 10);
    expect(s.takeProfit).toBeCloseTo(1.311 + LONDON_REWARD_RISK * 0.011 * 1.5, 10);
    expect(s.takeProfit2).toBe(s.takeProfit);
  });

  it("does the same mirrored for a short", () => {
    const s = applyLondonStop(short, 1.5);
    expect(s.stopLoss).toBeCloseTo(1.299 + 0.011 * 1.5, 10);
    expect(s.takeProfit).toBeCloseTo(1.299 - LONDON_REWARD_RISK * 0.011 * 1.5, 10);
  });

  it("keeps the reward:risk at 1.5 after widening", () => {
    const s = applyLondonStop(long, LONDON_WIDER_STOP_MULTIPLE);
    expect((s.takeProfit - s.entry) / (s.entry - s.stopLoss)).toBeCloseTo(LONDON_REWARD_RISK, 10);
  });

  it("leaves the signal untouched for a multiple of 1 or less, a bad multiple, or a zero-width stop", () => {
    expect(applyLondonStop(long, 1)).toBe(long);
    expect(applyLondonStop(long, 0.5)).toBe(long);
    expect(applyLondonStop(long, Number.NaN)).toBe(long);
    const flat = { ...long, stopLoss: long.entry };
    expect(applyLondonStop(flat, 1.5)).toBe(flat);
  });

  it("does not change the entry, the direction or any other field", () => {
    const withExtra = { ...long, id: "x", pair: "GBP/USD" };
    const s = applyLondonStop(withExtra, 1.5);
    expect(s.entry).toBe(long.entry);
    expect(s.direction).toBe("long");
    expect(s.id).toBe("x");
    expect(s.pair).toBe("GBP/USD");
  });

  it("gives exactly the stop and target of the variant that was backtested (stopFraction 1.5)", () => {
    const day = Date.UTC(2026, 10, 16);
    const bars: Candle[] = [];
    for (let i = 0; i < 28; i++) bars.push({ time: day + i * 900_000, open: 1.305, high: i === 5 ? 1.31 : 1.307, low: i === 9 ? 1.3 : 1.303, close: 1.305, tickVolume: 1 });
    for (let i = 0; i < 4; i++) bars.push({ time: day + 7 * 3_600_000 + i * 900_000, open: 1.305, high: 1.306, low: 1.304, close: 1.305, tickVolume: 1 });
    bars.push({ time: day + 8 * 3_600_000, open: 1.309, high: 1.312, low: 1.309, close: 1.311, tickVolume: 1 });

    const live = evaluateLondonBreakout(bars, "GBP/USD", "15m");
    const tested = londonBreakoutVariant({ stopFraction: LONDON_WIDER_STOP_MULTIPLE })(bars, "GBP/USD", "15m", {} as never);
    if (live.status !== "signal" || tested.status !== "signal") throw new Error("expected a London signal");
    const widened = applyLondonStop(live.signal, LONDON_WIDER_STOP_MULTIPLE);
    expect(widened.stopLoss).toBeCloseTo(tested.signal.stopLoss, 10);
    expect(widened.takeProfit).toBeCloseTo(tested.signal.takeProfit, 10);
    expect(widened.takeProfit2).toBeCloseTo(tested.signal.takeProfit2, 10);
  });
});
