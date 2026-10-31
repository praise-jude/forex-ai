import type { Pair } from "./types";

/**
 * Spots a pair moving far faster than it normally does, from live ticks alone: no news
 * feed, no AI, nothing paid. Price reacts to a surprise headline before any feed can carry
 * it, so this is the fastest warning the app has. Pure (time is passed in) so it can be
 * tested without a market. Wired to the price stream by marketNews.ts.
 *
 * A shock needs BOTH: 5 minutes' move at least SHOCK_MULTIPLE times this pair's usual
 * 5-minute move, and at least the pair's own minimum size. The multiple alone would fire
 * on tiny wiggles in a dead-quiet market; the minimum alone would fire all day on a
 * naturally fast pair.
 */

const MOVE_MINUTES = 5;
export const SHOCK_MULTIPLE = 5;
// An hour of real prices before judging "normal", so a restart can't fire on a thin sample.
const MIN_BASELINE_MINUTES = 60;
const KEEP_MINUTES = 150;
// A longer silence (weekend, reconnect, a stale stream) would read as one giant "move"
// across the gap, so history restarts instead.
const MAX_GAP_MINUTES = 10;
const RECENT_TICKS = 3;

// Smallest 5-minute move, in percent, that counts. Starting values chosen from each
// market's normal size, not fitted to history -- revisit if alerts are too rare or noisy.
const MIN_MOVE_PCT: Partial<Record<Pair, number>> = {
  "EUR/USD": 0.15,
  "GBP/USD": 0.15,
  "USD/CAD": 0.15,
  "XAU/USD": 0.6,
  "XAG/USD": 1.2,
  USOIL: 1,
};
const DEFAULT_MIN_MOVE_PCT = 0.3;

export interface PriceShock {
  pair: Pair;
  /** Signed percent move over the last MOVE_MINUTES. */
  movePct: number;
  /** The pair's usual 5-minute move, percent. */
  usualPct: number;
}

interface MinuteClose {
  minute: number;
  close: number;
}

interface PairHistory {
  closes: MinuteClose[];
  recent: number[];
  usualPct: number | null;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function usualMovePct(closes: MinuteClose[]): number | null {
  if (closes.length < MIN_BASELINE_MINUTES) return null;
  const moves: number[] = [];
  for (let i = MOVE_MINUTES; i < closes.length; i++) {
    moves.push((Math.abs(closes[i].close - closes[i - MOVE_MINUTES].close) / closes[i - MOVE_MINUTES].close) * 100);
  }
  return median(moves);
}

export class PriceShockTracker {
  private pairs = new Map<Pair, PairHistory>();

  addTick(pair: Pair, mid: number, nowMs: number): PriceShock | null {
    if (!(mid > 0)) return null;
    const minute = Math.floor(nowMs / 60_000);
    const history = this.pairs.get(pair) ?? { closes: [], recent: [], usualPct: null };
    this.pairs.set(pair, history);

    const last = history.closes[history.closes.length - 1];
    if (last && minute - last.minute > MAX_GAP_MINUTES) {
      history.closes = [];
      history.recent = [];
      history.usualPct = null;
    }

    history.recent.push(mid);
    if (history.recent.length > RECENT_TICKS) history.recent.shift();

    const newest = history.closes[history.closes.length - 1];
    if (newest?.minute === minute) {
      newest.close = mid;
    } else {
      history.closes.push({ minute, close: mid });
      if (history.closes.length > KEEP_MINUTES) history.closes.shift();
      history.usualPct = usualMovePct(history.closes);
    }

    if (history.usualPct === null || history.recent.length < RECENT_TICKS) return null;

    let reference: MinuteClose | undefined;
    for (let i = history.closes.length - 1; i >= 0; i--) {
      if (history.closes[i].minute <= minute - MOVE_MINUTES) {
        reference = history.closes[i];
        break;
      }
    }
    if (!reference) return null;

    // Median of the last few ticks, so one bad tick can't raise the alarm.
    const movePct = ((median(history.recent) - reference.close) / reference.close) * 100;
    const size = Math.abs(movePct);
    if (size < (MIN_MOVE_PCT[pair] ?? DEFAULT_MIN_MOVE_PCT) || size < SHOCK_MULTIPLE * history.usualPct) return null;
    return { pair, movePct, usualPct: history.usualPct };
  }
}
