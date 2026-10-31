import { beforeEach, describe, expect, it, vi } from "vitest";

const sendNotification = vi.fn((..._args: unknown[]) => Promise.resolve());
vi.mock("../pushNotifier", () => ({ sendNotification: (...a: unknown[]) => sendNotification(...a) }));
vi.mock("../signalStore", () => ({ signalStore: { add: vi.fn() } }));
vi.mock("../eventBus", () => ({ eventBus: { publish: vi.fn() } }));
const policy = { minTier: "buy", watchMinConfidence: 70, minRiskReward: 0, calibratedGateEnabled: false };
vi.mock("../executionPolicy", () => ({
  getExecutionPolicy: () => policy,
  isWatchTierExecutable: (s: { tier: string; confidence: number }, p: typeof policy) => s.tier === "watch" && p.minTier === "buy" && s.confidence >= p.watchMinConfidence,
}));
vi.mock("../signalVisibility", () => ({ isFromDisabledEngine: (s: { source: string }) => s.source === "mean_reversion" }));

import { publishSignal } from "../signalPublisher";
import { buildSignal } from "./fixtures";

describe("publishSignal phone alerts", () => {
  beforeEach(() => {
    sendNotification.mockClear();
    policy.watchMinConfidence = 70;
  });

  it("rings the alarm channel for a buy/strong_buy signal, addressed to Jude", () => {
    publishSignal(buildSignal({ pair: "EUR/USD", direction: "long", tier: "buy", confidence: 84, source: "smc" }));
    expect(sendNotification).toHaveBeenCalledWith(
      expect.objectContaining({ channelId: "manual-ideas", sound: "manual_idea.wav", title: "🔔 Jude, place a trade: BUY EUR/USD · 84%" })
    );
  });

  it("now also alerts a 70-79 watch signal at or above the autopilot floor", () => {
    publishSignal(buildSignal({ tier: "watch", confidence: 72, source: "smc" }));
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it("stays quiet for a watch signal below the floor, and for a switched-off engine", () => {
    publishSignal(buildSignal({ tier: "watch", confidence: 68, source: "smc" }));
    publishSignal(buildSignal({ tier: "buy", confidence: 85, source: "mean_reversion" }));
    expect(sendNotification).not.toHaveBeenCalled();
  });
});
