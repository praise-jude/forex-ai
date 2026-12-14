import { emaTrendDirection } from "./indicators/emaTrend";
import { TIMEFRAME_MS } from "./timeframes";
import type { Candle, SignalEvaluation } from "./types";

/** Daily bars the trend read needs (emaTrendDirection's slow EMA). */
const MIN_DAILY_BARS = 50;

/**
 * The London daily-trend filter: a breakout only trades in the direction of the daily EMA trend,
 * the same rule as _backtest-london-variants.ts's "+ daily trend filter" (londonBreakoutVariant's
 * trendFilter). Only daily bars that had closed by `barCloseTime` count, as in the backtest.
 *
 * With too little daily history there is no trend to read, so the breakout is left as it is: a gap
 * in the data must not silently stop all London trading.
 */
export function applyDailyTrendFilter(evaluation: SignalEvaluation, daily: Candle[], barCloseTime: number): SignalEvaluation {
  if (evaluation.status !== "signal") return evaluation;
  const closed = daily.filter((c) => c.time + TIMEFRAME_MS["1d"] <= barCloseTime);
  const { pair, direction } = evaluation.signal;
  if (closed.length < MIN_DAILY_BARS) {
    console.warn(`[breakout] daily trend filter skipped for ${pair}: only ${closed.length} daily bars`);
    return evaluation;
  }
  const trend = emaTrendDirection(closed);
  if ((direction === "long" && trend === "bullish") || (direction === "short" && trend === "bearish")) return evaluation;
  return { status: "no_trade", reason: { code: "daily_trend_against", impliedDirection: direction, d1: trend } };
}
