import type { NotificationPayload } from "./pushNotifier";
import type { Pair } from "./types";

/**
 * Spots the autopilot repeatedly skipping signals for the SAME reason -- the "engine is
 * fine, but nothing ever trades" failure mode. Built 2026-10-27: the evaluation-stall
 * monitor (evaluationLog.ts) only catches the engine going silent, and each individual
 * blocked signal already gets its own push, but a run of them with one cause (a sizing
 * floor, a stale-price tolerance, a risk acknowledgement nobody saw) was only ever noticed
 * by the operator digging through the log hours later.
 *
 * Fires once when STREAK_THRESHOLD consecutive autopilot outcomes share a skip reason, then
 * stays quiet for that reason until the next UTC day (a fill resets the streak but not that
 * daily mute). Reasons that are the operator's own deliberate choice -- ANALYSIS mode, the
 * autopilot lock, an engine switched off -- are ignored: they're expected, not a fault.
 */

export const STREAK_THRESHOLD = 3;

const OPERATOR_CHOICE_RESULTS = new Set([
  "blocked: analysis_mode",
  "blocked: autopilot_locked",
  "blocked: range_engine_disabled",
  "blocked: trend_continuation_disabled",
  // Range Engine's own by-design "stay out while another trade on this pair is open"
  // rule (see autoExecutionListener.ts's rangeEngineBlockedByOpenPosition) -- expected
  // coexistence behaviour, not a fault worth a streak alert.
  "blocked: range_pair_busy",
]);

interface StreakState {
  key: string | null;
  count: number;
  pairs: Pair[];
  alertedDay: Map<string, string>;
}

const globalKey = Symbol.for("forex-ai.autopilotStreakMonitor");
type GlobalWithState = typeof globalThis & { [globalKey]?: StreakState };
const g = globalThis as GlobalWithState;
const state: StreakState = g[globalKey] ?? (g[globalKey] = { key: null, count: 0, pairs: [], alertedDay: new Map() });

/** "rejected: <broker text>" fragments into one key per message otherwise. */
function streakKey(result: string): string {
  return result.startsWith("rejected:") ? "rejected" : result;
}

/** Feed every autopilot outcome in order; returns the alert to send, if this one completes a streak. */
export function noteAutopilotOutcome(result: string, pair: Pair, now: number = Date.now()): NotificationPayload | null {
  if (OPERATOR_CHOICE_RESULTS.has(result)) return null;
  if (result === "filled" || result === "duplicate") {
    state.key = null;
    state.count = 0;
    state.pairs = [];
    return null;
  }

  const key = streakKey(result);
  if (state.key === key) {
    state.count++;
    if (!state.pairs.includes(pair)) state.pairs.push(pair);
  } else {
    state.key = key;
    state.count = 1;
    state.pairs = [pair];
  }
  if (state.count < STREAK_THRESHOLD) return null;

  const day = new Date(now).toISOString().slice(0, 10);
  if (state.alertedDay.get(key) === day) return null;
  state.alertedDay.set(key, day);

  return {
    category: "engine_health",
    title: "JUDE AI — Autopilot keeps skipping trades",
    body: `The last ${state.count} autopilot signals (${state.pairs.join(", ")}) were all skipped for the same reason: ${key}. The engine is working, but nothing is reaching the broker -- worth a look.`,
  };
}

/** Test-only. */
export function resetAutopilotStreakForTests(): void {
  state.key = null;
  state.count = 0;
  state.pairs = [];
  state.alertedDay.clear();
}
