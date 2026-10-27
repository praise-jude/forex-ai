import type { Candle } from "./types";

export type ShortTermDirection = "rising" | "falling" | "flat";

/** Below this absolute % move over the hour, call it flat rather than inventing a direction. */
export const FLAT_THRESHOLD_PCT = 0.05;
const BARS_PER_HOUR_15M = 4;

/**
 * How far price has moved over roughly the last hour, from 15m candles: the latest price
 * (the newest candle's close, which is the live price while that bar is still forming)
 * against the close an hour earlier. Shown next to the D1/H4/H1 "big trend" badge so a
 * short-term bounce inside a bigger downtrend (or a dip inside an uptrend) reads as what
 * it is, not as the badge contradicting the chart -- a real operator confusion,
 * 2026-10-27 (gold: badge DOWN, 15m candles rallying 3996 -> 4016). Display only.
 */
export function lastHourMove(candles15m: readonly Candle[]): { direction: ShortTermDirection; pct: number } | null {
  if (candles15m.length < BARS_PER_HOUR_15M + 1) return null;
  const latest = candles15m[candles15m.length - 1].close;
  const hourAgo = candles15m[candles15m.length - 1 - BARS_PER_HOUR_15M].close;
  if (!(hourAgo > 0) || !Number.isFinite(latest)) return null;
  const pct = ((latest - hourAgo) / hourAgo) * 100;
  const direction: ShortTermDirection = Math.abs(pct) < FLAT_THRESHOLD_PCT ? "flat" : pct > 0 ? "rising" : "falling";
  return { direction, pct };
}
