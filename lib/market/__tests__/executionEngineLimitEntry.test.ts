import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSignal, buildSpec } from "./fixtures";

// Breakout sizing (2026-11-04): a breakout signal is sized at the plain configured risk and
// rounded up to the broker minimum within the cap, never shrunk by journal-driven sizing --
// this morning's London GBP/USD signal was, and got skipped.

const mockPlaceLimitOrder = vi.fn();
const mockPlaceMarketOrder = vi.fn();
const mockHasPendingLimitOrder = vi.fn<() => boolean>();
let openPositions: unknown[] = [];

vi.mock("../metaApiConnection", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../metaApiConnection")>();
  return {
    ...actual,
    getAccountInformation: () => ({ balance: 587, equity: 587, freeMargin: 587, margin: 0, tradeAllowed: true }),
    getOpenPositionIds: () => [],
    getOpenPositions: () => openPositions,
    getSymbolSpecification: () => buildSpec(),
    hasPendingLimitOrder: () => mockHasPendingLimitOrder(),
    placeLimitOrder: (...args: unknown[]) => mockPlaceLimitOrder(...args),
    placeMarketOrder: (...args: unknown[]) => mockPlaceMarketOrder(...args),
  };
});
vi.mock("../pushNotifier", () => ({ sendNotification: vi.fn().mockResolvedValue(undefined) }));

// Long, entry 1.1050, stop 1.1030 (20 pips): the drift tolerance is 3 pips.
const ranAway = { bid: 1.1059, ask: 1.106 };
let n = 0;
const signal = (overrides = {}) => buildSignal({ id: `limit-${++n}`, ...overrides });

describe("attemptExecution -- breakout sizing", () => {
  beforeAll(async () => {
    await import("../executionEngine");
  }, 60_000);
  beforeEach(async () => {
    (await import("../positionStore")).positionStore.clearForTests();
    vi.stubEnv("KILL_SWITCH_FILE", "./__no_kill_switch_here__");
    vi.stubEnv("RISK_PER_TRADE_PCT", "0.5");
    vi.stubEnv("CONFIDENCE_SIZING_ENABLED", "true");
    vi.stubEnv("RISK_MULTIPLIER_BUY", "0.5");
    mockPlaceMarketOrder.mockReset().mockResolvedValue({ success: true, filledEntry: 1.34816, brokerPositionId: "888", brokerOrderId: "888" });
  });
  afterEach(() => vi.unstubAllEnvs());

  // This morning's GBP/USD: entry 1.34816, stop 1.34263 -- 0.01 lot risks $5.53 (0.94%).
  async function runGbp(id: string) {
    const { priceStore } = await import("../priceStore");
    const { attemptExecution } = await import("../executionEngine");
    priceStore.set({ pair: "GBP/USD", time: Date.now(), bid: 1.34812, ask: 1.34816 });
    return attemptExecution(buildSignal({ id, pair: "GBP/USD", entry: 1.34816, stopLoss: 1.34263, takeProfit: 1.35646, takeProfit2: 1.35646 }), "live");
  }

  it("lets a breakout through the correlation cap by default, and holds it when switched on", async () => {
    const { priceStore } = await import("../priceStore");
    const { attemptExecution } = await import("../executionEngine");
    vi.stubEnv("MAX_CORRELATED_POSITIONS", "1");
    openPositions = [{ id: "1", pair: "GBP/USD", direction: "short", lots: 0.02, openPrice: 1.347, currentPrice: 1.346, profit: 1 }];
    priceStore.set({ pair: "EUR/USD", time: Date.now(), bid: 1.1233, ask: 1.12334 });
    const eurShort = (id: string) => buildSignal({ id, pair: "EUR/USD", direction: "short", entry: 1.1233, stopLoss: 1.12677, takeProfit: 1.1181, takeProfit2: 1.1181 });
    expect((await attemptExecution(eurShort("breakout-eur-1"), "live")).status).toBe("filled");
    vi.stubEnv("BREAKOUT_CORRELATION_CAP_ENABLED", "true");
    expect(await attemptExecution(eurShort("breakout-eur-2"), "live")).toMatchObject({ status: "blocked", code: "correlated_exposure" });
    openPositions = [];
  });

  // 2026-11-11 08:15: EUR/USD short beside an open GBP/USD short, shrunk to 10% -- below 0.01 lot.
  it("says plainly that a breakout shrunk below the minimum by the cap duplicates an open trade", async () => {
    const { priceStore } = await import("../priceStore");
    const { attemptExecution } = await import("../executionEngine");
    vi.stubEnv("BREAKOUT_CORRELATION_CAP_ENABLED", "true");
    vi.stubEnv("RISK_PER_TRADE_PCT", "1");
    vi.stubEnv("MAX_CORRELATED_POSITIONS", "2");
    openPositions = [{ id: "1", pair: "GBP/USD", direction: "short", lots: 0.02, openPrice: 1.333, currentPrice: 1.332, profit: 2 }];
    priceStore.set({ pair: "EUR/USD", time: Date.now(), bid: 1.11471, ask: 1.11475 });
    const result = await attemptExecution(buildSignal({ id: "breakout-eur-twin", pair: "EUR/USD", direction: "short", entry: 1.11471, stopLoss: 1.11696, takeProfit: 1.11134, takeProfit2: 1.11134 }), "live");
    expect(result).toMatchObject({ status: "blocked", code: "correlated_exposure" });
    expect((result as { reason: string }).reason).toContain("same bet as the open GBP/USD short");
    openPositions = [];
  });

  it("sizes a correlated breakout down by the cap's multiplier, never back up to the broker minimum", async () => {
    const { priceStore } = await import("../priceStore");
    const { attemptExecution } = await import("../executionEngine");
    vi.stubEnv("BREAKOUT_CORRELATION_CAP_ENABLED", "true");
    vi.stubEnv("RISK_PER_TRADE_PCT", "10");
    vi.stubEnv("MAX_CORRELATED_POSITIONS", "5");
    priceStore.set({ pair: "EUR/USD", time: Date.now(), bid: 1.1233, ask: 1.12334 });
    const eurShort = (id: string) => buildSignal({ id, pair: "EUR/USD", direction: "short", entry: 1.1233, stopLoss: 1.12677, takeProfit: 1.1181, takeProfit2: 1.1181 });
    openPositions = [];
    await attemptExecution(eurShort("breakout-eur-alone"), "live");
    const alone = mockPlaceMarketOrder.mock.calls.at(-1)?.[2] as number;
    openPositions = [{ id: "1", pair: "GBP/USD", direction: "short", lots: 0.02, openPrice: 1.347, currentPrice: 1.346, profit: 1 }];
    await attemptExecution(eurShort("breakout-eur-beside-gbp"), "live");
    const beside = mockPlaceMarketOrder.mock.calls.at(-1)?.[2] as number;
    expect(beside).toBeLessThan(alone);
    openPositions = [];
  });

  it("when switched on, skips a breakout while an autopilot trade on the same pair is open, not the operator's own", async () => {
    vi.stubEnv("BREAKOUT_ONE_OPEN_PER_PAIR", "true");
    vi.stubEnv("BREAKOUT_CORRELATION_CAP_ENABLED", "false");
    expect((await runGbp("breakout-gbp-own")).status).toBe("filled"); // broker position "888"
    const open = (id: string) => [{ id, pair: "GBP/USD", direction: "long", lots: 0.01, openPrice: 1.348, currentPrice: 1.348, profit: 0 }];
    openPositions = open("888");
    expect(await runGbp("breakout-gbp-again")).toMatchObject({ status: "blocked", code: "pair_already_open" });
    // Position 888 is now long gone (the engine only treats a trade as "just sent" for 20 seconds).
    const { positionStore } = await import("../positionStore");
    for (const t of positionStore.all()) if (t.filledAt !== undefined) t.filledAt -= 60_000;
    openPositions = open("999");
    expect((await runGbp("breakout-gbp-beside-manual")).status).toBe("filled");
    for (const t of positionStore.all()) if (t.filledAt !== undefined) t.filledAt -= 60_000;
    openPositions = open("888");
    vi.stubEnv("BREAKOUT_ONE_OPEN_PER_PAIR", "false");
    expect((await runGbp("breakout-gbp-switched-off")).status).toBe("filled");
    openPositions = [];
  });

  // 2026-12-04 07:15 UTC: four London signals landed in the same second on the demo account and every one saw "nothing
  // open yet", so the cap of three let all four in (three of them the same dollar bet). They now run one at a time.
  it("holds the concurrent-position cap when several signals arrive at the same instant", async () => {
    const { priceStore } = await import("../priceStore");
    const { attemptExecution } = await import("../executionEngine");
    vi.stubEnv("MAX_CONCURRENT_POSITIONS", "2");
    vi.stubEnv("BREAKOUT_CORRELATION_CAP_ENABLED", "false");
    openPositions = [];
    const pairs = ["EUR/USD", "GBP/USD", "AUD/USD", "USD/CAD"] as const;
    for (const pair of pairs) priceStore.set({ pair, time: Date.now(), bid: 1.1049, ask: 1.1051 });
    const results = await Promise.all(pairs.map((pair, i) => attemptExecution(buildSignal({ id: `breakout-same-instant-${i}`, pair }), "live")));
    expect(results.filter((r) => r.status === "filled")).toHaveLength(2);
    expect(results.filter((r) => r.status === "blocked" && r.code === "max_positions")).toHaveLength(2);
  });

  it("places a breakout at the broker minimum when plain risk is a little under it", async () => {
    const result = await runGbp("breakout-gbp-1");
    expect(result.status).toBe("filled");
    expect(mockPlaceMarketOrder.mock.calls[0][2]).toBe(0.01);
  });
});

describe("attemptExecution -- limit entry", () => {
  // The engine's first import is slow on a busy machine; done once here so no test times out on it.
  beforeAll(async () => {
    await import("../executionEngine");
  }, 60_000);

  beforeEach(async () => {
    (await import("../positionStore")).positionStore.clearForTests();
    vi.stubEnv("LIMIT_ENTRY_ENABLED", "true");
    vi.stubEnv("LIMIT_ENTRY_BARS", "2");
    vi.stubEnv("KILL_SWITCH_FILE", "./__no_kill_switch_here__");
    mockPlaceLimitOrder.mockReset().mockResolvedValue({ success: true, filledEntry: 1.105, brokerPositionId: "777", brokerOrderId: "777" });
    mockPlaceMarketOrder.mockReset().mockResolvedValue({ success: true, filledEntry: 1.106, brokerPositionId: "888", brokerOrderId: "888" });
    mockHasPendingLimitOrder.mockReset().mockReturnValue(false);
  });
  afterEach(() => vi.unstubAllEnvs());

  async function run(price: { bid: number; ask: number }, overrides = {}) {
    const { priceStore } = await import("../priceStore");
    const { attemptExecution } = await import("../executionEngine");
    priceStore.set({ pair: "EUR/USD", time: Date.now(), ...price });
    return attemptExecution(signal(overrides), "live");
  }

  it("places a limit at the entry, expiring after the configured bars, when price ran past it", async () => {
    const before = Date.now();
    const result = await run(ranAway);
    expect(result.status).toBe("filled");
    expect(mockPlaceMarketOrder).not.toHaveBeenCalled();
    const [pair, direction, , entry, , , expiresAt] = mockPlaceLimitOrder.mock.calls[0];
    expect([pair, direction, entry]).toEqual(["EUR/USD", "long", 1.105]);
    expect((expiresAt as Date).getTime()).toBeGreaterThanOrEqual(before + 2 * 15 * 60_000);
  });

  it("still uses a market order when price is close to the entry", async () => {
    await run({ bid: 1.10495, ask: 1.10505 });
    expect(mockPlaceMarketOrder).toHaveBeenCalled();
    expect(mockPlaceLimitOrder).not.toHaveBeenCalled();
  });

  it("blocks instead of waiting when price already moved toward the stop", async () => {
    const result = await run({ bid: 1.1039, ask: 1.104 });
    expect(result).toMatchObject({ status: "blocked", code: "stale_price" });
    expect(mockPlaceLimitOrder).not.toHaveBeenCalled();
  });

  it("never stacks a second limit on the same pair and side", async () => {
    mockHasPendingLimitOrder.mockReturnValue(true);
    expect(await run(ranAway)).toMatchObject({ status: "blocked", code: "limit_order_waiting" });
  });

  it("is off unless LIMIT_ENTRY_ENABLED is set", async () => {
    vi.stubEnv("LIMIT_ENTRY_ENABLED", "false");
    expect(await run(ranAway)).toMatchObject({ status: "blocked", code: "stale_price" });
  });

  it("never turns a manual trade into a limit order", async () => {
    expect(await run(ranAway, { source: "manual" })).toMatchObject({ status: "blocked", code: "stale_price" });
  });
});
