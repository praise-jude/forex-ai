import type { Pair, PredictionUpdate, Timeframe } from "./types";

export interface ManualIdea {
  pair: Pair;
  timeframe: Timeframe;
  direction: "long" | "short";
  confidence: number;
  /** "signal" = a real watch-tier SMC signal below the autopilot floor; "near_miss" = an
   * SMC setup that was found but scored under the 70 tier floor. */
  kind: "signal" | "near_miss";
}

// Lowered 65 -> 60 on 2026-10-29 (operator request: "below 70 should be manual ... lower it from 60").
export const DEFAULT_MANUAL_IDEA_MIN_CONFIDENCE = 60;

/**
 * SMC setups worth a manual look that the autopilot will NOT take -- operator request,
 * 2026-10-27: "a little box when pairs that qualify 65% display i can place manually ...
 * so i will not be turning around looking for them" (for short, quick trades).
 *
 * Two sources, both already computed by the live engine (nothing new is scored here):
 * real watch-tier signals below the autopilot's own floor (EXEC_MIN_CONFIDENCE), and
 * below_threshold near-misses -- a real SMC setup whose entry score (the same number
 * pairAnalysisJob.ts reports as its confidence) fell short of the 70 tier floor. Older
 * near-miss rows without an implied direction are skipped: a manual idea without a buy/sell
 * side isn't actionable. Strongest first, one row per pair (its best timeframe).
 *
 * These are weaker than anything the autopilot trades and were never backtested as a group
 * below 70 -- the panel says so; this only saves the operator the searching.
 */
export function selectManualIdeas(
  predictions: readonly PredictionUpdate[],
  autopilotFloor: number,
  minConfidence: number = DEFAULT_MANUAL_IDEA_MIN_CONFIDENCE
): ManualIdea[] {
  const bestByPair = new Map<Pair, ManualIdea>();
  for (const p of predictions) {
    if (p.source !== "smc") continue;
    let idea: ManualIdea | null = null;
    if (p.evaluation.status === "signal") {
      const s = p.evaluation.signal;
      if (s.confidence >= minConfidence && s.confidence < autopilotFloor) {
        idea = { pair: p.pair, timeframe: p.timeframe, direction: s.direction, confidence: s.confidence, kind: "signal" };
      }
    } else if (p.evaluation.reason.code === "below_threshold" && p.evaluation.reason.impliedDirection) {
      const score = p.evaluation.reason.entry.total;
      if (score >= minConfidence && score < autopilotFloor) {
        idea = { pair: p.pair, timeframe: p.timeframe, direction: p.evaluation.reason.impliedDirection, confidence: score, kind: "near_miss" };
      }
    }
    if (!idea) continue;
    const current = bestByPair.get(p.pair);
    if (!current || idea.confidence > current.confidence) bestByPair.set(p.pair, idea);
  }
  return [...bestByPair.values()].sort((a, b) => b.confidence - a.confidence);
}
