/**
 * How long after its 15-minute bar closed a breakout trade actually entered (operator request
 * 2026-11-20: "EUR/USD short entered late ... the announcement is coming late too"). The backtest enters
 * at the bar close, so every second here is slippage against the tested trade. Shown in the trade-opened
 * push and the server log so lateness is visible the moment it happens.
 */

/** Pure. Whole seconds from the bar close to the fill, or null when the signal has no bar time
 * (anything that isn't a breakout) or the clock says it filled before the bar closed. */
export function entryDelaySeconds(barClosedAt: number | undefined, filledAt: number): number | null {
  if (barClosedAt === undefined || !Number.isFinite(barClosedAt)) return null;
  const seconds = Math.round((filledAt - barClosedAt) / 1000);
  return seconds >= 0 ? seconds : null;
}

/** Pure. "entered 14s after the bar closed" / "entered 2m 05s after the bar closed (late)". A trade more
 * than 60 seconds behind the bar is marked late; the engine itself refuses anything over 5 minutes. */
export function entryDelayText(barClosedAt: number | undefined, filledAt: number): string | null {
  const seconds = entryDelaySeconds(barClosedAt, filledAt);
  if (seconds === null) return null;
  const clock = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `entered ${clock} after the bar closed${seconds > 60 ? " (late)" : ""}`;
}
