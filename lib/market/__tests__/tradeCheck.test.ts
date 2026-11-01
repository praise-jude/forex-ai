import { describe, expect, it } from "vitest";
import { checkTrade } from "../tradeCheck";

const buy = { direction: "long" as const, entry: 100, stopLoss: 98, takeProfit: 103, equity: 500, riskPct: 1 };
const sell = { direction: "short" as const, entry: 100, stopLoss: 102, takeProfit: 97, equity: 500, riskPct: 1 };

describe("checkTrade", () => {
  it("passes a target at least 1.5 times the stop, in both directions", () => {
    expect(checkTrade(buy)).toEqual({ tone: "good", message: "✅ Good: reward is 1.5× your risk.", money: "Risk about $5.00 · Target about $7.50" });
    expect(checkTrade(sell)?.tone).toBe("good");
  });

  it("warns when the reward is too small, including Quick TP's 1:1", () => {
    const result = checkTrade({ ...buy, takeProfit: 102 });
    expect(result).toMatchObject({ tone: "warning", money: "Risk about $5.00 · Target about $5.00" });
    expect(result?.message).toContain("only 1.0×");
  });

  it("never rounds a near miss up to a pass", () => {
    const result = checkTrade({ ...buy, takeProfit: 102.98 });
    expect(result?.tone).toBe("warning");
    expect(result?.message).toContain("1.4×");
  });

  it("flags a level on the wrong side of the price", () => {
    expect(checkTrade({ ...buy, stopLoss: 101 })).toMatchObject({ tone: "problem", money: null });
    expect(checkTrade({ ...buy, stopLoss: 101 })?.message).toContain("below");
    expect(checkTrade({ ...buy, takeProfit: 99 })?.message).toContain("above");
    expect(checkTrade({ ...sell, stopLoss: 99 })?.message).toContain("above");
    expect(checkTrade({ ...sell, takeProfit: 101 })?.message).toContain("below");
    expect(checkTrade({ ...buy, stopLoss: 100 })?.tone).toBe("problem");
  });

  it("leaves the money out until the account can be read", () => {
    expect(checkTrade({ ...buy, equity: null })).toMatchObject({ tone: "good", money: null });
  });

  it("says nothing for an unfinished plan", () => {
    expect(checkTrade({ ...buy, stopLoss: 0 })).toBeNull();
    expect(checkTrade({ ...buy, takeProfit: Number.NaN })).toBeNull();
  });
});
