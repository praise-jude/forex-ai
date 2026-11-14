import { getEngineMode } from "./engineMode";
import { getConnectionStatus } from "./metaApiConnection";
import { isAutopilotLocked } from "./autopilotLock";
import { isKillSwitchActive } from "./riskManager";
import { loadExecutionConfig } from "./executionConfig";
import { getExecutionPolicy } from "./executionPolicy";
import { riskState } from "./riskState";
import { isKillzone, smcAllHours } from "./sessions";
import { activeNewsPauses, isNewsGuardEnabled } from "./newsPause";
import { predictionStore } from "./predictionStore";
import { beginnerNoTradeReason } from "./noTradeReason";
import { getAutoExecutionActivity } from "./autoExecutionActivity";
import { isEngineOn } from "./signalVisibility";
import { isAutoExecutionEligible, PAIRS, type Pair, type SignalSource } from "./types";

/** The London breakout's trading window: 07:00-10:59 UTC on weekdays (candidates.ts). */
export function londonWindowOpen(now: number): boolean {
  const date = new Date(now);
  const day = date.getUTCDay();
  return day >= 1 && day <= 5 && date.getUTCHours() >= 7 && date.getUTCHours() < 11;
}

/**
 * "Will the autopilot actually trade right now -- and if not, why not?" in plain words.
 * One read of real in-memory state (no I/O), shared by the session-open Telegram check
 * (sessionAlerts.ts), the dashboard's "Why no trade?" button (/api/why-no-trade) and the
 * weekly report card. Added 2026-10-29 after the autopilot silently sat on ANALYSIS
 * through a whole London session. Purely descriptive -- never changes anything.
 */

export interface ReadinessItem {
  ok: boolean;
  label: string;
  /** What the operator should do, in plain words -- null when ok or purely informational. */
  fix: string | null;
}

export interface PairReadiness {
  pair: Pair;
  /** One line per engine that's switched on, e.g. "SMC: No trade — outside London/New York hours". */
  lines: string[];
}

export interface TradingReadiness {
  /** True only when nothing on the checklist blocks the autopilot from trading. */
  ready: boolean;
  items: ReadinessItem[];
  pairs: PairReadiness[];
  /** Most recent autopilot attempts, newest first, as short plain lines. */
  recentAttempts: string[];
  checkedAt: number;
}

const ENGINE_LABEL: Partial<Record<SignalSource, string>> = { smc: "SMC", trend_continuation: "Trend", mean_reversion: "Range", breakout_4h: "4-hour breakout", london_breakout: "London breakout", tokyo_breakout: "Tokyo breakout" };

function pairLines(pair: Pair, engines: SignalSource[]): string[] {
  return engines.map((source) => {
    const label = ENGINE_LABEL[source] ?? source;
    const update = predictionStore.get(pair, "15m", source);
    if (!update) return `${label}: no reading yet`;
    if (update.evaluation.status === "signal") {
      const s = update.evaluation.signal;
      return `${label}: SIGNAL ${s.direction === "long" ? "BUY" : "SELL"} at ${s.confidence}% confidence`;
    }
    return `${label}: ${beginnerNoTradeReason(update.evaluation.reason)}`;
  });
}

function describeAttempt(a: { pair: Pair; direction: "long" | "short"; result: string; at: number }): string {
  const time = new Date(a.at).toISOString().slice(11, 16);
  return `${time} UTC · ${a.pair} ${a.direction === "long" ? "BUY" : "SELL"} → ${a.result}`;
}

export function computeTradingReadiness(now: number = Date.now()): TradingReadiness {
  const config = loadExecutionConfig("live");
  const mode = getEngineMode();
  const connection = getConnectionStatus("live").status;
  // peek(), never current(): this can run before riskState has rehydrated after a restart,
  // and current() would then create a fresh day and wipe a real halt.
  const risk = riskState.peek(now, "live");
  const policy = getExecutionPolicy();
  const floor = policy.minTier === "strong_buy" ? "Strong buy only" : `${policy.watchMinConfidence}% or higher`;
  const inSession = isKillzone(now);

  const newsPauses = isNewsGuardEnabled() ? activeNewsPauses(now) : [];
  // Only a pause on a pair the autopilot trades stops it (2026-11-14: an oil-only pause turned
  // the whole checklist red, though oil is excluded from the autopilot).
  const pausedPairs = [...new Set(newsPauses.flatMap((p) => p.pairs))];
  const blockingPause = pausedPairs.some((pair) => isAutoExecutionEligible(pair));
  const items: ReadinessItem[] = [
    {
      ok: mode === "live",
      label: mode === "live" ? "Engine Mode is LIVE" : `Engine Mode is ${mode.toUpperCase()} — the autopilot won't place real trades`,
      fix: mode === "live" ? null : "Open the dashboard and switch Engine Mode to LIVE.",
    },
    {
      ok: connection === "live",
      label: connection === "live" ? "Broker connected" : `Broker connection is ${connection}`,
      fix: connection === "live" ? null : "It usually reconnects by itself within a few minutes. If it lasts longer, check MetaApi / your MT5 account.",
    },
    {
      ok: !isAutopilotLocked(),
      label: isAutopilotLocked() ? "Autopilot is LOCKED" : "Autopilot unlocked",
      fix: isAutopilotLocked() ? "Unlock the autopilot on the dashboard." : null,
    },
    {
      ok: !isKillSwitchActive(config.killSwitchFile),
      label: isKillSwitchActive(config.killSwitchFile) ? "Kill switch is ON — all trading stopped" : "Kill switch off",
      fix: isKillSwitchActive(config.killSwitchFile) ? "Turn the Kill Switch / Emergency Stop off on the dashboard." : null,
    },
    {
      ok: !(risk?.haltedForToday || (risk?.cooldownUntil ?? 0) > now),
      label: risk?.haltedForToday
        ? "Daily loss limit reached — no new trades today"
        : (risk?.cooldownUntil ?? 0) > now
          ? "Cooldown after losses — new trades paused for now"
          : "No daily-loss halt or cooldown",
      fix: risk?.haltedForToday || (risk?.cooldownUntil ?? 0) > now ? "This protects your account; review it in Settings." : null,
    },
    {
      ok: !blockingPause,
      label:
        newsPauses.length === 0
          ? "No news pause"
          : `News pause on ${pausedPairs.join(", ")}: ${newsPauses[0].reason}${blockingPause ? "" : " (not a pair the autopilot trades)"}`,
      fix: blockingPause ? `Clears by itself in about ${Math.ceil((Math.max(...newsPauses.map((p) => p.until)) - now) / 60_000)} minutes.` : null,
    },
    {
      ok: true,
      label:
        config.autopilotSources.length > 0
          ? `Autopilot trades: ${config.autopilotSources.map((source) => ENGINE_LABEL[source as SignalSource] ?? source).join(", ")} · fires at ${floor}`
          : `Engines on: SMC${config.trendContinuationEnabled ? ", Trend" : ""}${config.rangeEngineEnabled ? ", Range" : ""} · fires at ${floor}`,
      fix: null,
    },
    {
      ok: true,
      label: !isEngineOn("smc")
        ? londonWindowOpen(now)
          ? "London breakout window: OPEN (07:00–11:00 UTC, 8am–noon Nigeria time)"
          : "London breakout window: closed — it trades 07:00–11:00 UTC (8am–noon Nigeria time)"
        : smcAllHours()
        ? `SMC trades at every hour (London/New York: ${inSession ? "OPEN" : "closed"})`
        : inSession
          ? "London/New York hours: OPEN — SMC is watching"
          : `London/New York hours: closed — SMC waits${config.trendContinuationEnabled ? "; Trend can still trade" : ""}`,
      fix: null,
    },
  ];

  // Only the engines that keep a reading per pair (the breakouts don't) and are switched on.
  const engines = (["smc", "trend_continuation", "mean_reversion"] as const).filter((source) => isEngineOn(source));

  return {
    ready: items.every((i) => i.ok),
    items,
    pairs: PAIRS.map((pair) => ({ pair, lines: pairLines(pair, engines) })),
    recentAttempts: getAutoExecutionActivity().recentAttempts.slice(0, 5).map(describeAttempt),
    checkedAt: now,
  };
}

/** Compact checklist for a Telegram message: "✅ ..." / "❌ ... → fix". */
export function readinessChecklistText(r: TradingReadiness): string {
  return r.items.map((i) => `${i.ok ? "✅" : "❌"} ${i.label}${i.fix ? ` → ${i.fix}` : ""}`).join("\n");
}
