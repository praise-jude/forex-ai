import { LONDON_RANGE_END_HOUR_UTC, LONDON_TRADE_END_HOUR_UTC } from "./strategies/candidates";
import type { LondonPlan, LondonStatus } from "./londonRange";

/**
 * The one-line answer the London card gives a manual trader: take it, skip it, or wait. It only
 * restates the tested rules (first close beyond the Asian range, 07:00-10:59 UTC, stop on the far
 * side, target 1.5x) and adds three safety reads the backtest took for granted -- the price feed is
 * fresh, price has not run far past the tested entry, and the trade fits the account. It never
 * invents an entry or exit rule of its own.
 */

export type LondonVerdictKind = "autopilot" | "wait" | "none" | "stale" | "late" | "too_big" | "take";

export interface LondonVerdict {
  kind: LondonVerdictKind;
  headline: string;
  detail: string | null;
  /** How much of one stop-width price has already moved against a late entry (0 = at the tested entry). */
  chasedR: number | null;
}

/** Price older than this inside the window means the feed is not showing what the market is doing. */
export const STALE_FEED_MS = 20 * 60_000;
/**
 * A late entry gives away part of the stop-width the backtest assumed. Past this fraction the card
 * says skip. A judgment call, not a backtested number: it only changes the wording of a hint, never
 * what the autopilot trades.
 */
export const LATE_CHASE_LIMIT_R = 0.25;

export interface VerdictInput {
  now: number;
  status: LondonStatus;
  autopilotTook: boolean;
  plan: LondonPlan | null;
  /** Close of the first bar that broke the range: the price the backtest entered at. */
  testedEntry: number | null;
  /** Open time of the newest candle in the store. */
  lastCandleAt: number | null;
  /** The sizing skip reason when the plan does not fit the account, else null. */
  sizingNote: string | null;
  /** What the broker's smallest lot would risk, when the plan is too big. */
  minLot: { lots: number; riskPct: number } | null;
}

/** Pure. How far a late entry at `plan.entry` has run past the tested entry, in stop-widths. */
export function chasedR(plan: LondonPlan, testedEntry: number): number | null {
  const testedRisk = Math.abs(testedEntry - plan.stopLoss);
  if (testedRisk <= 0) return null;
  const worse = plan.direction === "long" ? plan.entry - testedEntry : testedEntry - plan.entry;
  return Number((worse / testedRisk).toFixed(2));
}

export function londonVerdict(input: VerdictInput): LondonVerdict {
  const { now, status, plan } = input;
  const hour = new Date(now).getUTCHours();
  const verdict = (kind: LondonVerdictKind, headline: string, detail: string | null = null, chased: number | null = null): LondonVerdict => ({
    kind,
    headline,
    detail,
    chasedR: chased,
  });

  if (input.autopilotTook) return verdict("autopilot", "Autopilot has this one", "Do nothing: taking it by hand would double the trade.");
  if (status === "building" || hour < LONDON_RANGE_END_HOUR_UTC) return verdict("wait", "Wait", "The overnight range is still forming. The window opens at 07:00 UTC.");
  if (status === "closed") return verdict("none", "No trade today", "Price never closed beyond the range inside the window.");
  if (status === "waiting") return verdict("wait", "Wait for a break", "Enter only after a 15-minute candle CLOSES beyond the range, not on a spike.");

  // From here the range has broken (broke_up / broke_down).
  if (hour >= LONDON_TRADE_END_HOUR_UTC) return verdict("late", "Skip: window is over", "The tested window ended at 11:00 UTC. A break now is not the tested trade.");
  if (input.lastCandleAt !== null && now - input.lastCandleAt > STALE_FEED_MS) {
    return verdict("stale", "Check the price first", "The data feed is behind, so the levels below may be old. Look at the live price in MT5 before acting.");
  }
  if (!plan) return verdict("late", "Skip: price is back inside the range", "The break has already failed, so there is no tested entry from here.");

  const chased = input.testedEntry === null ? null : chasedR(plan, input.testedEntry);
  if (chased !== null && chased > LATE_CHASE_LIMIT_R) {
    return verdict("late", "Skip: you would be chasing", `Price is already ${chased.toFixed(2)} stop-widths past the tested entry, so the trade now is worse than the one that was tested.`, chased);
  }
  if (input.sizingNote) {
    const risk = input.minLot ? ` Even ${input.minLot.lots} lots risks ${input.minLot.riskPct.toFixed(1)}% of your account.` : "";
    return verdict("too_big", "Too big for your account", `${input.sizingNote}.${risk} Skip it unless you accept that risk.`, chased);
  }
  return verdict("take", "Take it", "Entry, stop and target below are the tested plan. Place the stop and target with the order.", chased);
}
