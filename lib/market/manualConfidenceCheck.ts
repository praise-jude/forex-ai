import type { Pair, Timeframe } from "./types";
import { predictionStore } from "./predictionStore";

/** Same floor app/api/signals/evaluate/publish/route.ts's own MIN_CONFIDENCE_TO_PLACE
 * uses for "Check a pair" -- kept as its own literal here rather than a shared import
 * so each route stays independently readable; both are the one real number the
 * operator asked to be applied consistently across both manual flows (2026-09-19). */
export const MIN_CONFIDENCE_TO_PLACE_MANUAL = 70;

const CHECK_TIMEFRAME: Timeframe = "15m";

/**
 * The real, currently-live confidence for `pair` firing `direction` right now, or null
 * if no engine (SMC, Range, Trend Continuation) currently has a qualifying signal in
 * that direction on the 15m timeframe -- reused by both the Manual Trade panel's
 * suggest endpoint (to show the operator this number before they submit) and the manual
 * POST route itself (to actually enforce it, since a client-shown number is never
 * trustworthy on its own). Deliberately reads the SAME continuously-updated
 * predictionStore the rest of the dashboard already shows (Active Signals, Watchlist)
 * rather than triggering a fresh on-demand analysis job -- ManualTradeWidget's own doc
 * comment is explicit that this panel's whole point is "pick a pair, click Buy/Sell,
 * done," not a multi-second wait, so this must never add one. Takes the HIGHEST
 * qualifying confidence across every engine currently evaluating this pair/timeframe,
 * not just one -- an operator's manual direction is real if ANY engine independently
 * agrees, not only if SMC specifically does.
 */
export function currentManualConfidence(pair: Pair, direction: "long" | "short"): number | null {
  const updates = predictionStore.forPair(pair).filter((u) => u.timeframe === CHECK_TIMEFRAME);
  let best: number | null = null;
  for (const update of updates) {
    if (update.evaluation.status !== "signal") continue;
    if (update.evaluation.signal.direction !== direction) continue;
    const confidence = update.evaluation.signal.confidence;
    if (best === null || confidence > best) best = confidence;
  }
  return best;
}
