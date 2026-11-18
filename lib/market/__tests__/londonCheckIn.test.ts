import { describe, expect, it } from "vitest";
import { buildLondonCheckIn, isCheckInTime, type PairCheckIn } from "../londonCheckIn";

const live = { mode: "live" as const, locked: false, halted: false };
const range = (status: PairCheckIn["range"]["status"]) => ({ status, high: 1.1, low: 1.09, breakoutAt: status.startsWith("broke") ? 1 : null });
const pair = (over: Partial<PairCheckIn>): PairCheckIn => ({ pair: "EUR/USD", range: range("closed"), windowBars: 16, traded: null, attemptResult: null, ...over });

describe("buildLondonCheckIn", () => {
  it("counts the trades placed and lists quiet pairs plainly", () => {
    const card = buildLondonCheckIn(
      [pair({ pair: "GBP/USD", range: range("broke_down"), traded: { direction: "short" } }), pair({ pair: "EUR/USD" })],
      live
    );
    expect(card.problem).toBe(false);
    expect(card.title).toBe("London check-in: 1 trade placed");
    expect(card.body).toContain("✓ GBP/USD: traded SELL");
    expect(card.body).toContain("EUR/USD: no break today");
  });

  it("gives the plain-words reason when one was recorded, instead of the bare result code", () => {
    const reason = "minimum lot 0.01 would risk $5.20, above the 2% cap ($4.10)";
    const card = buildLondonCheckIn([pair({ pair: "AUD/JPY", range: range("broke_down"), attemptResult: "skipped_sizing", attemptReason: reason })], live);
    expect(card.body).toContain(`AUD/JPY: broke DOWN, not traded: ${reason}`);
    expect(card.body).not.toContain("skipped sizing");
    expect(card.problem).toBe(false);
  });

  it("says why a break wasn't traded", () => {
    const card = buildLondonCheckIn([pair({ range: range("broke_up"), attemptResult: "blocked: spread_too_wide" })], live);
    expect(card.body).toContain("EUR/USD: broke UP, not traded: blocked: spread too wide");
    expect(card.problem).toBe(false);
  });

  it("flags a break with no attempt, missing price data, and an autopilot that couldn't trade", () => {
    expect(buildLondonCheckIn([pair({ range: range("broke_up") })], live).problem).toBe(true);
    const gap = buildLondonCheckIn([pair({ windowBars: 9 })], live);
    expect(gap.problem).toBe(true);
    expect(gap.body).toContain("missing price data (9 of 16 candles)");
    const off = buildLondonCheckIn([pair({})], { mode: "analysis", locked: false, halted: false });
    expect(off.title).toBe("⚠ London check-in: needs a look");
    expect(off.body).toContain("ANALYSIS mode");
  });

  it("a daily-loss pause is reported but isn't a fault", () => {
    const card = buildLondonCheckIn([pair({})], { ...live, halted: true });
    expect(card.problem).toBe(false);
    expect(card.body).toContain("Daily loss limit");
  });
});

describe("isCheckInTime", () => {
  it("is weekdays from 11:05 UTC, never weekends", () => {
    expect(isCheckInTime(Date.UTC(2026, 10, 9, 11, 4))).toBe(false); // Monday 11:04
    expect(isCheckInTime(Date.UTC(2026, 10, 9, 11, 5))).toBe(true);
    expect(isCheckInTime(Date.UTC(2026, 10, 9, 20, 0))).toBe(true);
    expect(isCheckInTime(Date.UTC(2026, 10, 8, 12, 0))).toBe(false); // Sunday
  });
});
