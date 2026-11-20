import { describe, expect, it } from "vitest";
import { ASIAN_BARS_EXPECTED, ASIAN_BARS_MIN_READY, buildReadiness, FEED_MAX_AGE_MS, pairsNeedingBackfill, readinessStage, type ReadinessInput, type ReadinessPair } from "../londonReadiness";

// Monday 2026-11-16
const at = (h: number, m = 0, day = 16) => Date.UTC(2026, 10, day, h, m);

describe("readinessStage", () => {
  it("sends the first message from 06:45 and the re-check from 06:57, on weekdays only", () => {
    expect(readinessStage(at(6, 44))).toBeNull();
    expect(readinessStage(at(6, 45))).toBe("first");
    expect(readinessStage(at(6, 56))).toBe("first");
    expect(readinessStage(at(6, 57))).toBe("recheck");
    expect(readinessStage(at(6, 59))).toBe("recheck");
    expect(readinessStage(at(7, 0))).toBeNull();
    expect(readinessStage(at(6, 45, 15))).toBeNull(); // Sunday
    expect(readinessStage(at(6, 45, 14))).toBeNull(); // Saturday
  });
});

const now = at(6, 45);
const goodPair = (pair: ReadinessPair["pair"], overrides: Partial<ReadinessPair> = {}): ReadinessPair => ({
  pair,
  asianBars: 27,
  lastCandleAt: at(6, 30),
  sizing: { kind: "ok", lots: 0.01 },
  ...overrides,
});
const healthy = (overrides: Partial<ReadinessInput> = {}): ReadinessInput => ({
  connection: "live",
  mode: "live",
  locked: false,
  halted: false,
  equity: 380,
  pairs: [goodPair("GBP/USD"), goodPair("EUR/USD")],
  ...overrides,
});

describe("buildReadiness", () => {
  it("is all clear when the broker is live, the autopilot is on and every pair has its range and a fresh feed", () => {
    const r = buildReadiness(healthy(), now, "first");
    expect(r.problem).toBe(false);
    expect(r.title).toBe("London opens in 15 min: all ready");
    expect(r.body).toContain("✓ Ready: GBP/USD, EUR/USD");
  });

  it("flags a broker connection that is not live -- the 09:15 failure on Nov 10 and Nov 16", () => {
    const r = buildReadiness(healthy({ connection: "disconnected" }), now, "first");
    expect(r.problem).toBe(true);
    expect(r.body).toContain('Broker connection is "disconnected"');
    expect(r.title).toContain("needs a look");
  });

  it("flags autopilot analysis mode, a lock, and an unreadable balance", () => {
    expect(buildReadiness(healthy({ mode: "analysis" }), now, "first").body).toContain("ANALYSIS mode");
    expect(buildReadiness(healthy({ locked: true }), now, "first").problem).toBe(true);
    expect(buildReadiness(healthy({ equity: null }), now, "first").body).toContain("balance");
  });

  it("flags a pair whose feed stopped, and a pair with too few overnight candles", () => {
    const stuck = goodPair("AUD/JPY", { lastCandleAt: now - FEED_MAX_AGE_MS - 60_000 });
    const gappy = goodPair("USD/CAD", { asianBars: ASIAN_BARS_MIN_READY - 1 });
    const r = buildReadiness(healthy({ pairs: [goodPair("GBP/USD"), stuck, gappy] }), now, "first");
    expect(r.problem).toBe(true);
    expect(r.body).toContain("AUD/JPY: price feed looks stuck");
    expect(r.body).toContain(`USD/CAD: overnight range has only ${ASIAN_BARS_MIN_READY - 1} of 27`);
    expect(r.body).toContain("✓ Ready: GBP/USD");
  });

  it("treats a pair that has no candles at all as a stuck feed", () => {
    const r = buildReadiness(healthy({ pairs: [goodPair("GBP/USD", { lastCandleAt: null, asianBars: 0 })] }), now, "first");
    expect(r.problem).toBe(true);
  });

  it("calls a break that would be skipped for size a heads-up, not a problem", () => {
    const tooBig = goodPair("AUD/JPY", { sizing: { kind: "skip", reason: "minimum lot 0.01 would risk $5.20, above the 2% cap ($4.10)" } });
    const r = buildReadiness(healthy({ pairs: [goodPair("GBP/USD"), tooBig] }), now, "first");
    expect(r.problem).toBe(false);
    expect(r.title).toBe("London opens in 15 min: ready (see notes)");
    expect(r.body).toContain("AUD/JPY: ready, but a break would be skipped for size");
  });

  it("reports a daily-loss pause as a note, and words the re-check differently", () => {
    expect(buildReadiness(healthy({ halted: true }), now, "first").body).toContain("Daily loss limit");
    expect(buildReadiness(healthy(), at(6, 57), "recheck").title).toBe("London re-check: all clear now");
    expect(buildReadiness(healthy({ connection: "reconnecting" }), at(6, 57), "recheck").title).toBe("⚠ London re-check: still needs a look");
  });
});

describe("pairsNeedingBackfill", () => {
  it("picks the pairs with a hole in the overnight range, including one with no candles", () => {
    const pairs = [goodPair("GBP/USD"), goodPair("EUR/USD", { asianBars: ASIAN_BARS_EXPECTED - 3 }), goodPair("AUD/JPY", { asianBars: 0, lastCandleAt: null })];
    expect(pairsNeedingBackfill(pairs)).toEqual(["EUR/USD", "AUD/JPY"]);
  });

  it("picks nothing when every pair has its full overnight range", () => {
    expect(pairsNeedingBackfill([goodPair("GBP/USD"), goodPair("EUR/USD")])).toEqual([]);
  });
});

describe("buildReadiness after a self-repair", () => {
  it("tells the operator what it fixed, and is all clear once the repaired pair is whole", () => {
    const r = buildReadiness(healthy({ repaired: [{ pair: "EUR/USD", before: 22, after: 27 }] }), now, "first");
    expect(r.problem).toBe(false);
    expect(r.body).toContain("🔧 Auto-repaired EUR/USD: filled 5 missing candles (22 -> 27 of 27).");
    expect(r.title).toBe("London opens in 15 min: all ready");
  });

  it("says 'candle' for a single one, and still flags a pair the repair could not fix", () => {
    const stillBroken = goodPair("AUD/JPY", { asianBars: ASIAN_BARS_MIN_READY - 1 });
    const r = buildReadiness(healthy({ pairs: [goodPair("GBP/USD"), stillBroken], repaired: [{ pair: "GBP/USD", before: 26, after: 27 }] }), now, "first");
    expect(r.body).toContain("filled 1 missing candle (26 -> 27 of 27)");
    expect(r.body).toContain("AUD/JPY: overnight range has only");
    expect(r.problem).toBe(true);
  });
});
