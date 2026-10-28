import type { Pair } from "@/lib/market/types";

/** ManualTradeWidget -> Dashboard: the trade the operator is building (null once it's
 * incomplete or the widget unmounts), so the chart can draw it as A -> B with SL and
 * ExplainTradePanel can explain it BEFORE anything is placed. Purely a display hand-off
 * -- placing still only ever happens from the widget's own button. */
export const MANUAL_PLAN_EVENT = "forex-ai:manual-plan";
/** ManualTradeWidget's "Explain on chart" -- asks Dashboard to select the plan's pair. */
export const SHOW_PLAN_ON_CHART_EVENT = "forex-ai:show-plan-on-chart";

export interface ManualPlan {
  pair: Pair;
  direction: "long" | "short";
  /** Current price when the plan was suggested -- a market order fills near here. */
  entry: number;
  stopLoss: number;
  takeProfit: number;
  /** Live engine confidence for this pair/direction; null = no engine setup agrees. */
  confidence: number | null;
}
