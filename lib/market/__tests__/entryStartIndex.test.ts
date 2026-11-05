import { describe, expect, it } from "vitest";
import { entryStartIndex } from "../backtest/backtestEngine";
import { limitEntryApplies } from "../riskManager";
import type { Candle } from "../types";

const bar = (low: number, high: number, close: number): Candle => ({ time: 0, open: close, high, low, close, tickVolume: 1 });
// Long, entry 1.1000, stop 1.0980 (20 pips), so the drift tolerance is 3 pips.
const long = { direction: "long" as const, entry: 1.1, stopLoss: 1.098 };

describe("entryStartIndex", () => {
  it("assume_fill always enters on the next bar", () => {
    expect(entryStartIndex(long, [bar(1.1, 1.11, 1.108)], 0, "assume_fill", 2)).toBe(1);
  });

  it("fills straight away when the close is within the drift tolerance", () => {
    expect(entryStartIndex(long, [bar(1.099, 1.101, 1.1002)], 0, "live_drift", 2)).toBe(1);
  });

  it("live_drift drops a signal whose price already ran away", () => {
    expect(entryStartIndex(long, [bar(1.1, 1.11, 1.106)], 0, "live_drift", 2)).toBeNull();
  });

  it("a limit fills on the bar that comes back to the entry, within the window only", () => {
    const series = [bar(1.1, 1.11, 1.106), bar(1.104, 1.108, 1.105), bar(1.0995, 1.106, 1.103), bar(1.09, 1.1, 1.095)];
    expect(entryStartIndex(long, series, 0, "limit", 2)).toBe(2);
    expect(entryStartIndex(long, series, 0, "limit", 1)).toBeNull();
  });

  it("never waits on a price that has already moved toward the stop", () => {
    expect(entryStartIndex(long, [bar(1.09, 1.1, 1.0985), bar(1.09, 1.11, 1.1)], 0, "limit", 2)).toBeNull();
  });
});

describe("limitEntryApplies", () => {
  it("only above a long's entry or below a short's", () => {
    expect(limitEntryApplies("long", 1.1, 1.101)).toBe(true);
    expect(limitEntryApplies("long", 1.1, 1.099)).toBe(false);
    expect(limitEntryApplies("short", 1.1, 1.099)).toBe(true);
    expect(limitEntryApplies("short", 1.1, 1.101)).toBe(false);
  });
});

describe("marketCloseSignal", () => {
  const signal = { direction: "long" as const, entry: 1.1, stopLoss: 1.098, takeProfit: 1.104, takeProfit2: 1.106 };

  it("re-bases entry to the close and sets the target from the new stop distance", async () => {
    const { marketCloseSignal } = await import("../backtest/backtestEngine");
    const s = marketCloseSignal(signal, 1.1, 1.5)!;
    expect(s.entry).toBe(1.1);
    expect(s.takeProfit).toBeCloseTo(1.103, 10);
    expect(s.takeProfit2).toBeCloseTo(1.103, 10);
  });

  it("drops a trade whose close is already at or past the stop", async () => {
    const { marketCloseSignal } = await import("../backtest/backtestEngine");
    expect(marketCloseSignal(signal, 1.098, 1.5)).toBeNull();
    expect(marketCloseSignal({ ...signal, direction: "short", stopLoss: 1.102 }, 1.103, 1.5)).toBeNull();
  });
});

describe("barsUntilUtcHour", () => {
  it("counts bars to the next bar opening at the cut-off hour", async () => {
    const { barsUntilUtcHour } = await import("../backtest/backtestEngine");
    const t = Date.UTC(2026, 10, 5, 19, 0);
    const series = Array.from({ length: 12 }, (_, i) => ({ time: t + i * 15 * 60_000, open: 1, high: 1, low: 1, close: 1, tickVolume: 1 }));
    expect(barsUntilUtcHour(series, 0, 21)).toBe(8);
    expect(barsUntilUtcHour(series, 0, 23)).toBe(12);
  });
});
