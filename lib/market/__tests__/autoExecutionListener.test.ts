import { afterEach, describe, expect, it, vi } from "vitest";
import { hasAdverseOpenPosition, isNotConnectedRejection, isTransientConnectionError, signalForAccount } from "../autoExecutionListener";
import { resetDemoShadowSettingForTests, setDemoShadowOverride } from "../demoShadowSetting";
import type { ExecutedTrade, OpenPosition, Signal } from "../types";

function buildTrade(overrides: Partial<ExecutedTrade> = {}): ExecutedTrade {
  return {
    id: "trade-1",
    signalId: "signal-1",
    account: "live",
    pair: "EUR/USD",
    timeframe: "15m",
    direction: "long",
    requestedLots: 0.5,
    requestedEntry: 1.1,
    filledEntry: 1.1,
    stopLoss: 1.09,
    takeProfit: 1.13,
    takeProfit2: 1.15,
    status: "filled",
    brokerPositionId: "pos-1",
    riskPct: 1,
    attemptedAt: Date.now(),
    filledAt: Date.now(),
    ...overrides,
  };
}

function buildPosition(overrides: Partial<OpenPosition> = {}): OpenPosition {
  return {
    id: "pos-1",
    pair: "EUR/USD",
    direction: "long",
    lots: 0.5,
    openPrice: 1.1,
    currentPrice: 1.1,
    profit: 0,
    ...overrides,
  };
}

describe("hasAdverseOpenPosition", () => {
  it("is false when there are no open trades at all", () => {
    expect(hasAdverseOpenPosition("EUR/USD", "15m", "long", [], [])).toBe(false);
  });

  it("is false when the matching trade's live position is currently profitable", () => {
    const trade = buildTrade();
    const position = buildPosition({ profit: 12.5 });
    expect(hasAdverseOpenPosition("EUR/USD", "15m", "long", [trade], [position])).toBe(false);
  });

  it("is true when the matching same-direction trade's live position is currently losing money", () => {
    const trade = buildTrade();
    const position = buildPosition({ profit: -8.2 });
    expect(hasAdverseOpenPosition("EUR/USD", "15m", "long", [trade], [position])).toBe(true);
  });

  it("is false for the opposite direction even while the existing position is losing -- reversal must pass through", () => {
    const trade = buildTrade({ direction: "long" });
    const position = buildPosition({ direction: "long", profit: -8.2 });
    expect(hasAdverseOpenPosition("EUR/USD", "15m", "short", [trade], [position])).toBe(false);
  });

  it("ignores a losing position on a different pair", () => {
    const trade = buildTrade({ pair: "GBP/USD", brokerPositionId: "pos-gbp" });
    const position = buildPosition({ id: "pos-gbp", pair: "GBP/USD", profit: -8.2 });
    expect(hasAdverseOpenPosition("EUR/USD", "15m", "long", [trade], [position])).toBe(false);
  });

  it("ignores a losing position on a different timeframe -- three signal engines run concurrently per pair", () => {
    const trade = buildTrade({ timeframe: "1h", brokerPositionId: "pos-1h" });
    const position = buildPosition({ id: "pos-1h", profit: -8.2 });
    expect(hasAdverseOpenPosition("EUR/USD", "15m", "long", [trade], [position])).toBe(false);
  });

  it("ignores a trade that isn't filled (pending/rejected)", () => {
    const trade = buildTrade({ status: "pending", brokerPositionId: undefined });
    const position = buildPosition({ profit: -8.2 });
    expect(hasAdverseOpenPosition("EUR/USD", "15m", "long", [trade], [position])).toBe(false);
  });

  it("ignores a filled trade with no broker position id", () => {
    const trade = buildTrade({ brokerPositionId: undefined });
    const position = buildPosition({ profit: -8.2 });
    expect(hasAdverseOpenPosition("EUR/USD", "15m", "long", [trade], [position])).toBe(false);
  });

  it("ignores a trade whose broker position already closed naturally (no longer in the live list)", () => {
    const trade = buildTrade();
    expect(hasAdverseOpenPosition("EUR/USD", "15m", "long", [trade], [])).toBe(false);
  });
});

describe("isTransientConnectionError", () => {
  it("is retryable for MetaApi's own 'account not connected to broker yet' rejection -- a real, confirmed transient condition (2026-09-08)", () => {
    expect(
      isTransientConnectionError(
        new Error("It seems like the account decd9958-81dc-428e-9f59-2299fbe29942 is not connected to broker yet or request URL you use does not match the account region.")
      )
    ).toBe(true);
  });

  it("is retryable for plain network-level connectivity errors", () => {
    expect(isTransientConnectionError(new Error("connect ECONNREFUSED 127.0.0.1:443"))).toBe(true);
    expect(isTransientConnectionError(new Error("socket hang up"))).toBe(true);
    expect(isTransientConnectionError(new Error("getaddrinfo ENOTFOUND mt-client-api-v1.london.agiliumtrade.ai"))).toBe(true);
  });

  it("is NOT retryable for a genuine application-level rejection -- never silently retries into a misleadingly-late failure", () => {
    expect(isTransientConnectionError(new Error("Invalid symbol"))).toBe(false);
    expect(isTransientConnectionError(new Error("Unauthorized"))).toBe(false);
    expect(isTransientConnectionError(new Error("Insufficient margin"))).toBe(false);
  });
});

describe("isNotConnectedRejection", () => {
  it("retries MetaApi's 'not connected to broker yet' rejection -- the request never reached the broker (Nov 10/16 London breakouts)", () => {
    expect(isNotConnectedRejection("It seems like the account abc is not connected to broker yet or SDK settings you use does not match the account region.")).toBe(true);
  });

  it("does NOT retry a timeout or reset -- the order may already have landed, so a retry could double-fill", () => {
    expect(isNotConnectedRejection("connect ETIMEDOUT")).toBe(false);
    expect(isNotConnectedRejection("socket hang up")).toBe(false);
  });

  it("does NOT retry genuine broker refusals or a missing message", () => {
    expect(isNotConnectedRejection("Insufficient margin")).toBe(false);
    expect(isNotConnectedRejection(undefined)).toBe(false);
  });
});

describe("signalForAccount", () => {
  afterEach(() => {
    resetDemoShadowSettingForTests();
    vi.unstubAllEnvs();
  });
  const london = { source: "london_breakout", direction: "long", entry: 1.1, stopLoss: 1.09, takeProfit: 1.115, takeProfit2: 1.115 } as unknown as Signal;

  it("demo mirrors live: the demo signal is unchanged whatever the Demo shadow says, since live's own stop switch decides", () => {
    expect(signalForAccount(london, "demo")).toBe(london);
    setDemoShadowOverride(true);
    expect(signalForAccount(london, "demo").stopLoss).toBeCloseTo(london.stopLoss, 8);
    expect(signalForAccount(london, "demo").takeProfit).toBeCloseTo(london.takeProfit, 8);
  });

  it("never touches the live signal, a non-London signal, or one live already widened", () => {
    setDemoShadowOverride(true);
    expect(signalForAccount(london, "live")).toBe(london);
    expect(signalForAccount({ ...london, source: "tokyo_breakout" } as Signal, "demo").stopLoss).toBe(1.09);
    vi.stubEnv("LONDON_WIDER_STOP_ENABLED", "true");
    expect(signalForAccount(london, "demo")).toBe(london);
  });
});
