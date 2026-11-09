import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as { title: string; body: string }[]);
const smcOn = vi.hoisted(() => ({ value: false }));

vi.mock("../pushNotifier", () => ({ sendNotification: async (n: { title: string; body: string }) => void sent.push(n) }));
vi.mock("../signalVisibility", () => ({ isEngineOn: () => smcOn.value }));
vi.mock("../tradingReadiness", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../tradingReadiness")>()),
  computeTradingReadiness: () => ({ ready: true, items: [] }),
  readinessChecklistText: () => "checklist",
}));

import { resetSessionAlertsForTests, startSessionAlerts } from "../sessionAlerts";

describe("session alerts with SMC off", () => {
  beforeEach(() => {
    sent.length = 0;
    smcOn.value = false;
    resetSessionAlertsForTests();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("announces the London breakout window, not SMC's killzone", () => {
    vi.setSystemTime(Date.UTC(2026, 10, 9, 6, 59)); // Monday
    startSessionAlerts();
    vi.advanceTimersByTime(2 * 60_000); // 07:01
    expect(sent).toHaveLength(1);
    expect(sent[0].title).toContain("ready to trade");
    expect(sent[0].body).toContain("London breakout window just opened");
    expect(sent[0].body).not.toContain("SMC");

    vi.advanceTimersByTime(4 * 60 * 60_000); // past 11:00
    expect(sent).toHaveLength(2);
    expect(sent[1].title).toBe("JUDE AI — London window closed");
  });
});
