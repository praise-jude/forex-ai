import { LONDON_RANGE_END_HOUR_UTC, LONDON_REWARD_RISK, LONDON_TRADE_END_HOUR_UTC } from "./strategies/candidates";
import type { Candle } from "./types";

/**
 * Today's London breakout picture for the manual trader (operator request 2026-11-05): the
 * same Asian range strategies/candidates.ts's evaluateLondonBreakout trades -- the high and
 * low of 00:00-06:59 UTC 15m bars -- and whether price has broken it yet. Informational:
 * the autopilot already trades these breaks itself.
 */

export type LondonStatus = "building" | "waiting" | "broke_up" | "broke_down" | "closed";

export interface LondonRange {
  status: LondonStatus;
  high: number | null;
  low: number | null;
  /** Open time of the first 15m bar that closed beyond the range today. */
  breakoutAt: number | null;
}

const utcHour = (ms: number) => new Date(ms).getUTCHours();
const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Pure. `candles` are 15m bars; only bars closed by `now` count. */
export function londonRange(candles: Candle[], now: number): LondonRange {
  const day = utcDay(now);
  const closed = candles.filter((c) => utcDay(c.time) === day && c.time + 15 * 60_000 <= now);
  const asian = closed.filter((c) => utcHour(c.time) < LONDON_RANGE_END_HOUR_UTC);
  if (utcHour(now) < LONDON_RANGE_END_HOUR_UTC || asian.length < 20) {
    return { status: "building", high: asian.length ? Math.max(...asian.map((c) => c.high)) : null, low: asian.length ? Math.min(...asian.map((c) => c.low)) : null, breakoutAt: null };
  }
  const high = Math.max(...asian.map((c) => c.high));
  const low = Math.min(...asian.map((c) => c.low));
  const session = closed.filter((c) => utcHour(c.time) >= LONDON_RANGE_END_HOUR_UTC && utcHour(c.time) < LONDON_TRADE_END_HOUR_UTC);
  const first = session.find((c) => c.close > high || c.close < low);
  if (first) return { status: first.close > high ? "broke_up" : "broke_down", high, low, breakoutAt: first.time };
  return { status: utcHour(now) >= LONDON_TRADE_END_HOUR_UTC ? "closed" : "waiting", high, low, breakoutAt: null };
}

export interface LondonPlan {
  direction: "long" | "short";
  entry: number;
  stopLoss: number;
  takeProfit: number;
}

/** Pure. The tested plan from `price`: stop at the far side of the range, target LONDON_REWARD_RISK
 * times that distance. Null when price is already back inside the range (no break to trade). */
export function londonPlan(range: LondonRange, price: number, stopMultiple = 1): LondonPlan | null {
  if (range.high === null || range.low === null) return null;
  // The wider stop (londonStop.ts) puts the stop stopMultiple times as far from the entry, and the
  // target LONDON_REWARD_RISK times that new distance. A multiple of 1 is exactly the live plan.
  const wider = stopMultiple > 1;
  if (range.status === "broke_up" && price > range.high) {
    const risk = (price - range.low) * (wider ? stopMultiple : 1);
    return { direction: "long", entry: price, stopLoss: wider ? price - risk : range.low, takeProfit: price + LONDON_REWARD_RISK * risk };
  }
  if (range.status === "broke_down" && price < range.low) {
    const risk = (range.high - price) * (wider ? stopMultiple : 1);
    return { direction: "short", entry: price, stopLoss: wider ? price + risk : range.high, takeProfit: price - LONDON_REWARD_RISK * risk };
  }
  return null;
}
