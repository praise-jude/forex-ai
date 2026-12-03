import type { Pair, Session, Signal, SignalSource, Timeframe } from "../market/types";

/**
 * What a signed-in CUSTOMER may see. Deliberately a small, hand-picked shape and never the raw Signal:
 * the operator's own trades, balances, positions, scores and engine internals stay private, and a field
 * added to Signal later can't leak to customers because nothing here spreads the object.
 */
export interface CustomerSignal {
  id: string;
  pair: Pair;
  direction: "long" | "short";
  entry: number;
  stopLoss: number;
  takeProfit: number;
  takeProfit2: number;
  riskReward: number;
  tier: "strong_buy" | "buy";
  timeframe: Timeframe;
  session: Session;
  strategy: string;
  createdAt: number;
}

// An allow-list: only these engines' signals reach customers. TradingView, manual and test signals
// (and any engine added later) are hidden until someone deliberately adds a label here.
const STRATEGY_LABEL: Partial<Record<SignalSource, string>> = {
  london_breakout: "London breakout",
  tokyo_breakout: "Tokyo breakout",
  breakout_4h: "4-hour breakout",
  smc: "Smart money",
  mean_reversion: "Range",
  trend_continuation: "Trend",
};

const DAY_MS = 24 * 60 * 60 * 1000;

export function toCustomerSignal(signal: Signal): CustomerSignal | null {
  const strategy = STRATEGY_LABEL[signal.source];
  // "watch" signals are not trade ideas; they are never shown as something to act on.
  if (!strategy || signal.tier === "watch") return null;
  return {
    id: signal.id,
    pair: signal.pair,
    direction: signal.direction,
    entry: signal.entry,
    stopLoss: signal.stopLoss,
    takeProfit: signal.takeProfit,
    takeProfit2: signal.takeProfit2,
    riskReward: signal.riskReward,
    tier: signal.tier,
    timeframe: signal.timeframe,
    session: signal.session,
    strategy,
    createdAt: signal.createdAt,
  };
}

/** The newest trade ideas from the last day, newest first. */
export function customerSignalList(signals: Signal[], now: number = Date.now(), limit = 30): CustomerSignal[] {
  return signals
    .filter((s) => now - s.createdAt <= DAY_MS)
    .map(toCustomerSignal)
    .filter((s): s is CustomerSignal => s !== null)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, limit);
}
