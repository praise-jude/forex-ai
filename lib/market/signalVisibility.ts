import { loadExecutionConfig } from "./executionConfig";
import type { Signal } from "./types";

/**
 * True for a signal whose engine the operator has switched OFF (Range / Trend toggles,
 * see engineToggles.ts). Operator request 2026-10-29: "hide them completely" -- after a
 * restart, a burst of Range cards (including contradictory BUY and SELL on the same pair)
 * flooded Active Signals even though Range is off and the autopilot never takes them.
 *
 * Hidden only from the OPERATOR -- the dashboard/mobile signal lists, the SSE stream
 * (toasts + voice), push/Telegram buy/sell alerts, JUDE's get_signals and the Settings
 * maintenance activity. Internally the signal is still stored and published on the event
 * bus, so autoExecutionListener keeps logging "blocked: range_engine_disabled" to the
 * durable attempt log and the engine's shadow track record keeps building -- which is what
 * would justify switching it back on one day.
 */
export function isFromDisabledEngine(signal: Pick<Signal, "source">): boolean {
  if (signal.source !== "mean_reversion" && signal.source !== "trend_continuation") return false;
  const config = loadExecutionConfig("live");
  return signal.source === "mean_reversion" ? !config.rangeEngineEnabled : !config.trendContinuationEnabled;
}
