/**
 * A faster poll for the breakout bar (operator request 2026-11-20: "fix the gates that block breakouts").
 * USD/CAD, AUD/USD, AUD/JPY and USOIL get no live 15m candle stream (MetaApi rate limits), only a REST
 * poll once a minute, so the bar that breaks the Asian range could reach the engine up to a minute after
 * it closed -- and the autopilot refuses a trade whose price has moved more than 15% of its stop since
 * the bar close (riskManager.ts's checkPriceDrift). Breakouts move fast, so that wait alone could cost
 * the trade. This decides when a short, targeted fetch of the just-closed bar is due: only in the
 * London and Tokyo trading windows, only in the first seconds after a 15m close, and only while that bar
 * is still missing from the store -- so it is a handful of requests per bar, never a steady stream.
 */

export const BAR_15M_MS = 15 * 60_000;
/** Wait a moment after the close for the broker to have the bar, then stop asking after this long. */
export const FAST_POLL_FROM_MS = 3_000;
export const FAST_POLL_UNTIL_MS = 50_000;

/** Pure. Open time of the most recently CLOSED 15m bar at `now`. */
export function lastClosedBarOpen(now: number): number {
  return Math.floor(now / BAR_15M_MS) * BAR_15M_MS - BAR_15M_MS;
}

/** Pure. True while a breakout window is open: London 07:00-11:00 UTC and Tokyo 00:00-04:00 UTC, weekdays.
 * `now` is a bar close, so 11:00 and 04:00 themselves count (they close the last bar of each window). */
export function inBreakoutWindow(now: number): boolean {
  const date = new Date(now);
  const weekday = date.getUTCDay();
  if (weekday < 1 || weekday > 5) return false;
  const hour = date.getUTCHours();
  return hour <= 4 || (hour >= 7 && hour <= 11);
}

/** Pure. Whether to fetch the just-closed 15m bar for a pair right now: inside a breakout window, a few
 * seconds after a close, and the store's newest bar is older than that just-closed one. */
export function fastPollDue(now: number, newestStoredBar: number | undefined): boolean {
  if (!inBreakoutWindow(now)) return false;
  const sinceClose = now % BAR_15M_MS;
  if (sinceClose < FAST_POLL_FROM_MS || sinceClose > FAST_POLL_UNTIL_MS) return false;
  return newestStoredBar === undefined || newestStoredBar < lastClosedBarOpen(now);
}
