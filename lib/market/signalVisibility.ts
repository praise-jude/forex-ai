import { isEngineSwitchOn, isSwitchableEngine } from "./engineSwitchSetting";
import { loadExecutionConfig } from "./executionConfig";
import type { Signal, SignalSource } from "./types";

/** The app's own signal engines -- TradingView, manual and test signals are never switched off. */
const ENGINE_SOURCES: readonly SignalSource[] = ["smc", "mean_reversion", "trend_continuation", "breakout_4h", "london_breakout", "tokyo_breakout"];

/**
 * True when an engine should run at all. While AUTOPILOT_SOURCES names the engines the
 * autopilot trades, every other engine is off completely -- not evaluated, not shown
 * (operator request 2026-11-07: SMC, Trend and Range failed the honest tests and can't
 * trade, so their signals were only clutter and work for the server). Adding an engine to
 * AUTOPILOT_SOURCES brings it back. Without AUTOPILOT_SOURCES, the Range / Trend toggles
 * (engineToggles.ts) decide, as before.
 */
/** True while an engine runs only because of its demo switch: the live list names engines and this one is not among them. */
export function isDemoOnlyEngine(source: SignalSource): boolean {
  if (!isSwitchableEngine(source) || !isEngineSwitchOn(source, "demo")) return false;
  const list = loadExecutionConfig("live").autopilotSources;
  return list.length > 0 && !list.includes(source);
}

export function isEngineOn(source: SignalSource): boolean {
  if (!ENGINE_SOURCES.includes(source)) return true;
  const config = loadExecutionConfig("live");
  if (isSwitchableEngine(source) && isEngineSwitchOn(source, "demo")) return true;
  if (config.autopilotSources.length > 0) return config.autopilotSources.includes(source);
  if (source === "mean_reversion") return config.rangeEngineEnabled;
  if (source === "trend_continuation") return config.trendContinuationEnabled;
  return true;
}

/**
 * True for a signal whose engine is switched off (see isEngineOn). Operator request
 * 2026-10-29: "hide them completely" -- after a restart, a burst of Range cards (including
 * contradictory BUY and SELL on the same pair) flooded Active Signals even though Range is
 * off and the autopilot never takes them.
 *
 * Hidden from the dashboard/mobile signal lists, the SSE stream (toasts + voice),
 * push/Telegram buy/sell alerts, JUDE's get_signals and the Settings maintenance activity --
 * which also covers anything an off engine stored before it was switched off.
 */
export function isFromDisabledEngine(signal: Pick<Signal, "source">): boolean {
  return !isEngineOn(signal.source);
}
