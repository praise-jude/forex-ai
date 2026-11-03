import type { Signal } from "./types";
import { signalStore } from "./signalStore";
import { eventBus } from "./eventBus";
import { sendNotification } from "./pushNotifier";
import { formatPrice } from "./format";
import { isFromDisabledEngine } from "./signalVisibility";
import { getExecutionPolicy, isWatchTierExecutable } from "./executionPolicy";
import { loadExecutionConfig } from "./executionConfig";
import { MANUAL_IDEA_CHANNEL, MANUAL_IDEA_SOUND } from "./manualIdeaAlerts";

/**
 * The single funnel every newly-created signal passes through, regardless of origin (the
 * SMC engine off a closed M15 candle, or a TradingView webhook alert) -- records it,
 * broadcasts it to the dashboard's SSE stream, and pushes it to mobile devices. Having one
 * call site (instead of repeating these three steps at both origins) is what keeps mobile
 * push notifications from silently missing one signal source if a second one is ever added.
 */
export function publishSignal(signal: Signal): void {
  signalStore.add(signal);
  eventBus.publish({ type: "signal", signal });

  // Watch-tier is informational on the dashboard -- EXCEPT the part of it at or above the
  // operator's autopilot floor (EXEC_MIN_CONFIDENCE, 70 since 2026-10-29), which the
  // autopilot treats as tradeable, so the phone must hear about it too.
  if (signal.tier === "watch" && !isWatchTierExecutable(signal, getExecutionPolicy())) return;
  // An engine the operator switched off never pings the phone/Telegram -- see signalVisibility.ts.
  if (isFromDisabledEngine(signal)) return;
  // With AUTOPILOT_SOURCES set (2026-11-03) no "place a trade" alarm goes out: the engines in
  // it trade by themselves (the operator hears about it as "Position opened"), and the ones
  // left out lost money in the honest backtests, so they must not tempt a manual trade.
  if (loadExecutionConfig("live").autopilotSources.length > 0) return;

  const directionLabel = signal.direction === "long" ? "BUY" : "SELL";
  void sendNotification({
    category: signal.direction === "long" ? "buy_signal" : "sell_signal",
    // Same alarm as manual ideas (operator request 2026-10-31): on a small balance the
    // autopilot's minimum-lot sizing skips most trades, so every signal is a trade the
    // operator may need to place by hand -- it must ring, not just buzz.
    title: `🔔 Jude, place a trade: ${directionLabel} ${signal.pair} · ${signal.confidence.toFixed(0)}%`,
    sound: MANUAL_IDEA_SOUND,
    channelId: MANUAL_IDEA_CHANNEL,
    body: `${signal.timeframe} | Confidence ${signal.confidence.toFixed(0)}% | Entry ${formatPrice(signal.pair, signal.entry)} | SL ${formatPrice(signal.pair, signal.stopLoss)} | TP ${formatPrice(signal.pair, signal.takeProfit)}`,
    data: { signalId: signal.id, pair: signal.pair, direction: signal.direction },
    confidence: signal.confidence,
  });
}
