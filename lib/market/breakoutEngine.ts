import { candleStore } from "./candleStore";
import { logEvaluation } from "./evaluationLog";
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

const CHECK_INTERVAL_MS = 60_000;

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
      if (barTime === null) continue;
      state.lastEvaluated.set(key, barTime);
      const evaluation = strategy.evaluate(
        series.filter((c) => c.time <= barTime),
        pair,
        strategy.timeframe
      );
      void logEvaluation(pair, strategy.timeframe, strategy.source, evaluation, now);
      if (evaluation.status === "signal") {
        const id = breakoutSignalId(strategy.source, pair, evaluation.signal.direction, barTime);
        const signal = { ...evaluation.signal, id, source: strategy.source, createdAt: now };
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
