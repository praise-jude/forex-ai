import { TIMEFRAME_MS } from "./timeframes";
import type { Candle, Timeframe } from "./types";

// No real 15m-1d tick moves a price more than this fraction from the forming bar's close
// in one step; anything beyond it (or zero/NaN) is a bad tick, never a market move.
const MAX_TICK_JUMP = 0.05;

// Up to 1h, bars start on the clock in every broker timezone. 4h and daily bars start at
// a broker-specific hour, so those wait for the broker's own candle to open the next bar.
const MAX_CLOCK_ALIGNED_BAR_MS = TIMEFRAME_MS["1h"];

export function isPlausibleTick(price: number, reference: number): boolean {
  return Number.isFinite(price) && price > 0 && reference > 0 && Math.abs(price - reference) / reference <= MAX_TICK_JUMP;
}

/**
 * The candle a live quote produces on a chart, or null when it changes nothing. Uses bid,
 * the side the broker's candles are built from. A quote past the last bar's close opens
 * the next bar on the clock: REDUCED_CANDLE_PAIRS get no 15m/30m stream, and without this
 * their charts froze until the next poll. Display only, never fed to candleStore, so the
 * signal engines still see only the broker's real candles, and the broker's next candle
 * for this time replaces it. A new bar opens at the previous close, which stays put across
 * repeated reads; its true open arrives with that broker candle.
 */
export function candleFromTick(last: Candle | undefined, timeframe: Timeframe, tick: { bid: number; time: number }): Candle | null {
  if (!last || tick.time < last.time) return null;
  // Real incident (2026-10-30, XAU/USD): during MetaApi's rate-limit trouble a tick arrived
  // with an empty/zero bid, which dragged the forming bar's low to 0 and blew the price
  // scale out to -1000..6000, squashing every real candle flat.
  if (!isPlausibleTick(tick.bid, last.close)) return null;

  const barMs = TIMEFRAME_MS[timeframe];
  if (tick.time < last.time + barMs) {
    return { ...last, close: tick.bid, high: Math.max(last.high, tick.bid), low: Math.min(last.low, tick.bid) };
  }
  if (barMs > MAX_CLOCK_ALIGNED_BAR_MS) return null;
  return {
    time: Math.floor(tick.time / barMs) * barMs,
    open: last.close,
    high: Math.max(last.close, tick.bid),
    low: Math.min(last.close, tick.bid),
    close: tick.bid,
    tickVolume: 0,
  };
}

/** `candles` with the latest quote applied, for clients that read candles by polling. */
export function withLiveTick(candles: Candle[], timeframe: Timeframe, tick: { bid: number; time: number } | undefined): Candle[] {
  const last = candles[candles.length - 1];
  const candle = tick ? candleFromTick(last, timeframe, tick) : null;
  if (!candle) return candles;
  return candle.time === last.time ? [...candles.slice(0, -1), candle] : [...candles, candle];
}
