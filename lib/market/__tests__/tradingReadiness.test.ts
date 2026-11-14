import { beforeEach, describe, expect, it, vi } from "vitest";

const mode = { value: "live" };
const conn = { value: "live" };
const locked = { value: false };
const kill = { value: false };
const risk: { value: { haltedForToday: boolean; cooldownUntil: number | null } | null } = { value: null };
const peek = vi.fn(() => risk.value);
const current = vi.fn();

vi.mock("../engineMode", () => ({ getEngineMode: () => mode.value }));
vi.mock("../metaApiConnection", () => ({ getConnectionStatus: () => ({ status: conn.value, lastUpdateAt: null }) }));
vi.mock("../autopilotLock", () => ({ isAutopilotLocked: () => locked.value }));
vi.mock("../riskManager", () => ({ isKillSwitchActive: () => kill.value }));
vi.mock("../executionConfig", () => ({ loadExecutionConfig: () => ({ killSwitchFile: "x", trendContinuationEnabled: true, rangeEngineEnabled: false, autopilotSources: [] }) }));
vi.mock("../executionPolicy", () => ({ getExecutionPolicy: () => ({ minTier: "buy", watchMinConfidence: 70 }) }));
vi.mock("../riskState", () => ({ riskState: { peek: (...a: unknown[]) => peek(...(a as [])), current: (...a: unknown[]) => current(...(a as [])) } }));
vi.mock("../sessions", () => ({ isKillzone: () => false, smcAllHours: () => false }));
const pauses: { value: { pairs: string[]; reason: string; until: number }[] } = { value: [] };
vi.mock("../newsPause", () => ({ isNewsGuardEnabled: () => true, activeNewsPauses: () => pauses.value }));
vi.mock("../autoExecutionActivity", () => ({
  getAutoExecutionActivity: () => ({ recentAttempts: [{ pair: "EUR/USD", direction: "long", result: "blocked: kill_switch", at: Date.UTC(2026, 9, 29, 9, 5) }] }),
}));
vi.mock("../predictionStore", () => ({
  predictionStore: {
    get: (pair: string, _tf: string, source: string) =>
      pair === "EUR/USD" && source === "smc"
        ? { evaluation: { status: "signal", signal: { direction: "short", confidence: 77 } } }
        : source === "trend_continuation"
          ? { evaluation: { status: "no_trade", reason: { code: "not_trending", regime: "range" } } }
          : undefined,
  },
}));

import { computeTradingReadiness, readinessChecklistText } from "../tradingReadiness";

describe("computeTradingReadiness", () => {
  beforeEach(() => {
    mode.value = "live";
    conn.value = "live";
    locked.value = false;
    kill.value = false;
    risk.value = null;
    pauses.value = [];
    vi.clearAllMocks();
  });

  // 2026-11-14: an oil-only news pause turned the checklist red, though oil never auto-trades.
  it("shows a news pause on a pair the autopilot doesn't trade without blocking", () => {
    pauses.value = [{ pairs: ["USOIL"], reason: "Tanker hit a mine", until: Date.now() + 11 * 60_000 }];
    const r = computeTradingReadiness();
    expect(r.ready).toBe(true);
    expect(r.items.find((i) => i.label.startsWith("News pause"))).toMatchObject({ ok: true, fix: null });
    pauses.value = [{ pairs: ["EUR/USD"], reason: "ECB", until: Date.now() + 11 * 60_000 }];
    expect(computeTradingReadiness().ready).toBe(false);
  });

  it("is ready when nothing blocks, and lists engines, floor and session", () => {
    const r = computeTradingReadiness();
    expect(r.ready).toBe(true);
    expect(r.items.map((i) => i.label).join("|")).toMatch(/Engines on: SMC, Trend · fires at 70% or higher/);
    expect(r.items.map((i) => i.label).join("|")).toMatch(/closed — SMC waits; Trend can still trade/);
  });

  it("flags ANALYSIS mode with a plain fix", () => {
    mode.value = "analysis";
    const r = computeTradingReadiness();
    expect(r.ready).toBe(false);
    expect(readinessChecklistText(r)).toMatch(/❌ Engine Mode is ANALYSIS .* → Open the dashboard and switch Engine Mode to LIVE\./);
  });

  it("flags a disconnected broker, a lock, the kill switch and a daily-loss halt", () => {
    conn.value = "disconnected";
    locked.value = true;
    kill.value = true;
    risk.value = { haltedForToday: true, cooldownUntil: null };
    const failing = computeTradingReadiness().items.filter((i) => !i.ok).map((i) => i.label);
    expect(failing).toHaveLength(4);
    expect(failing.join("|")).toMatch(/Daily loss limit reached/);
  });

  it("only peeks at risk state, never creates a fresh day (would wipe a halt before hydration)", () => {
    computeTradingReadiness();
    expect(peek).toHaveBeenCalled();
    expect(current).not.toHaveBeenCalled();
  });

  it("explains each pair per engine and lists recent attempts", () => {
    const r = computeTradingReadiness();
    const eur = r.pairs.find((p) => p.pair === "EUR/USD")!;
    expect(eur.lines[0]).toBe("SMC: SIGNAL SELL at 77% confidence");
    expect(eur.lines[1]).toMatch(/^Trend: The trend robot only trades in a clear trend/);
    expect(r.recentAttempts[0]).toBe("09:05 UTC · EUR/USD BUY → blocked: kill_switch");
  });
});
