import { isValidCandle } from "./candleStore";
import type { Candle } from "./types";

/**
 * Filling holes in the candle history (operator request 2026-11-20: "always broken candles"). The
 * REST refreshers only fetch from the newest stored bar forward, so a hole in the MIDDLE of a series
 * -- bars lost to a disconnect or a rate-limit storm -- stayed forever, and the London breakout (which
 * needs the overnight bars from 00:00 UTC) then saw "range incomplete" and could not trade. The fix
 * is to re-fetch a recent window and add only the bars that are missing.
 */

/** Pure. The fetched candles the store does not already have: valid, closed (older than the newest
 * stored bar's slot is not required -- only that the bar has closed by `now`), and not a duplicate.
 * Existing bars are never replaced, so a backfill can only add data, never change what is there. */
export function candlesToBackfill(existing: Candle[], fetched: Candle[], now: number, barMs: number): Candle[] {
  const have = new Set(existing.map((c) => c.time));
  const seen = new Set<number>();
  const missing: Candle[] = [];
  for (const candle of fetched) {
    if (have.has(candle.time) || seen.has(candle.time)) continue;
    if (!isValidCandle(candle)) continue;
    if (candle.time + barMs > now) continue; // still forming: the live path owns it
    seen.add(candle.time);
    missing.push(candle);
  }
  return missing.sort((a, b) => a.time - b.time);
}

/**
 * Pure. How many bar slots inside the last `windowMs` have no candle, skipping the slots where the
 * market was closed (`isClosedAt`, so a weekend is not a hole). Slots are aligned to `barMs` from the
 * UTC epoch, which holds for the 15m series this checks. The newest slot counted is the most recent
 * one that has fully closed by `now`.
 */
export function countMissingBars(times: number[], now: number, windowMs: number, barMs: number, isClosedAt: (slotOpenTime: number) => boolean): number {
  const have = new Set(times);
  const lastClosedSlot = Math.floor((now - barMs) / barMs) * barMs;
  let missing = 0;
  for (let slot = Math.ceil((now - windowMs) / barMs) * barMs; slot <= lastClosedSlot; slot += barMs) {
    if (isClosedAt(slot)) continue;
    if (!have.has(slot)) missing++;
  }
  return missing;
}
