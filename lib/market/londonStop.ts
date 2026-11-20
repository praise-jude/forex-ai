import { LONDON_REWARD_RISK } from "./strategies/candidates";

/**
 * The wider London stop (operator request 2026-11-20): the stop sits 1.5x as far from the entry as
 * the live stop (which is the far side of the Asian range), and the target moves out with it to
 * LONDON_REWARD_RISK times the NEW stop distance, so the reward:risk stays 1.5.
 *
 * Why this variant and no other: _backtest-london-wider-stop-small-account.ts ran five stops at a
 * $400 and a $1,000 account over 90 and 180 days, dropping the breakouts the live engine would skip
 * for size. Only this one beat the live stop on average R, profit factor, drawdown AND total R in both
 * windows at both sizes (180 days at $400: total R 34.1 -> 42.1, worst drawdown 28.9R -> 24.9R). The
 * gain is modest, the two windows overlap, and it is a backtest, so the switch (londonStopSetting.ts)
 * ships OFF and the plain stop stays the default.
 *
 * Position size follows the stop: a wider stop means a smaller lot for the same risk %, so a stopped
 * trade still costs one R. At a small balance a few more breakouts are skipped for size (3-5% in the
 * test, against 0-1% now).
 */
export const LONDON_WIDER_STOP_MULTIPLE = 1.5;

interface StopTarget {
  direction: "long" | "short";
  entry: number;
  stopLoss: number;
  takeProfit: number;
  takeProfit2: number;
}

/** Pure. The signal with its stop `multiple` times as far away and its target re-based to match.
 * A multiple of 1 (or anything not above 1, or a zero-width stop) returns the signal untouched. */
export function applyLondonStop<T extends StopTarget>(signal: T, multiple: number): T {
  const risk = Math.abs(signal.entry - signal.stopLoss);
  if (!Number.isFinite(multiple) || multiple <= 1 || !(risk > 0)) return signal;
  const sign = signal.direction === "long" ? 1 : -1;
  const newRisk = risk * multiple;
  const target = signal.entry + sign * LONDON_REWARD_RISK * newRisk;
  return { ...signal, stopLoss: signal.entry - sign * newRisk, takeProfit: target, takeProfit2: target };
}
