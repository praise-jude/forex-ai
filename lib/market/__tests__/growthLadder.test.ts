import { describe, expect, it } from "vitest";
import { breakoutRiskPct, DRAWDOWN_TO_BASE_R, growthLadder, ladderTrades, LEVEL1_TRADES, LEVEL2_TRADES } from "../growthLadder";
import type { JournalEntry } from "../tradeJournal";

let clock = Date.UTC(2026, 10, 1);
function entry(r: number | null, overrides: Partial<JournalEntry> = {}): JournalEntry {
  clock += 3_600_000;
  return {
    id: `d${clock}`,
    signalId: "breakout-london_breakout-GBPUSD-long-2026-11-01",
    account: "live",
    pair: "GBP/USD",
    timeframe: "15m",
    direction: "long",
    entryPrice: 1,
    exitPrice: 1,
    profit: r === null ? 0 : r * 5,
    riskDollars: 5,
    rMultiple: r,
    reason: "take_profit",
    closedAt: clock,
    context: null,
    ...overrides,
  } as JournalEntry;
}
const series = (rs: number[]) => rs.map((r) => entry(r));

// 2 wins of +1.5R for every loss of -1R: profit factor 3, average +0.67R
const strongPattern = (n: number) => Array.from({ length: n }, (_, i) => (i % 3 === 2 ? -1 : 1.5));
// Barely profitable: per 4 trades +1.5, -1, -1, +0.8 -> profit factor 1.15 and average +0.075R, both under the bar
const weakPattern = (n: number) => Array.from({ length: n }, (_, i) => [1.5, -1, -1, 0.8][i % 4]);

describe("ladderTrades", () => {
  it("counts only closed LIVE London breakout trades that have an R, oldest first", () => {
    const entries = [
      entry(1),
      entry(2, { account: "demo" }),
      entry(3, { signalId: "breakout-tokyo_breakout-GBPUSD-long-2026-11-01" }),
      entry(4, { signalId: "some-smc-signal-id" }),
      entry(null),
      entry(0.5),
    ];
    expect(ladderTrades(entries)).toEqual([1, 0.5]);
  });

  it("can read the demo account's own trades instead, for the demo practice", () => {
    const entries = [entry(1), entry(2, { account: "demo" }), entry(-1, { account: "demo" })];
    expect(ladderTrades(entries, "demo")).toEqual([2, -1]);
  });
});

describe("growthLadder", () => {
  it("stays at the base risk until there are enough live London trades", () => {
    const s = growthLadder(series(strongPattern(LEVEL1_TRADES - 1)), 1, 1.5);
    expect(s.level).toBe(0);
    expect(s.riskPct).toBe(1);
    expect(s.trades).toBe(LEVEL1_TRADES - 1);
    expect(s.reason).toContain("19 of 20");
  });

  it("climbs to the first rung (x1.25) after 20 trades whose last 20 clear the bar", () => {
    const s = growthLadder(series(strongPattern(LEVEL1_TRADES)), 1, 1.5);
    expect(s.level).toBe(1);
    expect(s.riskPct).toBe(1.25);
  });

  it("stays at the base when 20 trades are not strong enough", () => {
    const s = growthLadder(series(weakPattern(LEVEL1_TRADES)), 1, 1.5);
    expect(s.level).toBe(0);
    expect(s.reason).toContain("not strong enough");
  });

  it("reaches the top rung (x1.5) only when the last 40 AND the last 20 both pass", () => {
    expect(growthLadder(series(strongPattern(LEVEL2_TRADES)), 1, 1.5).level).toBe(2);
    // A flat-to-slightly-down first 20 (sum -3.8R, a 3.8R drawdown, under the 4R drop) followed by a last 20 that
    // just clears the bar (8 losses of -1, 8 wins of +1.3, 4 flat: profit factor 1.3, +0.12R average): the last 20
    // pass, the last 40 (average -0.035R) do not.
    const firstTwenty = [-0.95, -0.95, -0.95, -0.95, ...Array.from({ length: 16 }, () => 0)];
    const lastTwenty = [...Array.from({ length: 8 }, () => [1.3, -1]).flat(), 0, 0, 0, 0];
    const weakThenStrong = [...firstTwenty, ...lastTwenty];
    const s = growthLadder(series(weakThenStrong), 1, 1.5);
    expect(s.level).toBe(1);
  });

  it("drops straight back to the base after a drawdown of 4R, even with strong recent history", () => {
    const peak = strongPattern(30);
    const slump = [-1, -1, -1, -1];
    const s = growthLadder(series([...peak, ...slump]), 1, 1.5);
    expect(s.drawdownR).toBeGreaterThanOrEqual(DRAWDOWN_TO_BASE_R);
    expect(s.level).toBe(0);
    expect(s.riskPct).toBe(1);
    expect(s.reason).toContain("below their best");
  });

  it("never goes above the cap, and never below the operator's base", () => {
    expect(growthLadder(series(strongPattern(LEVEL2_TRADES)), 1, 1.2).riskPct).toBe(1.2);
    expect(growthLadder(series(strongPattern(LEVEL2_TRADES)), 1, 0.5).riskPct).toBe(1); // cap under the base: base wins
    expect(growthLadder(series(strongPattern(LEVEL2_TRADES)), 0.25, 1.5).riskPct).toBe(0.375);
  });

  it("is a pure function of the trades: the same journal gives the same level", () => {
    const entries = series(strongPattern(25));
    expect(growthLadder(entries, 1, 1.5)).toEqual(growthLadder(entries, 1, 1.5));
  });
});

describe("breakoutRiskPct", () => {
  const rung1 = growthLadder(series(strongPattern(LEVEL1_TRADES)), 1, 1.5);

  it("uses the base risk when the ladder is off or does not apply (ladder null)", () => {
    expect(breakoutRiskPct({ tokyo: false, baseRiskPct: 1, tokyoRiskPct: 0.25, ladder: null, correlationMultiplier: 1 })).toBe(1);
  });

  it("uses the ladder's rung for a London trade, and the correlation cap still shrinks it", () => {
    expect(breakoutRiskPct({ tokyo: false, baseRiskPct: 1, tokyoRiskPct: 0.25, ladder: rung1, correlationMultiplier: 1 })).toBe(1.25);
    expect(breakoutRiskPct({ tokyo: false, baseRiskPct: 1, tokyoRiskPct: 0.25, ladder: rung1, correlationMultiplier: 0.6 })).toBeCloseTo(0.75, 10);
  });

  it("never lets the ladder touch a Tokyo trade, which keeps its own small risk", () => {
    expect(breakoutRiskPct({ tokyo: true, baseRiskPct: 1, tokyoRiskPct: 0.25, ladder: rung1, correlationMultiplier: 1 })).toBe(0.25);
  });
});
