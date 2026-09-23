import type { Pair, Signal, Timeframe } from "./types";
import { predictionStore } from "./predictionStore";

/** Same floor app/api/signals/evaluate/publish/route.ts's own MIN_CONFIDENCE_TO_PLACE
 * uses for "Check a pair". Originally enforced as a hard block on manual trades too
 * (2026-09-19), but the operator clarified (2026-09-23) that was never the deal for the
 * hand-entered Manual Trade panel specifically -- that panel exists precisely so the
 * operator can place a trade on their own read of the market even when no engine agrees.
 * "Check a pair" still enforces this number (that flow IS the algorithm's own judgment,
 * with nothing else backing it); the manual POST route no longer does. Kept here and
 * still shown to the operator client-side purely as information before they click. */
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
  return currentManualSignal(pair, direction)?.confidence ?? null;
}

/**
 * Same real, currently-live read as currentManualConfidence, but returns the whole
 * qualifying Signal (not just its confidence number) -- lets a caller use its real,
 * structure-anchored entry/stopLoss/takeProfit (the same levels the live SMC/Range/
 * Trend Continuation engine actually computed) as a genuine suggestion instead of a
 * generic ATR-multiple guess (see manualTradeSuggestion.ts's own doc comment on why
 * that guess existed at all: "a hand-entered trade has no SMC zone/structure to anchor
 * a stop to" -- no longer strictly true now that a manual trade can't even be placed
 * without a real qualifying signal existing in that direction, see
 * MIN_CONFIDENCE_TO_PLACE_MANUAL). Ties to the exact same underlying data
 * currentManualConfidence reads, so "the number I was shown" and "the levels I was
 * suggested" can never silently disagree.
 */
export function currentManualSignal(pair: Pair, direction: "long" | "short"): Signal | null {
  const updates = predictionStore.forPair(pair).filter((u) => u.timeframe === CHECK_TIMEFRAME);
  let best: Signal | null = null;
  for (const update of updates) {
    if (update.evaluation.status !== "signal") continue;
    if (update.evaluation.signal.direction !== direction) continue;
    if (best === null || update.evaluation.signal.confidence > best.confidence) best = update.evaluation.signal;
  }
  return best;
}
