import { ladderTrades } from "./growthLadder";
import type { JournalEntry } from "./tradeJournal";

/**
 * Equity-curve brake (operator request 2026-12-04). When the live London breakout trades fall DRAWDOWN_TRIGGER_R
 * below their best cumulative R, new breakout trades risk half as much. Normal size returns only once the curve has
 * climbed back to within RECOVERY_R of its best, so it does not flicker on and off around one threshold.
 * It can only ever shrink a trade, never grow one, and it is a pure function of the journal, so a restart cannot
 * lose or invent the state. OFF unless EQUITY_BRAKE_ENABLED is true. It never blocks a trade by itself.
 */
export const DRAWDOWN_TRIGGER_R = 4;
export const RECOVERY_R = 2;
export const BRAKE_MULTIPLIER = 0.5;

export interface EquityBrakeState {
  active: boolean;
  /** 1 normally, BRAKE_MULTIPLIER while braking. */
  multiplier: number;
  drawdownR: number;
  reason: string;
}

/** Pure. Where the brake stands for `account` given the journal. */
export function equityBrake(entries: JournalEntry[], account: "live" | "demo" = "live"): EquityBrakeState {
  let cumulative = 0;
  let peak = 0;
  let braking = false;
  for (const r of ladderTrades(entries, account)) {
    cumulative += r;
    peak = Math.max(peak, cumulative);
    const dd = peak - cumulative;
    if (!braking && dd >= DRAWDOWN_TRIGGER_R) braking = true;
    else if (braking && dd <= RECOVERY_R) braking = false;
  }
  const drawdownR = Number((peak - cumulative).toFixed(2));
  return braking
    ? { active: true, multiplier: BRAKE_MULTIPLIER, drawdownR, reason: `Half size: the London trades are ${drawdownR}R below their best; full size returns within ${RECOVERY_R}R.` }
    : { active: false, multiplier: 1, drawdownR, reason: `Full size: ${drawdownR}R below the best (brake at ${DRAWDOWN_TRIGGER_R}R).` };
}
