import { candleStore } from "./candleStore";
import { loadExecutionConfig } from "./executionConfig";
import { logEvaluation } from "./evaluationLog";
import { applyLondonStop } from "./londonStop";
import { applyDailyTrendFilter } from "./londonTrend";
import { isLondonTrendFilterOn } from "./londonTrendSetting";
import { positionStore } from "./positionStore";
import { sendNotification } from "./pushNotifier";
import { publishSignal } from "./signalPublisher";
import { isEngineOn } from "./signalVisibility";
import { BREAKOUT_SIGNAL_ID_PREFIX, evaluateBreakout4h, evaluateLondonBreakout, evaluateTokyoBreakout } from "./strategies/candidates";
import { TIMEFRAME_MS } from "./timeframes";
import { PAIRS, type Candle, type Pair, type SignalEvaluation, type Timeframe } from "./types";

/**
 * The live breakout engines (operator request 2026-11-03) -- the only strategies that made
 * money in both the 90 and 180-day honest backtests (_backtest-new-strategies.ts: entry at
 * the bar close, real spread, plain stop and target):
 *   - london_breakout: the first close beyond the Asian range, 07:00-10:59 UTC, 15m bars,
 *     1.5x target (PF 1.12 / 1.06, worst drawdown 21R).
 *   - tokyo_breakout (2026-11-11): the first close beyond the 22:00-23:59 UTC range,
 *     00:00-03:59 UTC, 15m bars, 1.5x target, at its own small risk -- see evaluateTokyoBreakout.
 *   - breakout_4h: the first close beyond the 20-bar range on 4h bars, 2x target
 *     (PF 1.16 / 1.05, worst drawdown 44R).
 * Checks every pair once a minute for a newly closed bar rather than hooking a candle
 * stream: REDUCED_CANDLE_PAIRS get some timeframes only from REST refreshes that never run
 * the per-candle pipeline. Signal ids start BREAKOUT_SIGNAL_ID_PREFIX so positionManager.ts
 * leaves these trades unmanaged, exactly as tested.
 */

interface BreakoutStrategy {
  source: "london_breakout" | "tokyo_breakout" | "breakout_4h";
  timeframe: Timeframe;
  evaluate: (candles: Candle[], pair: Pair, timeframe: Timeframe) => SignalEvaluation;
  /** A bar older than this when first seen (say, just after a restart) is skipped, not
   * traded late at a price the backtest never assumed. */
  maxLatenessMs: number;
}

const STRATEGIES: BreakoutStrategy[] = [
  { source: "london_breakout", timeframe: "15m", evaluate: evaluateLondonBreakout, maxLatenessMs: 5 * 60_000 },
  { source: "tokyo_breakout", timeframe: "15m", evaluate: evaluateTokyoBreakout, maxLatenessMs: 5 * 60_000 },
  { source: "breakout_4h", timeframe: "4h", evaluate: evaluateBreakout4h, maxLatenessMs: 30 * 60_000 },
];

// Checked every few seconds, not once a minute: the order goes out as soon as the newly closed bar is
// in the store. Once a minute, a breakout waited 0-60s (30s on average) after its bar closed, and the
// price-drift check refuses a trade whose price has moved more than 15% of its stop since the bar
// close -- breakouts move fast, so the wait alone could cost the trade. Each check is a cheap in-memory
// look (barToEvaluate returns null unless a new bar closed), and lastEvaluated stops any repeat.
const CHECK_INTERVAL_MS = 5_000;

const globalKey = Symbol.for("forex-ai.breakoutEngine");
type State = { started: boolean; lastEvaluated: Map<string, number> };
type GlobalWithState = typeof globalThis & { [globalKey]?: State };
const g = globalThis as GlobalWithState;
const state: State = g[globalKey] ?? (g[globalKey] = { started: false, lastEvaluated: new Map() });

/** Pure. The signal id, the same however often a bar is re-evaluated, so positionStore's
 * hasExecuted() guard holds. London trades once per pair, direction and UTC day, as tested;
 * on 2026-11-10 a random id let GBP/USD short three times: a bar frozen by a broker
 * disconnect fired at 09:15, the corrected data fired again at 09:45, and a deploy restart
 * re-evaluated that 09:45 bar at 09:48. */
export function breakoutSignalId(source: BreakoutStrategy["source"], pair: Pair, direction: "long" | "short", barTime: number): string {
  const when = source === "breakout_4h" ? String(barTime) : new Date(barTime).toISOString().slice(0, 10);
  return `${BREAKOUT_SIGNAL_ID_PREFIX}${source}-${pair.replace("/", "")}-${direction}-${when}`;
}

/** Pure. The newest closed bar's open time, when it closed within `maxLatenessMs` and hasn't
 * been evaluated yet; otherwise null. */
export function barToEvaluate(barTimes: number[], lastEvaluated: number | undefined, now: number, barMs: number, maxLatenessMs: number): number | null {
  const closed = barTimes.filter((t) => t + barMs <= now);
  const latest = closed[closed.length - 1];
  if (latest === undefined || (lastEvaluated !== undefined && latest <= lastEvaluated)) return null;
  return now - (latest + barMs) <= maxLatenessMs ? latest : null;
}

/** Pure. The newest closed bar's open time when it closed MORE than `maxLatenessMs` ago, has not
 * been evaluated, and is still recent enough (`reportWindowMs`) to be worth telling the operator
 * about -- the bar `barToEvaluate` refuses. Slow data (a broker disconnect, a rate-limited
 * REST poll) used to make a breakout bar vanish silently; this is how it gets reported. */
export function lateBarToReport(barTimes: number[], lastEvaluated: number | undefined, now: number, barMs: number, maxLatenessMs: number, reportWindowMs: number): number | null {
  const closed = barTimes.filter((t) => t + barMs <= now);
  const latest = closed[closed.length - 1];
  if (latest === undefined || (lastEvaluated !== undefined && latest <= lastEvaluated)) return null;
  const lateness = now - (latest + barMs);
  return lateness > maxLatenessMs && lateness <= reportWindowMs ? latest : null;
}

/** Longest a late bar is still worth an alert; older than this is a restart re-reading history. */
const LATE_REPORT_WINDOW_MS = 60 * 60_000;

/** A strategy's evaluation: a London breakout against the daily trend is dropped when that filter is on
 * (londonTrend.ts), and its stop is widened (and
 * target re-based) when the operator turned the wider stop on (londonStop.ts). Tokyo and the 4h
 * breakout are never touched. The log, the trade and the missed-breakout alert all see the same levels. */
function evaluateStrategy(strategy: BreakoutStrategy, candles: Candle[], pair: Pair): SignalEvaluation {
  let evaluation = strategy.evaluate(candles, pair, strategy.timeframe);
  if (strategy.source !== "london_breakout" || evaluation.status !== "signal") return evaluation;
  if (isLondonTrendFilterOn()) {
    const barCloseTime = candles[candles.length - 1].time + TIMEFRAME_MS[strategy.timeframe];
    evaluation = applyDailyTrendFilter(evaluation, candleStore.get(pair, "1d"), barCloseTime);
    if (evaluation.status !== "signal") return evaluation;
  }
  const multiple = loadExecutionConfig("live").londonStopMultiple;
  return multiple > 1 ? { ...evaluation, signal: applyLondonStop(evaluation.signal, multiple) } : evaluation;
}

/** A breakout bar that reached us too late to trade at its backtested price: still evaluated, so a
 * real breakout is reported (log + push, with the levels) instead of silently disappearing.
 * Never publishes a signal -- entering minutes late is a different trade than the one tested. */
function reportMissedBreakout(strategy: BreakoutStrategy, pair: Pair, series: Candle[], key: string, now: number): void {
  const barMs = TIMEFRAME_MS[strategy.timeframe];
  const lateBar = lateBarToReport(series.map((c) => c.time), state.lastEvaluated.get(key), now, barMs, strategy.maxLatenessMs, LATE_REPORT_WINDOW_MS);
  if (lateBar === null) return;
  state.lastEvaluated.set(key, lateBar);
  const evaluation = evaluateStrategy(strategy, series.filter((c) => c.time <= lateBar), pair);
  if (evaluation.status !== "signal") return;
  const id = breakoutSignalId(strategy.source, pair, evaluation.signal.direction, lateBar);
  // Already traded (e.g. a restart re-reading a bar the engine did act on): nothing was missed.
  if (positionStore.hasExecuted(id, "live") || positionStore.hasExecuted(id, "demo")) return;
  const minutesLate = Math.round((now - (lateBar + barMs)) / 60_000);
  const { direction, entry, stopLoss, takeProfit } = evaluation.signal;
  console.error(`[breakout] MISSED ${strategy.source} ${pair} ${direction}: bar closed ${minutesLate} min ago (data arrived late), not traded`);
  void sendNotification({
    category: "signal_blocked",
    title: `JUDE AI — Missed ${pair} breakout (data was late)`,
    body: `A ${direction} ${strategy.source.replace("_", " ")} broke out on ${pair}, but the price data reached the engine ${minutesLate} min late, so it was NOT auto-traded. Bar close ${entry}, stop ${stopLoss}, target ${takeProfit}. Check the live price before placing it manually.`,
    data: { signalId: id, pair },
  });
}

function checkOnce(now: number): void {
  for (const strategy of STRATEGIES) {
    if (!isEngineOn(strategy.source)) continue;
    const barMs = TIMEFRAME_MS[strategy.timeframe];
    for (const pair of PAIRS) {
      const key = `${strategy.source}|${pair}`;
      const series = candleStore.get(pair, strategy.timeframe);
      const barTime = barToEvaluate(
        series.map((c) => c.time),
        state.lastEvaluated.get(key),
        now,
        barMs,
        strategy.maxLatenessMs
      );
      if (barTime === null) {
        reportMissedBreakout(strategy, pair, series, key, now);
        continue;
      }
      state.lastEvaluated.set(key, barTime);
      const evaluation = evaluateStrategy(strategy, series.filter((c) => c.time <= barTime), pair);
      void logEvaluation(pair, strategy.timeframe, strategy.source, evaluation, now);
      if (evaluation.status === "signal") {
        const id = breakoutSignalId(strategy.source, pair, evaluation.signal.direction, barTime);
        const signal = { ...evaluation.signal, id, source: strategy.source, createdAt: now, barClosedAt: barTime + barMs };
        console.log(`[breakout] ${strategy.source} ${pair} ${signal.direction} at ${signal.entry} (stop ${signal.stopLoss}, target ${signal.takeProfit})`);
        publishSignal(signal);
      }
    }
  }
}

export function startBreakoutEngine(): void {
  if (state.started) return;
  state.started = true;
  setInterval(() => {
    try {
      checkOnce(Date.now());
    } catch (error) {
      console.error("[breakout] check failed:", error);
    }
  }, CHECK_INTERVAL_MS);
}
