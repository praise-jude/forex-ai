import { describe, expect, it } from "vitest";
import { candlesToBackfill, countMissingBars } from "../candleBackfill";
import type { Candle } from "../types";

const BAR = 15 * 60_000;
const t0 = Date.UTC(2026, 10, 16, 0, 0);
const bar = (i: number, over: Partial<Candle> = {}): Candle => ({ time: t0 + i * BAR, open: 1.1, high: 1.102, low: 1.099, close: 1.101, tickVolume: 5, ...over });
const now = t0 + 10 * 3_600_000;

describe("candlesToBackfill", () => {
  it("returns only the fetched bars the store is missing, oldest first", () => {
    const existing = [bar(0), bar(1), bar(5), bar(6)];
    const fetched = [bar(6), bar(4), bar(2), bar(0), bar(3), bar(5), bar(1)];
    expect(candlesToBackfill(existing, fetched, now, BAR).map((c) => c.time)).toEqual([bar(2).time, bar(3).time, bar(4).time]);
  });

  it("never replaces a bar the store already has, even when the fetched one differs", () => {
    const existing = [bar(2)];
    const fetched = [bar(2, { close: 1.2 })];
    expect(candlesToBackfill(existing, fetched, now, BAR)).toEqual([]);
  });

  it("skips invalid bars (no real prices) and a bar that is still forming", () => {
    const broken = bar(3, { open: 0, high: 0, low: 0, close: 0 });
    const forming = bar(40); // closes after `now`
    const good = bar(4);
    expect(candlesToBackfill([], [broken, forming, good], now, BAR)).toEqual([good]);
  });

  it("returns each missing bar once when the fetch repeats a timestamp", () => {
    expect(candlesToBackfill([], [bar(7), bar(7)], now, BAR)).toHaveLength(1);
  });

  it("adds nothing when the store already has everything or nothing was fetched", () => {
    expect(candlesToBackfill([bar(0), bar(1)], [bar(0), bar(1)], now, BAR)).toEqual([]);
    expect(candlesToBackfill([bar(0)], [], now, BAR)).toEqual([]);
  });
});

describe("countMissingBars", () => {
  const open = () => false;
  const t = Date.UTC(2026, 10, 16, 6, 40); // 06:40, so the newest closed slot is 06:15 (06:30's bar closes at 06:45)
  const slots = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => Date.UTC(2026, 10, 16, 0, 0) + (from + i) * BAR);

  it("is 0 when every slot in the window has a candle", () => {
    expect(countMissingBars(slots(0, 26), t, 6 * 3_600_000 + 40 * 60_000, BAR, open)).toBe(0);
  });

  it("counts the slots with no candle", () => {
    const times = slots(0, 26).filter((_, i) => i !== 10 && i !== 11 && i !== 20);
    expect(countMissingBars(times, t, 6 * 3_600_000 + 40 * 60_000, BAR, open)).toBe(3);
  });

  it("does not count slots where the market was closed (a weekend is not a hole)", () => {
    const closedBefore = Date.UTC(2026, 10, 16, 3, 0);
    expect(countMissingBars([], t, 6 * 3_600_000 + 40 * 60_000, BAR, (slot) => slot < closedBefore)).toBe(
      countMissingBars([], t, 6 * 3_600_000 + 40 * 60_000, BAR, open) - 12
    );
  });

  it("ignores the bar still forming and anything newer than the last closed slot", () => {
    const justClosedAndForming = [...slots(0, 24), Date.UTC(2026, 10, 16, 6, 30)];
    // slots 0..24 = 00:00..06:00; 06:15 is the last closed slot and is missing, 06:30 is still forming
    expect(countMissingBars(justClosedAndForming, t, 6 * 3_600_000 + 40 * 60_000, BAR, open)).toBe(1);
  });
});
