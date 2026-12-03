import { describe, expect, it } from "vitest";
import { bearerToken } from "../bearer";
import { customerSignalList, toCustomerSignal } from "../customerView";
import type { Signal } from "../../market/types";

const NOW = 1_800_000_000_000;

function signal(overrides: Partial<Signal> = {}): Signal {
  return {
    id: "s1",
    source: "london_breakout",
    pair: "EUR/USD",
    direction: "long",
    entry: 1.1,
    stopLoss: 1.095,
    takeProfit: 1.11,
    takeProfit2: 1.115,
    riskReward: 2,
    confidence: 88,
    directionScore: 77,
    entryScore: 66,
    adx: 30,
    rsi: 55,
    tier: "strong_buy",
    confluences: [],
    session: "london",
    timeframe: "15m",
    createdAt: NOW - 60_000,
    signerBDirection: "long",
    signerBConfidence: 70,
    signerBEmaTrend: "bullish",
    rsiDivergence: "none",
    supertrendTrend: "up",
    usdStrengthStatus: "supports",
    newsStatus: "clear",
    ...overrides,
  } as Signal;
}

describe("toCustomerSignal", () => {
  it("passes only the hand-picked fields, never the engine's internals", () => {
    const out = toCustomerSignal(signal());
    expect(out).not.toBeNull();
    expect(Object.keys(out!).sort()).toEqual(
      ["createdAt", "direction", "entry", "id", "pair", "riskReward", "session", "stopLoss", "strategy", "takeProfit", "takeProfit2", "tier", "timeframe"].sort()
    );
    expect(out).not.toHaveProperty("confidence");
    expect(out).not.toHaveProperty("confluences");
    expect(out).not.toHaveProperty("adx");
  });

  it("hides sources that are not on the allow-list (TradingView, manual)", () => {
    expect(toCustomerSignal(signal({ source: "tradingview" }))).toBeNull();
    expect(toCustomerSignal(signal({ source: "manual" as Signal["source"] }))).toBeNull();
  });

  it("hides watch-tier signals, which are not trade ideas", () => {
    expect(toCustomerSignal(signal({ tier: "watch" }))).toBeNull();
  });

  it("labels the strategy in plain words", () => {
    expect(toCustomerSignal(signal({ source: "london_breakout" }))!.strategy).toBe("London breakout");
  });
});

describe("customerSignalList", () => {
  it("keeps the last 24 hours only, newest first, and drops hidden ones", () => {
    const list = customerSignalList(
      [
        signal({ id: "old", createdAt: NOW - 25 * 60 * 60 * 1000 }),
        signal({ id: "a", createdAt: NOW - 10 * 60_000 }),
        signal({ id: "b", createdAt: NOW - 5 * 60_000 }),
        signal({ id: "hidden", source: "tradingview", createdAt: NOW - 1000 }),
      ],
      NOW
    );
    expect(list.map((s) => s.id)).toEqual(["b", "a"]);
  });

  it("caps the list", () => {
    const many = Array.from({ length: 50 }, (_, i) => signal({ id: `s${i}`, createdAt: NOW - i * 1000 }));
    expect(customerSignalList(many, NOW, 30)).toHaveLength(30);
  });
});

describe("bearerToken", () => {
  const token = "a".repeat(64);
  it("reads a 64-hex Bearer token", () => {
    expect(bearerToken(`Bearer ${token}`)).toBe(token);
  });
  it("never mistakes the operator's Basic header for a customer token", () => {
    expect(bearerToken("Basic bW9iaWxlOnNlY3JldA==")).toBeNull();
  });
  it("rejects missing, short or malformed tokens", () => {
    expect(bearerToken(null)).toBeNull();
    expect(bearerToken("Bearer abc")).toBeNull();
    expect(bearerToken(`Bearer ${token}zz`)).toBeNull();
  });
});
