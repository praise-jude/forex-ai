import { randomUUID } from "node:crypto";
import { calculateAtr } from "../indicators/atr";
import { calculateEma } from "../indicators/ema";
import { emaTrendDirection } from "../indicators/emaTrend";
import type { HigherTimeframeCandles } from "../signalEngine";
import type { Candle, Pair, Signal, SignalEvaluation, Timeframe } from "../types";

/**
 * Candidate strategies (operator request 2026-11-03), built for honest backtesting after SMC
 * and Trend failed it: entered at the bar close, plain stop and target, and stops wide
 * enough that the broker's spread stays small next to them. Each matches runBacktest's
 * `evaluate` signature. Backtest only for now -- nothing here is wired to live trading.
 */

/** Live breakout signals carry this id prefix, so positionManager.ts leaves them unmanaged. */
export const BREAKOUT_SIGNAL_ID_PREFIX = "breakout-";
/** Live Tokyo breakout signal ids (breakoutEngine.ts's breakoutSignalId), so London-only
 * read-outs (scorecard, check-in) can leave them out. */
export const TOKYO_SIGNAL_ID_PREFIX = `${BREAKOUT_SIGNAL_ID_PREFIX}tokyo_breakout-`;

/** Live 4h breakout signal ids (breakoutEngine.ts's breakoutSignalId), so London-only read-outs leave them out. */
export const BREAKOUT_4H_SIGNAL_ID_PREFIX = `${BREAKOUT_SIGNAL_ID_PREFIX}breakout_4h-`;

const NO_SETUP: SignalEvaluation = { status: "no_trade", reason: { code: "no_setup" } };
const ATR_PERIOD = 14;

function signal(pair: Pair, timeframe: Timeframe, direction: "long" | "short", entry: number, stopLoss: number, time: number, rewardRisk = 2): Signal {
  const risk = Math.abs(entry - stopLoss);
  const target = direction === "long" ? entry + rewardRisk * risk : entry - rewardRisk * risk;
  return {
    id: randomUUID(),
    // A placeholder source: the backtest never reads it, and a live engine gets its own.
    source: "trend_continuation",
    pair,
    direction,
    entry,
    stopLoss,
    takeProfit: target,
    takeProfit2: target,
    riskReward: rewardRisk,
    confidence: 80,
    directionScore: 80,
    entryScore: 80,
    adx: 0,
    rsi: 50,
    tier: "buy",
    confluences: [],
    session: "off-session",
    timeframe,
    createdAt: time,
    signerBDirection: "unavailable",
    signerBConfidence: 0,
    signerBEmaTrend: "unavailable",
    rsiDivergence: "unavailable",
    supertrendTrend: "unavailable",
    usdStrengthStatus: "unavailable",
    newsStatus: "clear",
  };
}

const utcHour = (ms: number) => new Date(ms).getUTCHours();
const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const LONDON_RANGE_END_HOUR_UTC = 7;
export const LONDON_TRADE_END_HOUR_UTC = 11;
/** The target that tested best live-style: 1.5x had the smallest 180-day drawdown (21R). */
export const LONDON_REWARD_RISK = 1.5;

/**
 * A. London breakout, on 15m candles. The Asian range is the high and low of the day's bars
 * opening 00:00-06:59 UTC. Between 07:00 and 10:59 UTC, the first close beyond the range
 * trades the break, with the stop on the far side of the range.
 */
export function evaluateLondonBreakout(candles: Candle[], pair: Pair, timeframe: Timeframe): SignalEvaluation {
  const last = candles[candles.length - 1];
  if (!last) return NO_SETUP;
  const hour = utcHour(last.time);
  if (hour < LONDON_RANGE_END_HOUR_UTC || hour >= LONDON_TRADE_END_HOUR_UTC) return NO_SETUP;

  const day = utcDay(last.time);
  const today = candles.filter((c) => utcDay(c.time) === day);
  const asian = today.filter((c) => utcHour(c.time) < LONDON_RANGE_END_HOUR_UTC);
  if (asian.length < 20) return NO_SETUP;
  const high = Math.max(...asian.map((c) => c.high));
  const low = Math.min(...asian.map((c) => c.low));

  const sessionSoFar = today.filter((c) => utcHour(c.time) >= LONDON_RANGE_END_HOUR_UTC && c.time < last.time);
  const brokeUp = sessionSoFar.some((c) => c.close > high);
  const brokeDown = sessionSoFar.some((c) => c.close < low);
  if (last.close > high && !brokeUp) return { status: "signal", signal: signal(pair, timeframe, "long", last.close, low, last.time, LONDON_REWARD_RISK) };
  if (last.close < low && !brokeDown) return { status: "signal", signal: signal(pair, timeframe, "short", last.close, high, last.time, LONDON_REWARD_RISK) };
  return NO_SETUP;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export const TOKYO_RANGE_START_HOUR_UTC = 22;
export const TOKYO_TRADE_END_HOUR_UTC = 4;

/**
 * Tokyo breakout, on 15m candles (operator request 2026-11-11: "London in the morning, Tokyo at
 * night"). The range is the high and low of the bars opening 22:00-23:59 UTC the evening
 * before; between 00:00 and 03:59 UTC on a weekday, the first close beyond it trades the break,
 * stop on the far side, target LONDON_REWARD_RISK. Backtest (2026-11-11, five pairs, flat
 * average spread): 90 days +17.0R, 180 days +19.3R, worst drawdown 21.5R -- but the older 90
 * days made only +2.3R and the range spans the 22:00 rollover's wide spreads, so it trades at
 * its own small risk (TOKYO_RISK_PER_TRADE_PCT).
 */
export function evaluateTokyoBreakout(candles: Candle[], pair: Pair, timeframe: Timeframe): SignalEvaluation {
  const last = candles[candles.length - 1];
  if (!last) return NO_SETUP;
  const weekday = new Date(last.time).getUTCDay();
  if (weekday === 0 || weekday === 6 || utcHour(last.time) >= TOKYO_TRADE_END_HOUR_UTC) return NO_SETUP;

  const dayStart = Math.floor(last.time / DAY_MS) * DAY_MS;
  const rangeStart = dayStart - (24 - TOKYO_RANGE_START_HOUR_UTC) * 60 * 60 * 1000;
  const range = candles.filter((c) => c.time >= rangeStart && c.time < dayStart);
  // At least 70% of the range's eight 15m bars, so a gap in the data doesn't make a fake range.
  if (range.length < 5) return NO_SETUP;
  const high = Math.max(...range.map((c) => c.high));
  const low = Math.min(...range.map((c) => c.low));

  const sessionSoFar = candles.filter((c) => c.time >= dayStart && c.time < last.time);
  const brokeUp = sessionSoFar.some((c) => c.close > high);
  const brokeDown = sessionSoFar.some((c) => c.close < low);
  if (last.close > high && !brokeUp) return { status: "signal", signal: signal(pair, timeframe, "long", last.close, low, last.time, LONDON_REWARD_RISK) };
  if (last.close < low && !brokeDown) return { status: "signal", signal: signal(pair, timeframe, "short", last.close, high, last.time, LONDON_REWARD_RISK) };
  return NO_SETUP;
}

/** New York's UTC offset in hours: -4 in US summer time (second Sunday of March to the first
 * Sunday of November, from 2am local), -5 otherwise. */
export function newYorkOffsetHours(ms: number): number {
  const year = new Date(ms).getUTCFullYear();
  const march1 = new Date(Date.UTC(year, 2, 1)).getUTCDay();
  const nov1 = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  const start = Date.UTC(year, 2, 1 + ((7 - march1) % 7) + 7, 7);
  const end = Date.UTC(year, 10, 1 + ((7 - nov1) % 7), 6);
  return ms >= start && ms < end ? -4 : -5;
}

const nyShifted = (ms: number) => ms + newYorkOffsetHours(ms) * 60 * 60 * 1000;
/** Minutes since New York midnight. */
const nyMinutes = (ms: number) => Math.floor((nyShifted(ms) % DAY_MS) / 60_000);
const nyDay = (ms: number) => Math.floor(nyShifted(ms) / DAY_MS);

/** A New York open breakout, in New York local minutes (backtest only, 2026-11-07): the range
 * is the high and low of the bars opening rangeStartMin..rangeEndMin, and the first close
 * beyond it before tradeEndMin trades the break, stop on the far side, as the London breakout. */
export interface NewYorkVariant {
  rangeStartMin: number;
  rangeEndMin: number;
  tradeEndMin: number;
  rewardRisk?: number;
}

export function newYorkBreakoutVariant(variant: NewYorkVariant) {
  const rewardRisk = variant.rewardRisk ?? LONDON_REWARD_RISK;
  // At least 70% of the range's 15m bars, so a gap in the data doesn't make a fake range.
  const minRangeBars = Math.floor(((variant.rangeEndMin - variant.rangeStartMin) / 15) * 0.7);
  return (candles: Candle[], pair: Pair, timeframe: Timeframe): SignalEvaluation => {
    const last = candles[candles.length - 1];
    if (!last) return NO_SETUP;
    const minute = nyMinutes(last.time);
    if (minute < variant.rangeEndMin || minute >= variant.tradeEndMin) return NO_SETUP;

    const day = nyDay(last.time);
    const today: Candle[] = [];
    for (let i = candles.length - 1; i >= 0 && candles[i].time > last.time - DAY_MS; i--) {
      if (nyDay(candles[i].time) === day) today.push(candles[i]);
    }
    const range = today.filter((c) => nyMinutes(c.time) >= variant.rangeStartMin && nyMinutes(c.time) < variant.rangeEndMin);
    if (range.length < Math.max(1, minRangeBars)) return NO_SETUP;
    const high = Math.max(...range.map((c) => c.high));
    const low = Math.min(...range.map((c) => c.low));

    const sessionSoFar = today.filter((c) => nyMinutes(c.time) >= variant.rangeEndMin && c.time < last.time);
    const brokeUp = sessionSoFar.some((c) => c.close > high);
    const brokeDown = sessionSoFar.some((c) => c.close < low);
    if (last.close > high && !brokeUp) return { status: "signal", signal: signal(pair, timeframe, "long", last.close, low, last.time, rewardRisk) };
    if (last.close < low && !brokeDown) return { status: "signal", signal: signal(pair, timeframe, "short", last.close, high, last.time, rewardRisk) };
    return NO_SETUP;
  };
}

/** Backtest-only variants of the London breakout, for the improvement tests (2026-11-05):
 * none is live until it beats the plain version in both the 90 and 180-day windows. */
export interface LondonVariant {
  /** Skip a range outside these fractions of the daily ATR(14). */
  rangeAtr?: { min: number; max: number };
  /** Only trade a break in the daily EMA trend's direction. */
  trendFilter?: boolean;
  /** Take half at 1x the stop and run the rest to 2x (set takeProfit/takeProfit2 that way). */
  twoTargets?: boolean;
  /** Put the stop this fraction of the way to the range's far side (0.5 = halfway), the
   * target staying LONDON_REWARD_RISK times the new, tighter stop (2026-11-08 test). */
  stopFraction?: number;
}

/** evaluateLondonBreakout with a LondonVariant's filters applied on top. */
export function londonBreakoutVariant(variant: LondonVariant) {
  return (candles: Candle[], pair: Pair, timeframe: Timeframe, higher: HigherTimeframeCandles): SignalEvaluation => {
    const evaluation = evaluateLondonBreakout(candles, pair, timeframe);
    if (evaluation.status !== "signal") return evaluation;
    const s = evaluation.signal;
    const range = Math.abs(s.entry - s.stopLoss);
    if (variant.rangeAtr) {
      const dailyAtr = calculateAtr(higher.d1, ATR_PERIOD)[higher.d1.length - 1];
      if (!(dailyAtr > 0) || range < variant.rangeAtr.min * dailyAtr || range > variant.rangeAtr.max * dailyAtr) return NO_SETUP;
    }
    if (variant.trendFilter) {
      const trend = emaTrendDirection(higher.d1);
      if ((s.direction === "long" && trend !== "bullish") || (s.direction === "short" && trend !== "bearish")) return NO_SETUP;
    }
    if (variant.stopFraction !== undefined) {
      const sign = s.direction === "long" ? 1 : -1;
      const risk = variant.stopFraction * range;
      const target = s.entry + sign * LONDON_REWARD_RISK * risk;
      return { status: "signal", signal: { ...s, stopLoss: s.entry - sign * risk, takeProfit: target, takeProfit2: target } };
    }
    if (variant.twoTargets) {
      const sign = s.direction === "long" ? 1 : -1;
      return { status: "signal", signal: { ...s, takeProfit: s.entry + sign * range, takeProfit2: s.entry + sign * 2 * range } };
    }
    return evaluation;
  };
}

export const BREAKOUT_LOOKBACK_BARS = 20;
export const BREAKOUT_STOP_ATR = 2;

/**
 * B. Trend breakout, on 4h candles: a close above the highest high (or below the lowest low)
 * of the previous BREAKOUT_LOOKBACK_BARS bars, the first bar to do so. Stop BREAKOUT_STOP_ATR
 * ATRs back from the close.
 */
export function evaluateBreakout4h(candles: Candle[], pair: Pair, timeframe: Timeframe): SignalEvaluation {
  const n = candles.length;
  if (n < BREAKOUT_LOOKBACK_BARS + ATR_PERIOD + 2) return NO_SETUP;
  const last = candles[n - 1];
  const prev = candles[n - 2];
  const window = candles.slice(n - 1 - BREAKOUT_LOOKBACK_BARS, n - 1);
  const prevWindow = candles.slice(n - 2 - BREAKOUT_LOOKBACK_BARS, n - 2);
  const atr = calculateAtr(candles, ATR_PERIOD)[n - 1];
  if (!(atr > 0)) return NO_SETUP;

  const high = Math.max(...window.map((c) => c.high));
  const low = Math.min(...window.map((c) => c.low));
  const prevHigh = Math.max(...prevWindow.map((c) => c.high));
  const prevLow = Math.min(...prevWindow.map((c) => c.low));
  if (last.close > high && prev.close <= prevHigh) {
    return { status: "signal", signal: signal(pair, timeframe, "long", last.close, last.close - BREAKOUT_STOP_ATR * atr, last.time) };
  }
  if (last.close < low && prev.close >= prevLow) {
    return { status: "signal", signal: signal(pair, timeframe, "short", last.close, last.close + BREAKOUT_STOP_ATR * atr, last.time) };
  }
  return NO_SETUP;
}

export const PULLBACK_EMA = 20;
export const PULLBACK_SWING_BARS = 3;
export const PULLBACK_STOP_BUFFER_ATR = 0.25;

/**
 * C. Pullback in a 4h trend, on 1h candles. With the 4h trend up (emaTrendDirection), the
 * previous bar dipped to the 1h EMA20 and this bar closed back above it as a green candle;
 * the stop goes below the last PULLBACK_SWING_BARS bars' low plus a small ATR buffer.
 * Mirrored for a downtrend.
 */
export function evaluatePullback1h(candles: Candle[], pair: Pair, timeframe: Timeframe, higher: HigherTimeframeCandles): SignalEvaluation {
  const n = candles.length;
  if (n < PULLBACK_EMA + ATR_PERIOD + 2) return NO_SETUP;
  const trend = emaTrendDirection(higher.h4);
  if (trend === "neutral") return NO_SETUP;
  const ema = calculateEma(candles.map((c) => c.close), PULLBACK_EMA);
  const atr = calculateAtr(candles, ATR_PERIOD)[n - 1];
  const last = candles[n - 1];
  const prev = candles[n - 2];
  if (!(atr > 0) || !Number.isFinite(ema[n - 1]) || !Number.isFinite(ema[n - 2])) return NO_SETUP;
  const recent = candles.slice(n - PULLBACK_SWING_BARS, n);

  if (trend === "bullish" && prev.low <= ema[n - 2] && last.close > ema[n - 1] && last.close > last.open) {
    const stop = Math.min(...recent.map((c) => c.low)) - PULLBACK_STOP_BUFFER_ATR * atr;
    return { status: "signal", signal: signal(pair, timeframe, "long", last.close, stop, last.time) };
  }
  if (trend === "bearish" && prev.high >= ema[n - 2] && last.close < ema[n - 1] && last.close < last.open) {
    const stop = Math.max(...recent.map((c) => c.high)) + PULLBACK_STOP_BUFFER_ATR * atr;
    return { status: "signal", signal: signal(pair, timeframe, "short", last.close, stop, last.time) };
  }
  return NO_SETUP;
}
