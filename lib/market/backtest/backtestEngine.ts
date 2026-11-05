import type { Candle, ExecutedTrade, MarketRegime, Pair, Signal, SignalEvaluation, SymbolSpec, Timeframe } from "../types";
import { evaluateSignalDualDirection } from "../signalEngine";
import { TIMEFRAME_MS } from "../timeframes";
import { detectMarketRegime } from "../marketRegime";
import { calculateAdx } from "../indicators/adx";
import { calculateAtr } from "../indicators/atr";
import { evaluatePositionForManagement, type PositionManagementConfig, type PositionManagementState } from "../positionManager";
import { computeHistoricalUsdStrength } from "../currencyStrength";
import { checkHistoricalNews, type EconomicEvent } from "../newsFilter";
import { limitEntryApplies, STALE_PRICE_FRACTION_OF_STOP } from "../riskManager";

export interface OutcomeSim {
  exitPrice: number;
  exitTime: number;
  /** "invalidation" is never produced by simulateOutcome/simulateRealisticOutcome
   * themselves -- only by backtestInvalidation.ts's post-processing pass, which
   * truncates an earlier signal's natural outcome when a later opposite-direction
   * signal fires first (mirroring live's positionInvalidation.ts). Reuses the same
   * value live journal entries already use for this (see tradeJournal.ts's
   * JournalCloseReason), so no downstream consumer needs a new case. */
  reason: "take_profit" | "stop_loss" | "still_open_at_end" | "invalidation";
  /** -1 on stop_loss, the real R-multiple on take_profit, 0 on still_open_at_end (the
   * window ran out before either was touched -- expected near the end of any requested
   * range, not an error). When a partial close applied (see RealisticSimConfig's own
   * partialCloseFraction), this is the SIZE-WEIGHTED BLEND of the locked-in TP1 leg and
   * the remainder leg's own eventual outcome, not either one alone -- `reason`/
   * `exitPrice`/`exitTime` describe the remainder leg specifically (the point the
   * position was fully closed), since a single JournalEntry has no second exit to
   * record the TP1 leg's own close separately. */
  rMultiple: number;
  /** Informational only -- take_profit2 is never actually sent to the broker as a real
   * order (see executionEngine.ts's placeMarketOrder call), so it never drives
   * rMultiple/reason, only this secondary flag. */
  tp2Reached: boolean;
}

export interface BacktestBarResult {
  barTime: number;
  evaluation: SignalEvaluation;
  outcome: OutcomeSim | null;
  /** Computed the same way metaApiConnection.ts's live path does (detectMarketRegime
   * over the same closed-candle series, with the same deterministic newsStatus override
   * evaluateSignal itself gets here) -- real, not fabricated, kept alongside each bar so
   * backtestStats.ts can build a genuine SignalContext for every fired signal, exactly
   * like the live journal does. */
  regime: MarketRegime;
}

/**
 * Scans candles after a fired signal for whichever of stop-loss or take-profit-1 is
 * touched first. Same-candle ambiguity (a single bar's range crosses both) is resolved
 * pessimistically -- stop-loss wins -- since OHLC alone can't reveal real intrabar
 * order, and assuming the worse outcome is the honest default, not the optimistic one.
 */
export function simulateOutcome(signal: Signal, future: Candle[]): OutcomeSim {
  const isLong = signal.direction === "long";
  const risk = Math.abs(signal.entry - signal.stopLoss);

  for (const candle of future) {
    const hitSl = isLong ? candle.low <= signal.stopLoss : candle.high >= signal.stopLoss;
    const hitTp1 = isLong ? candle.high >= signal.takeProfit : candle.low <= signal.takeProfit;

    if (hitSl) {
      return { exitPrice: signal.stopLoss, exitTime: candle.time, reason: "stop_loss", rMultiple: -1, tp2Reached: false };
    }
    if (hitTp1) {
      const hitTp2 = isLong ? candle.high >= signal.takeProfit2 : candle.low <= signal.takeProfit2;
      const rMultiple = risk > 0 ? Math.abs(signal.takeProfit - signal.entry) / risk : 0;
      return { exitPrice: signal.takeProfit, exitTime: candle.time, reason: "take_profit", rMultiple, tp2Reached: hitTp2 };
    }
  }

  const last = future[future.length - 1];
  return {
    exitPrice: last?.close ?? signal.entry,
    exitTime: last?.time ?? signal.createdAt,
    reason: "still_open_at_end",
    rMultiple: 0,
    tp2Reached: false,
  };
}

export interface RealisticSimConfig {
  /** Sourced from loadExecutionConfig("live") by the caller, so a realistic run reflects
   * the account's actual configured break-even/trailing/partial-close triggers, not
   * invented defaults. */
  positionManagement: PositionManagementConfig;
  /** Fraction of the position closed at TP1 when positionManagement.partialCloseEnabled
   * is true -- same meaning as executionConfig.ts's own partialCloseFraction (a sibling
   * field there too, not part of PositionManagementConfig, for the same reason: the
   * trigger decision only needs to know partial close is enabled at all, the fraction
   * itself is only needed once it actually fires). Ignored when partialCloseEnabled is
   * false. */
  partialCloseFraction: number;
  /** Fraction of the signal's own stop distance, same convention as
   * executionConfig.ts's maxSpreadFractionOfStop -- worsens the effective entry price
   * (a market buy fills at ask, sell at bid), the one cost simulateOutcome ignores
   * entirely today. Used as the fallback whenever a real spread reading/spec isn't
   * available (see specs below). */
  spreadFractionOfStop: number;
  /** Real per-pair symbol specs (see historyLoader.ts's loadSymbolSpecs), needed here
   * for their own real broker `point` size -- the only reliable way to convert a fired
   * candle's real spread-in-points reading (see Candle.spread) into a price delta. A
   * broker's own point convention isn't reliably derivable from decimals(pair) (that
   * was tried and produced garbage R-multiples on some pairs -- see this feature's own
   * fix), so this must come from the account's real spec, never guessed. */
  specs?: Map<Pair, SymbolSpec>;
}

/**
 * Like simulateOutcome, but simulates break-even, trailing-stop, and partial-close
 * position management (see executionConfig.ts) plus spread cost -- kept as a separate
 * function rather than a flag on simulateOutcome so the idealized path stays
 * byte-identical for callers that don't opt in.
 *
 * Live delegates actual tick-by-tick trailing to the broker once armed (MetaApi's own
 * server-side trailing) -- this has to simulate that manually: once armed, track a
 * running high/low-water-mark each candle and only ratchet the stop tighter, standard
 * trailing-stop semantics (a trailing stop never loosens).
 *
 * When partial close is enabled and TP1 fires, this doesn't return immediately -- it
 * locks in that leg's R-multiple, moves the remainder's stop to break-even (mirroring
 * positionManager.ts's real runAccountCycle exactly), and keeps simulating the
 * remainder onward. The final return blends both legs, size-weighted by
 * config.partialCloseFraction -- see finish() below.
 *
 * Same pessimistic tie-break philosophy as simulateOutcome: within a single candle, a
 * stop/target hit is always checked BEFORE that candle's own management action is
 * applied -- a management action born from this candle's own close price never
 * retroactively "rescues" a stop this same candle also hit, since OHLC alone can't
 * reveal real intrabar order.
 */
export function simulateRealisticOutcome(
  signal: Signal,
  future: Candle[],
  config: RealisticSimConfig,
  /** The firing candle's own broker-reported spread, in points (see historyLoader.ts's
   * Candle.spread) -- when present and positive, AND a real symbol spec (config.specs)
   * is available for this pair to convert it with, used instead of the fixed
   * spreadFractionOfStop estimate. Falls back to the estimate whenever either is
   * missing (older cached history fetched before spread-plumbing existed, a broker that
   * genuinely reports 0 on that candle, or a pair whose spec fetch failed) -- never
   * fabricated as a real reading either way. */
  realSpreadPoints?: number
): OutcomeSim {
  const isLong = signal.direction === "long";
  const stopDistance = Math.abs(signal.entry - signal.stopLoss);

  const spreadCost = spreadCostFor(signal, config, realSpreadPoints);
  const effectiveEntry = isLong ? signal.entry + spreadCost : signal.entry - spreadCost;

  const pseudoTrade: ExecutedTrade = {
    id: signal.id,
    signalId: signal.id,
    account: "live",
    pair: signal.pair,
    timeframe: signal.timeframe,
    direction: signal.direction,
    requestedLots: 0,
    requestedEntry: effectiveEntry,
    stopLoss: signal.stopLoss,
    takeProfit: signal.takeProfit,
    takeProfit2: signal.takeProfit2,
    status: "filled",
    riskPct: 0,
    attemptedAt: signal.createdAt,
  };

  const managementState: PositionManagementState = { breakEvenApplied: false, trailingArmed: false, partialCloseApplied: false };
  let effectiveStop = signal.stopLoss;
  let trailingDistance = 0;
  let trailingWaterMark: number | null = null;

  // Set once the partial-close leg fires (TP1 reached while partialCloseEnabled) -- the
  // R-multiple already locked in for that fraction of the position, blended with the
  // remainder's own eventual outcome at the very end via finish() below. Stays null the
  // entire simulation when partial close never applies (disabled, or TP1 never reached
  // at all), in which case finish() is a no-op and every return below is byte-identical
  // to before this feature existed.
  let partialCloseLegR: number | null = null;
  // TP2 is purely informational (see OutcomeSim.tp2Reached's own doc comment) -- tracked
  // across the whole simulation, including the partial-close leg's own candle, rather
  // than only whichever leg happens to return last, so a TP2 touch during the TP1 leg
  // isn't silently lost from the blended result.
  let anyTp2Reached = false;

  const finish = (remainder: OutcomeSim): OutcomeSim => {
    if (partialCloseLegR === null) return remainder;
    const fraction = config.partialCloseFraction;
    const blendedR = fraction * partialCloseLegR + (1 - fraction) * remainder.rMultiple;
    return { ...remainder, rMultiple: blendedR, tp2Reached: remainder.tp2Reached || anyTp2Reached };
  };

  for (const candle of future) {
    const hitSl = isLong ? candle.low <= effectiveStop : candle.high >= effectiveStop;
    const hitTp1 = isLong ? candle.high >= signal.takeProfit : candle.low <= signal.takeProfit;

    if (hitSl) {
      const rMultiple = stopDistance > 0 ? ((isLong ? effectiveStop - effectiveEntry : effectiveEntry - effectiveStop) / stopDistance) : 0;
      return finish({ exitPrice: effectiveStop, exitTime: candle.time, reason: "stop_loss", rMultiple, tp2Reached: false });
    }
    if (hitTp1) {
      const hitTp2 = isLong ? candle.high >= signal.takeProfit2 : candle.low <= signal.takeProfit2;
      anyTp2Reached = anyTp2Reached || hitTp2;
      const rMultiple = stopDistance > 0 ? Math.abs(signal.takeProfit - effectiveEntry) / stopDistance : 0;

      // Partial close: checked ahead of the ordinary full-exit return below, same
      // precedence as live's own evaluatePositionForManagement (the partial_close
      // action is checked first, "ahead of even the trailingArmed early-return" --
      // see that function's own doc comment). Locks in this leg's R, moves the
      // remainder's stop to break-even (matching live's own newStopLoss:
      // trade.requestedEntry, unconditionally -- even if trailing had already
      // ratcheted a better stop, exactly mirroring live's real behavior rather than
      // "fixing" it here), and keeps simulating the remainder from the NEXT candle
      // onward. Never re-checks THIS candle's own low/high against the new stop --
      // same "OHLC alone can't reveal real intrabar order" posture as the rest of
      // this function, and mirrors live's own two separate broker calls (the partial
      // close and the break-even modify), which can't instantly re-fill the
      // remainder at this same TP1 touch either.
      if (config.positionManagement.partialCloseEnabled && !managementState.partialCloseApplied) {
        partialCloseLegR = rMultiple;
        managementState.partialCloseApplied = true;
        managementState.breakEvenApplied = true;
        effectiveStop = effectiveEntry;
        continue;
      }

      return finish({ exitPrice: signal.takeProfit, exitTime: candle.time, reason: "take_profit", rMultiple, tp2Reached: hitTp2 });
    }

    // Neither touched this candle -- ratchet an already-armed trailing stop off this
    // candle's own high/low extreme (the most favorable price actually reached),
    // then check for a fresh break-even/arm-trailing action off its close.
    if (managementState.trailingArmed) {
      const extreme = isLong ? candle.high : candle.low;
      trailingWaterMark = isLong ? Math.max(trailingWaterMark ?? extreme, extreme) : Math.min(trailingWaterMark ?? extreme, extreme);
      const candidate = isLong ? trailingWaterMark - trailingDistance : trailingWaterMark + trailingDistance;
      effectiveStop = isLong ? Math.max(effectiveStop, candidate) : Math.min(effectiveStop, candidate);
    } else {
      const action = evaluatePositionForManagement(pseudoTrade, candle.close, config.positionManagement, managementState);
      if (action.type === "break_even") {
        effectiveStop = action.newStopLoss;
        managementState.breakEvenApplied = true;
      } else if (action.type === "arm_trailing") {
        managementState.trailingArmed = true;
        trailingDistance = action.distance;
        trailingWaterMark = candle.close;
        effectiveStop = isLong ? Math.max(effectiveStop, candle.close - trailingDistance) : Math.min(effectiveStop, candle.close + trailingDistance);
      }
    }
  }

  const last = future[future.length - 1];
  return finish({
    exitPrice: last?.close ?? effectiveEntry,
    exitTime: last?.time ?? signal.createdAt,
    reason: "still_open_at_end",
    rMultiple: 0,
    tp2Reached: false,
  });
}

/** A higher-timeframe candle only counts as "closed and knowable" once its own bar
 * duration has elapsed past its open time (`candle.time` is open time, see types.ts) --
 * the explicit no-lookahead guarantee. Live streaming can only ever see HTF candles
 * that have actually closed by construction; replay holds full future history in
 * memory, so this constraint has to be enforced explicitly here instead. */
function closedAsOf(series: Candle[], cutoffMs: number, tf: Timeframe): Candle[] {
  const durationMs = TIMEFRAME_MS[tf];
  let end = series.length;
  while (end > 0 && series[end - 1].time + durationMs > cutoffMs) end--;
  return series.slice(0, end);
}

export interface RunBacktestInput {
  pair: Pair;
  timeframe: Timeframe;
  /** Oldest-first, includes lead-in history before windowStart -- see
   * historyLoader.ts's lead-in buffers. Lead-in bars are context-only, never
   * individually scored (see startIndex below). */
  primary: Candle[];
  h1: Candle[];
  h4: Candle[];
  d1: Candle[];
  windowStart: number;
  windowEnd: number;
  /** When set, every fired signal's outcome is simulated via simulateRealisticOutcome
   * (break-even/trailing/spread) instead of simulateOutcome's idealized fixed SL-vs-TP1.
   * Omitted entirely (not just a boolean) keeps the idealized path's call site
   * byte-identical to before this feature existed. */
  realistic?: RealisticSimConfig;
  /** Real historical closes for the 5 majors currency-strength tracks (see
   * currencyStrength.ts's TRACKED_CURRENCIES), keyed by pair -- when supplied, each
   * bar's usdStrength override is computed for real via computeHistoricalUsdStrength
   * instead of the hardcoded "unavailable". Omitted entirely keeps prior behavior
   * (Signer B's currency-strength vote reads as unavailable, same as before this
   * feature existed). */
  currencyStrengthCloses?: Partial<Record<Pair, Candle[]>>;
  /** Real historical high-impact economic events for the whole backtest window (see
   * newsFilter.ts's fetchHistoricalEconomicEvents -- the same paid FMP subscription
   * that powers the live news_blackout gate) -- when supplied, each bar's newsStatus
   * override is computed for real via checkHistoricalNews instead of the hardcoded
   * "clear". Omitted entirely (no FMP_API_KEY configured) keeps prior behavior exactly
   * -- every bar reads "clear", same as before this feature existed. */
  historicalNewsEvents?: EconomicEvent[];
  onBar?: (done: number, total: number) => void;
  /** Defaults to SMC's own evaluateSignalDualDirection -- overridable so other engines
   * (e.g. rangeEngine.ts's mean-reversion evaluator, via its own evaluateSignal-shaped
   * adapter) can reuse this exact same window-walking/outcome-simulation scaffolding
   * instead of forking it. */
  evaluate?: typeof evaluateSignalDualDirection;
  /** How a fired signal is entered (2026-11-03: live SMC kept dying on stale_price while this
   * backtest filled every signal at its entry). "assume_fill" (default) is that original
   * behaviour; "live_drift" drops what the live drift check refuses at the bar close;
   * "limit" does too, except a signal whose price ran away from its entry becomes a limit
   * order that fills only if price returns to the entry within `limitBars` bars. */
  entryModel?: EntryModel;
  limitBars?: number;
  /** "market_close" only: the take profit as a multiple of the re-measured stop distance. */
  marketCloseRewardRisk?: number;
  /** Realistic runs only: skip a trade whose spread cost is more than this fraction of its
   * stop distance, the same idea as live's maxSpreadFractionOfStop. Unset never skips. */
  maxSpreadFractionOfStop?: number;
  /** Realistic runs only: close a trade still open at the first bar opening at or after this
   * UTC hour (on its entry day, else the next day), at that bar's close. */
  exitAtUtcHour?: number;
}

/** Pure. How many bars from `start` a trade may run before the exitAtUtcHour cut-off. */
export function barsUntilUtcHour(primary: Candle[], start: number, hour: number): number {
  for (let j = start; j < primary.length; j++) {
    if (new Date(primary[j].time).getUTCHours() === hour && j > start) return j - start;
  }
  return primary.length - start;
}

/** Pure. The spread cost simulateRealisticOutcome charges this signal: the candle's real
 * spread when it and the pair's point size are known, else the configured estimate. */
export function spreadCostFor(signal: Pick<Signal, "pair" | "entry" | "stopLoss">, config: RealisticSimConfig, spreadPoints: number | undefined): number {
  const point = config.specs?.get(signal.pair)?.point;
  return spreadPoints && spreadPoints > 0 && point ? spreadPoints * point : config.spreadFractionOfStop * Math.abs(signal.entry - signal.stopLoss);
}

/** "market_close" (2026-11-03) enters at the signal bar's close, the price a live market order
 * really gets, keeping the signal's stop and setting the target at `marketCloseRewardRisk`
 * times the new stop distance -- an honest test of the setup without a zone fill. */
export type EntryModel = "assume_fill" | "live_drift" | "limit" | "market_close";

/** Pure. The signal re-based to a market entry at `close`, or null when the close is already
 * at or past the stop (nothing left to trade). */
export function marketCloseSignal<S extends Pick<Signal, "direction" | "entry" | "stopLoss" | "takeProfit" | "takeProfit2">>(
  signal: S,
  close: number,
  rewardRisk: number
): S | null {
  const risk = signal.direction === "long" ? close - signal.stopLoss : signal.stopLoss - close;
  if (!(risk > 0)) return null;
  const target = signal.direction === "long" ? close + rewardRisk * risk : close - rewardRisk * risk;
  return { ...signal, entry: close, takeProfit: target, takeProfit2: target };
}

/**
 * Pure. Where a fired signal's backtested trade starts, or null when it never enters.
 * Mirrors executionEngine.ts: within STALE_PRICE_FRACTION_OF_STOP of the entry at the bar
 * close fills straight away; beyond it, only a price that has moved past the entry in the
 * trade's favour of a limit (above a long's entry, below a short's) can wait for a return.
 */
export function entryStartIndex(
  signal: Pick<Signal, "direction" | "entry" | "stopLoss">,
  primary: Candle[],
  signalIndex: number,
  model: EntryModel,
  limitBars: number
): number | null {
  if (model === "assume_fill" || model === "market_close") return signalIndex + 1;
  const close = primary[signalIndex].close;
  const tolerance = STALE_PRICE_FRACTION_OF_STOP * Math.abs(signal.entry - signal.stopLoss);
  if (Math.abs(close - signal.entry) <= tolerance) return signalIndex + 1;
  if (model === "live_drift" || !limitEntryApplies(signal.direction, signal.entry, close)) return null;
  for (let j = signalIndex + 1; j <= Math.min(signalIndex + limitBars, primary.length - 1); j++) {
    const bar = primary[j];
    if (signal.direction === "long" ? bar.low <= signal.entry : bar.high >= signal.entry) return j;
  }
  return null;
}

/**
 * Walks `primary` bar by bar across the requested window, replaying
 * evaluateSignalDualDirection exactly as metaApiConnection.ts's live per-candle
 * pipeline does -- same function, same gates, same scoring (see that function's own
 * doc comment for why live moved off single-direction evaluateSignal on 2026-09-06:
 * a rejected counter-trend candidate used to mean a real same-data opposite-direction
 * setup was never even checked). usdStrength/newsStatus (see evaluateSignal's own doc
 * comment) are computed for real from historical data when
 * currencyStrengthCloses/historicalNewsEvents are supplied, or fall back to the same
 * deterministic "unavailable"/"clear" defaults as before either existed when they
 * aren't (no live connection or subscription configured to source them from). On a
 * fired signal, forward-scans the bars after it via simulateOutcome.
 */
export function runBacktest(input: RunBacktestInput): BacktestBarResult[] {
  const { pair, timeframe, primary, h1, h4, d1, windowStart, windowEnd } = input;
  const evaluate = input.evaluate ?? evaluateSignalDualDirection;
  const results: BacktestBarResult[] = [];

  const startIndex = primary.findIndex((c) => c.time >= windowStart);
  if (startIndex === -1) return results;

  let endIndex = primary.length - 1;
  while (endIndex >= startIndex && primary[endIndex].time > windowEnd) endIndex--;
  if (endIndex < startIndex) return results;

  const total = endIndex - startIndex + 1;
  let done = 0;

  // Iterates the real fetched candle array directly, not a synthesized fixed-interval
  // clock -- this is what already makes weekend gaps a non-issue for every forex pair
  // (no candle exists for Saturday, so none gets evaluated), and is exactly why stocks
  // (NFLX/MSFT/SPCX, open only ~10-16h/day, 5 days/week) need no special gap-handling
  // here either: the broker simply never produced a candle for their closed hours in
  // the first place. See symbols.ts's isStock() doc comment for the live-side half of
  // this same reasoning.
  for (let i = startIndex; i <= endIndex; i++) {
    const bar = primary[i];
    const barCloseTime = bar.time + TIMEFRAME_MS[timeframe];
    const priorSeries = primary.slice(0, i + 1);
    const higherTimeframes = {
      h1: closedAsOf(h1, barCloseTime, "1h"),
      h4: closedAsOf(h4, barCloseTime, "4h"),
      d1: closedAsOf(d1, barCloseTime, "1d"),
    };

    const usdStrength = input.currencyStrengthCloses
      ? computeHistoricalUsdStrength(input.currencyStrengthCloses, barCloseTime)
      : ({ status: "unavailable" } as const);
    const newsStatus = input.historicalNewsEvents
      ? checkHistoricalNews(input.historicalNewsEvents, pair, barCloseTime)
      : ({ status: "clear" } as const);

    const evaluation = evaluate(priorSeries, pair, timeframe, higherTimeframes, { usdStrength, newsStatus });
    const regime = detectMarketRegime(priorSeries, calculateAdx(priorSeries), calculateAtr(priorSeries), newsStatus);

    // A fill bar is included in its own outcome scan, so a bar that touches the entry and
    // the stop counts as a loss -- the same pessimistic same-bar rule as simulateOutcome.
    const start =
      evaluation.status === "signal" ? entryStartIndex(evaluation.signal, primary, i, input.entryModel ?? "assume_fill", input.limitBars ?? 2) : null;
    const rebased =
      evaluation.status === "signal" && input.entryModel === "market_close"
        ? marketCloseSignal(evaluation.signal, bar.close, input.marketCloseRewardRisk ?? 1.5)
        : null;
    const candidate = rebased ?? (evaluation.status === "signal" ? evaluation.signal : null);
    const spreadTooWide =
      candidate !== null &&
      input.realistic !== undefined &&
      input.maxSpreadFractionOfStop !== undefined &&
      spreadCostFor(candidate, input.realistic, bar.spread) > input.maxSpreadFractionOfStop * Math.abs(candidate.entry - candidate.stopLoss);
    const entered: SignalEvaluation =
      evaluation.status === "signal" && (spreadTooWide || start === null || (input.entryModel === "market_close" && rebased === null))
        ? { status: "no_trade", reason: { code: "no_setup" } }
        : rebased
          ? { status: "signal", signal: rebased }
          : evaluation;
    let outcome =
      entered.status === "signal" && start !== null
        ? input.realistic
          ? simulateRealisticOutcome(
              entered.signal,
              input.exitAtUtcHour === undefined ? primary.slice(start) : primary.slice(start, start + barsUntilUtcHour(primary, start, input.exitAtUtcHour)),
              input.realistic,
              bar.spread
            )
          : simulateOutcome(entered.signal, primary.slice(start))
        : null;
    // A trade cut off by exitAtUtcHour closes at that last bar's close, spread charged; filed
    // as "invalidation", the existing early-exit reason, since it is neither stop nor target.
    if (outcome && outcome.reason === "still_open_at_end" && input.exitAtUtcHour !== undefined && input.realistic && entered.status === "signal" && start !== null) {
      const cutoff = Math.min(start + barsUntilUtcHour(primary, start, input.exitAtUtcHour), primary.length) - 1;
      if (cutoff < primary.length - 1) {
        const s = entered.signal;
        const sign = s.direction === "long" ? 1 : -1;
        const effectiveEntry = s.entry + sign * spreadCostFor(s, input.realistic, bar.spread);
        const exitPrice = primary[cutoff].close;
        outcome = { ...outcome, exitPrice, exitTime: primary[cutoff].time, reason: "invalidation", rMultiple: (sign * (exitPrice - effectiveEntry)) / Math.abs(s.entry - s.stopLoss) };
      }
    }
    results.push({ barTime: bar.time, evaluation: entered, outcome, regime });

    done++;
    input.onBar?.(done, total);
  }

  return results;
}
