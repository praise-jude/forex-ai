import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  bridgeAccountInformation,
  bridgeCandleSource,
  bridgeConnectionStatus,
  bridgeOpenPositions,
  setBridgeTrailingStop,
  startBridge,
  type BridgeHooks,
} from "../backends/mt5Bridge/bridgeConnection";
import { brokerSymbol } from "../symbols";

// A fake bridge (mt5-bridge/main.py) behind a stubbed global fetch -- this module's whole
// job is translating that service's HTTP responses into the app's in-memory broker state,
// so the HTTP boundary is the right seam to test at. bridgeConnection's state is
// globalThis-keyed per account and startBridge is idempotent, so these tests share one
// started "demo" account and build on each other in order.
const SYMBOL = brokerSymbol("EUR/USD");

interface FakeBridge {
  positions: unknown[];
  deals: unknown[];
  modifyCalls: { id: string; body: unknown }[];
}

function installFakeBridge(fake: FakeBridge): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.pathname.replace(/^\//, "");
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      if (path === "health") return json({ connected: true, login: 1, server: "EBC-Demo", lastError: null });
      if (path === "account") return json({ balance: 1000, equity: 990, freeMargin: 900, margin: 90, tradeAllowed: true });
      if (path === "positions") return json(fake.positions);
      if (path === "deals/recent") return json(fake.deals);
      if (path.endsWith("/spec")) return json({ contractSize: 100000, volumeStep: 0.01, volumeMin: 0.01, volumeMax: 100, point: 0.00001 });
      if (path.endsWith("/trading-info")) return json({ tradeMode: "SYMBOL_TRADE_MODE_FULL", stopsLevel: 0 });
      if (path === "candles") {
        return json([{ time: 1_700_000_000_000, open: 1, high: 2, low: 0.5, close: 1.5, tickVolume: 10, ...{ seenBefore: url.searchParams.get("before") } }]);
      }
      const modify = path.match(/^positions\/(.+)\/modify$/);
      if (modify) {
        fake.modifyCalls.push({ id: modify[1], body: JSON.parse(String(init?.body)) });
        return json({ success: true });
      }
      return new Response(JSON.stringify({ detail: `unhandled ${path}` }), { status: 404 });
    })
  );
}

function hooks(overrides: Partial<BridgeHooks> = {}): BridgeHooks {
  return {
    ingestCandle: vi.fn(async () => {}),
    handleClosedDeal: vi.fn(),
    startCandleRefreshers: vi.fn(),
    isDataAccount: () => false,
    signalTimeframes: ["15m"],
    ...overrides,
  };
}

/** Lets the immediately-run first poll of every loop (and their awaited fetches) settle. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await vi.advanceTimersByTimeAsync(0);
}

const fake: FakeBridge = { positions: [], deals: [], modifyCalls: [] };
const testHooks = hooks();

describe("MT5 bridge connection", () => {
  // Once for the whole suite, not per test: the poll loops started in one test keep
  // running (on this same fake clock) in the next.
  beforeAll(() => {
    vi.useFakeTimers();
    process.env.MT5_DEMO_BRIDGE_URL = "http://127.0.0.1:8010";
    process.env.MT5_DEMO_BRIDGE_SECRET = "test-secret";
    installFakeBridge(fake);
  });

  afterAll(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reads 'disconnected' before it has ever started", () => {
    expect(bridgeConnectionStatus("demo").status).toBe("disconnected");
  });

  it("starts polling, maps account + positions, and reports live once state polls succeed", async () => {
    fake.positions = [
      { id: "111", symbol: SYMBOL, direction: "long", lots: 0.1, openPrice: 1.1, currentPrice: 1.1050, stopLoss: 1.095, takeProfit: null, profit: 5, clientId: "JUDE" },
      { id: "222", symbol: "NOT_A_TRACKED_SYMBOL", direction: "short", lots: 1, openPrice: 2, currentPrice: 2, stopLoss: null, takeProfit: null, profit: 0, clientId: null },
    ];
    fake.deals = [{ dealId: "old-1", positionId: "9", symbol: SYMBOL, profit: -3, time: Date.now() - 60_000, volume: 0.1, price: 1.09, reason: "DEAL_REASON_SL" }];

    await startBridge("demo", testHooks);
    await settle();

    expect(bridgeConnectionStatus("demo").status).toBe("live");
    expect(bridgeAccountInformation("demo")).toEqual({ balance: 1000, equity: 990, freeMargin: 900, margin: 90, tradeAllowed: true });
    // Untracked symbols are dropped from getOpenPositions, same as the MetaApi backend.
    expect(bridgeOpenPositions("demo")).toEqual([
      { id: "111", pair: "EUR/USD", direction: "long", lots: 0.1, openPrice: 1.1, currentPrice: 1.105, stopLoss: 1.095, takeProfit: undefined, profit: 5, clientId: "JUDE" },
    ]);
  });

  it("treats the first deal poll as history, then hands each genuinely new close over exactly once", async () => {
    expect(testHooks.handleClosedDeal).not.toHaveBeenCalled(); // "old-1" was baseline history

    fake.deals = [
      ...fake.deals,
      { dealId: "new-1", positionId: "111", symbol: SYMBOL, profit: 12.5, time: Date.now(), volume: 0.1, price: 1.11, reason: "DEAL_REASON_TP" },
    ];
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.advanceTimersByTimeAsync(10_000); // a second poll still sees new-1 -- must not re-fire

    expect(testHooks.handleClosedDeal).toHaveBeenCalledTimes(1);
    expect(testHooks.handleClosedDeal).toHaveBeenCalledWith(
      "demo",
      expect.objectContaining({ id: "new-1", positionId: "111", profit: 12.5, price: 1.11, reason: "DEAL_REASON_TP", time: expect.any(Date) }),
      990
    );
  });

  it("ratchets an emulated trailing stop toward price, never away from it", async () => {
    fake.modifyCalls.length = 0;
    setBridgeTrailingStop("demo", "111", 0.005);

    // currentPrice 1.105 - 0.005 = 1.100 > current stop 1.095 -> moves up
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fake.modifyCalls).toHaveLength(1);
    expect(fake.modifyCalls[0].id).toBe("111");
    expect((fake.modifyCalls[0].body as { stopLoss: number }).stopLoss).toBeCloseTo(1.1, 5);

    // Price falls back: the candidate (1.098) is now WORSE than the stop the broker holds -- no move.
    fake.positions = [{ ...(fake.positions[0] as object), currentPrice: 1.103, stopLoss: 1.1 }];
    fake.modifyCalls.length = 0;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fake.modifyCalls).toHaveLength(0);
  });

  it("adapts the bridge's unix-ms candles to the Date-shaped HistoricalCandleSource contract", async () => {
    const source = bridgeCandleSource("demo");
    const [latest] = await source.getHistoricalCandles(SYMBOL, "15m", new Date(), 5);
    expect(latest.time).toEqual(new Date(1_700_000_000_000));
    // "now" uses the bridge's latest-bars path (no cursor); an older start time pages backward.
    expect((latest as unknown as { seenBefore: string | null }).seenBefore).toBeNull();
    const [older] = await source.getHistoricalCandles(SYMBOL, "15m", new Date(Date.now() - 86_400_000), 5);
    expect((older as unknown as { seenBefore: string | null }).seenBefore).not.toBeNull();
  });
});
