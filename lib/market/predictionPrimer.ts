import { candleStore } from "./candleStore";
import { calculateAdx } from "./indicators/adx";
import { calculateAtr } from "./indicators/atr";
import { emaTrendDirection, emaTrendGapPct } from "./indicators/emaTrend";
import { detectMarketRegime } from "./marketRegime";
import { checkNews } from "./newsFilter";
import { predictionStore } from "./predictionStore";
import { evaluateRangeSignal } from "./rangeEngine";
import { evaluateSignalDualDirection } from "./signalEngine";
import { isEngineOn } from "./signalVisibility";
import { TIMEFRAME_MS } from "./timeframes";
import { evaluateTrendContinuation } from "./trendContinuationEngine";
import type { Candle, Pair, PredictionUpdate, SignalEvaluation, SignalSource, Timeframe } from "./types";

/**
 * Fills predictionStore from freshly-seeded history right after a (re)connect, so the
 * dashboard's per-engine "why is/isn't AutoPilot trading" read is back within seconds of a
 * restart instead of sitting on "evaluating…" until the next candle close -- up to 15
 * minutes on 15m, an hour on 1h. Confirmed operator complaint 2026-10-27, on a day with
 * ~10 restarts.
 *
 * DISPLAY ONLY, deliberately: this re-reads a bar that already closed BEFORE the restart,
 * which the previous process may already have evaluated and acted on. So it never publishes
 * a signal, never emits an SSE "prediction" event (that would re-trigger the voice
 * headline), never writes the evaluation log, and never stores an evaluation whose status
 * is "signal" -- that slot stays "evaluating…" rather than showing a signal that was never
 * offered for execution in this process. The next real candle close (ingestCandle)
 * overwrites everything here as normal. Slots that already have a live reading are left
 * alone.
 */
export function primePredictionsFromHistory(pairs: readonly Pair[], signalTimeframes: readonly Timeframe[], now: number = Date.now()): number {
  let primed = 0;
  for (const pair of pairs) {
    const higherTimeframes = { h1: candleStore.get(pair, "1h"), h4: candleStore.get(pair, "4h"), d1: candleStore.get(pair, "1d") };
    const trends = {
      d1: emaTrendDirection(higherTimeframes.d1),
      h4: emaTrendDirection(higherTimeframes.h4),
      h1: emaTrendDirection(higherTimeframes.h1),
      d1Gap: emaTrendGapPct(higherTimeframes.d1),
      h4Gap: emaTrendGapPct(higherTimeframes.h4),
      h1Gap: emaTrendGapPct(higherTimeframes.h1),
    };
    for (const timeframe of signalTimeframes) {
      const closed = closedSeries(candleStore.get(pair, timeframe), timeframe, now);
      if (closed.length === 0) continue;
      const lastClosed = closed[closed.length - 1];
      const regime = detectMarketRegime(closed, calculateAdx(closed), calculateAtr(closed), checkNews(pair, lastClosed.time));

      const store = (source: SignalSource, evaluation: SignalEvaluation): void => {
        if (evaluation.status === "signal") return;
        if (predictionStore.get(pair, timeframe, source)) return;
        const update: PredictionUpdate = { pair, timeframe, source, evaluation, time: now, regime, trends };
        predictionStore.set(pair, timeframe, update);
        primed++;
      };

      try {
        // Engines switched off (signalVisibility.ts's isEngineOn) aren't primed either.
        if (isEngineOn("smc")) store("smc", evaluateSignalDualDirection(closed, pair, timeframe, higherTimeframes));
        if (timeframe === "15m") {
          if (isEngineOn("mean_reversion")) store("mean_reversion", evaluateRangeSignal(closed, pair, timeframe));
          if (isEngineOn("trend_continuation")) store("trend_continuation", evaluateTrendContinuation(closed, pair, timeframe, higherTimeframes));
        }
      } catch (error) {
        console.error(`[predictionPrimer] failed to prime ${pair} ${timeframe} (continuing):`, error);
      }
    }
  }
  return primed;
}

/** Drops the still-forming bar, if the seeded series ends with one -- every engine must only
 * ever see closed bars, same as ingestCandle's own priorSeries. */
function closedSeries(series: Candle[], timeframe: Timeframe, now: number): Candle[] {
  const last = series[series.length - 1];
  if (last && last.time + TIMEFRAME_MS[timeframe] > now) return series.slice(0, -1);
  return series;
}
