import { beforeEach, describe, expect, it, vi } from "vitest";

const positions: { value: unknown[] } = { value: [] };
const closePosition = vi.fn(async (..._a: unknown[]) => ({ success: true }));
const sendNotification = vi.fn((..._a: unknown[]) => Promise.resolve());
vi.mock("../metaApiConnection", () => ({ getOpenPositions: () => positions.value, closePosition: (...a: unknown[]) => closePosition(...a) }));
vi.mock("../pushNotifier", () => ({ sendNotification: (...a: unknown[]) => sendNotification(...a) }));
vi.mock("../../db/optionalClient", () => ({ getOptionalDb: () => null }));

import { checkProfitGuardOnceForTests, lockProfitLevel, normalizeUsd, resetProfitGuardForTests, setProfitGuardSettings } from "../profitGuard";

const pos = (profit: number, extra: Record<string, unknown> = {}) => ({
  id: "p1",
  pair: "EUR/USD",
  direction: "long",
  lots: 0.01,
  openPrice: 1.1,
  currentPrice: 1.101,
  profit,
  ...extra,
});

describe("lockProfitLevel", () => {
  it("locks half the open profit for a long and a short", () => {
    expect(lockProfitLevel({ direction: "long", openPrice: 1.1, currentPrice: 1.102, stopLoss: 1.099 })).toEqual({ stopLoss: 1.101 });
    const short = lockProfitLevel({ direction: "short", openPrice: 1.1, currentPrice: 1.098, stopLoss: 1.101 });
    expect("stopLoss" in short && short.stopLoss).toBeCloseTo(1.099);
  });

  it("refuses when not in profit, or when the stop already locks more", () => {
    expect(lockProfitLevel({ direction: "long", openPrice: 1.1, currentPrice: 1.099, stopLoss: 1.098 })).toHaveProperty("error");
    expect(lockProfitLevel({ direction: "long", openPrice: 1.1, currentPrice: 1.102, stopLoss: 1.1015 })).toHaveProperty("error");
  });
});

describe("profit guard monitor", () => {
  beforeEach(() => {
    resetProfitGuardForTests();
    closePosition.mockClear();
    sendNotification.mockClear();
  });

  it("snaps dollar settings to $0.50 and never goes negative", () => {
    expect(normalizeUsd(1.3)).toBe(1.5);
    expect(normalizeUsd(-4)).toBe(0);
  });

  it("rings once per trade when profit reaches the alert level", async () => {
    positions.value = [pos(1.2)];
    await checkProfitGuardOnceForTests();
    await checkProfitGuardOnceForTests();
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({ category: "profit_alert", title: "💰 Jude, you're +$1.20 on EUR/USD — take it?" }));
  });

  it("stays quiet below the alert level and never auto-closes while auto-close is off", async () => {
    positions.value = [pos(0.6)];
    await checkProfitGuardOnceForTests();
    positions.value = [pos(50)];
    setProfitGuardSettings({ alertUsd: 0 });
    await checkProfitGuardOnceForTests();
    expect(sendNotification).not.toHaveBeenCalled();
    expect(closePosition).not.toHaveBeenCalled();
  });

  it("auto-closes at the chosen profit and reports it", async () => {
    setProfitGuardSettings({ autoCloseUsd: 2 });
    positions.value = [pos(2.1)];
    await checkProfitGuardOnceForTests();
    expect(closePosition).toHaveBeenCalledWith("p1", "live");
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({ title: "✅ Profit taken: BUY EUR/USD +$2.10" }));
  });
});
