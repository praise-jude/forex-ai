import { describe, expect, it, vi } from "vitest";

vi.mock("../metaApiConnection", () => ({ getAccountInformation: vi.fn(), getOpenPositions: vi.fn(() => []) }));
vi.mock("../positionStore", () => ({ positionStore: { all: vi.fn(() => []), markFilled: vi.fn() } }));
vi.mock("../pushNotifier", () => ({ sendNotification: vi.fn() }));
vi.mock("../riskState", () => ({ riskState: { recordTradeOpened: vi.fn() } }));

import { matchLostFills } from "../lostFillRecovery";
import type { ExecutedTrade, OpenPosition } from "../types";

const now = Date.UTC(2026, 10, 10, 9, 20);
const LOST = "It seems like the account is not connected to broker yet or SDK settings you use does not match the account region.";

// The real 2026-11-10 09:15 GBP/USD short: reported rejected, opened in MT5 anyway.
const trade = (over: Partial<ExecutedTrade> = {}): ExecutedTrade => ({
  id: "t1",
  signalId: "breakout-gbp",
  account: "live",
  pair: "GBP/USD",
  timeframe: "15m",
  direction: "short",
  requestedLots: 0.02,
  requestedEntry: 1.343,
  stopLoss: 1.34533,
  takeProfit: 1.3395,
  takeProfit2: 1.339505,
  status: "rejected",
  rejectReason: LOST,
  riskPct: 1,
  attemptedAt: now - 5 * 60_000,
  ...over,
});
const position = (over: Partial<OpenPosition> = {}): OpenPosition => ({
  id: "53677362",
  pair: "GBP/USD",
  direction: "short",
  lots: 0.02,
  openPrice: 1.34335,
  currentPrice: 1.34387,
  stopLoss: 1.34533,
  takeProfit: 1.3395,
  profit: -1.04,
  ...over,
});

describe("matchLostFills", () => {
  it("pairs a lost-reply rejection with the position that carries its exact order", () => {
    const [match] = matchLostFills([trade()], [position()], "live", now);
    expect(match.trade.signalId).toBe("breakout-gbp");
    expect(match.position.id).toBe("53677362");
  });

  it("leaves a definitive broker rejection alone", () => {
    expect(matchLostFills([trade({ rejectReason: "Invalid stops" })], [position()], "live", now)).toEqual([]);
  });

  it("needs the same direction, lots, stop and target", () => {
    expect(matchLostFills([trade()], [position({ direction: "long" })], "live", now)).toEqual([]);
    expect(matchLostFills([trade()], [position({ lots: 0.03 })], "live", now)).toEqual([]);
    expect(matchLostFills([trade()], [position({ stopLoss: 1.346 })], "live", now)).toEqual([]);
    expect(matchLostFills([trade()], [position({ takeProfit: undefined })], "live", now)).toEqual([]);
  });

  it("never claims a position another trade already owns, nor one twice", () => {
    const owner = trade({ id: "t0", signalId: "breakout-old", status: "filled", rejectReason: undefined, brokerPositionId: "53677362" });
    expect(matchLostFills([owner, trade()], [position()], "live", now)).toEqual([]);
    const twin = trade({ id: "t2", signalId: "breakout-gbp-2" });
    expect(matchLostFills([trade(), twin], [position()], "live", now)).toHaveLength(1);
  });

  it("ignores old rejections and the other account", () => {
    expect(matchLostFills([trade({ attemptedAt: now - 13 * 60 * 60_000 })], [position()], "live", now)).toEqual([]);
    expect(matchLostFills([trade({ account: "demo" })], [position()], "live", now)).toEqual([]);
  });
});
