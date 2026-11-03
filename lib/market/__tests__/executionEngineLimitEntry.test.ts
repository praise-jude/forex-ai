import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSignal, buildSpec } from "./fixtures";

// The limit-entry branch (2026-11-03): an autopilot signal whose price ran past its entry
// becomes a limit order at the entry instead of a stale_price block -- only when
// LIMIT_ENTRY_ENABLED is on, never for a manual trade, never when price moved toward the stop.

const mockPlaceLimitOrder = vi.fn();
const mockPlaceMarketOrder = vi.fn();
const mockHasPendingLimitOrder = vi.fn<() => boolean>();

vi.mock("../metaApiConnection", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../metaApiConnection")>();
  return {
    ...actual,
    getAccountInformation: () => ({ balance: 10_000, equity: 10_000, freeMargin: 10_000, margin: 0, tradeAllowed: true }),
    getOpenPositionIds: () => [],
    getOpenPositions: () => [],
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

describe("attemptExecution -- limit entry", () => {
  // The engine's first import is slow on a busy machine; done once here so no test times out on it.
  beforeAll(async () => {
    await import("../executionEngine");
  }, 60_000);

  beforeEach(() => {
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
