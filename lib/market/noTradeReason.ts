import type { Confluence, MarketRegime, NoTradeReason, SignalEvaluation } from "./types";
import { ADX_HARD_MIN, TREND_AGREEMENT_MODE_DEFAULT } from "./signalEngine";

// Plain-language labels for MarketRegime -- see marketRegime.ts for how each is
// derived (existing ADX/ATR/EMA reads only). Exported so the dashboard's own regime
// badge (PredictionCard.tsx) uses this exact wording, not a second hand-written copy.
export const REGIME_LABEL: Record<MarketRegime, string> = {
  news_driven: "News-driven",
  breakout: "Breakout",
  strong_uptrend: "Strong uptrend",
  strong_downtrend: "Strong downtrend",
  high_volatility: "High volatility",
  low_volatility: "Low volatility",
  consolidation: "Consolidation",
  // Shown as "Sideways" so the market type is not mistaken for the Range engine
  // (operator request 2026-10-31); the stored value stays "range".
  range: "Sideways",
};

// Only the tags scoreDirection()/scoreEntry() in confidenceScore.ts can ever produce --
// used to describe what's *missing* by set-subtracting from DimensionScore.reasons,
// never to invent a new confluence concept.
const DIRECTION_TAGS: Confluence[] = ["trend_ema_stack", "market_structure", "adx"];
const ENTRY_TAGS: Confluence[] = ["candlestick", "macd_crossover", "rsi_momentum", "volume"];

const TAG_LABEL: Partial<Record<Confluence, string>> = {
  trend_ema_stack: "EMA stack alignment",
  market_structure: "market structure agreement",
  adx: "a strong ADX reading",
  candlestick: "a matching candlestick pattern",
  macd_crossover: "MACD confirmation",
  rsi_momentum: "RSI momentum",
  volume: "above-average volume",
};

function missing(present: Confluence[], all: Confluence[]): string[] {
  const presentSet = new Set(present);
  return all.filter((tag) => !presentSet.has(tag)).map((tag) => TAG_LABEL[tag] ?? tag);
}

function joinList(items: string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * Turns a NoTradeReason into a plain-language explanation, built entirely from the
 * real gate/score data the engine already computed -- never a canned "conditions
 * unclear" placeholder. Shared by the web/mobile prediction cards and voice, so the
 * wording is identical everywhere a NoTradeReason is shown.
 *
 * `regime` (the independently-computed MarketRegime for the same evaluation, see
 * marketRegime.ts) is optional and, when given, prefixed onto the explanation so a
 * NO TRADE reads with real backdrop context (e.g. "Market regime: Sideways. No qualifying
 * setup...") instead of a bare gate reason. It never changes which reason fired --
 * purely explanatory.
 */
export function describeNoTradeReason(reason: NoTradeReason, regime?: MarketRegime): string {
  const prefix = regime ? `Market regime: ${REGIME_LABEL[regime]}. ` : "";
  return prefix + describeReason(reason);
}

function describeReason(reason: NoTradeReason): string {
  switch (reason.code) {
    case "outside_killzone":
      return "Outside the London/New York killzone -- the SMC engine only evaluates setups during active institutional trading sessions.";
    case "no_setup":
      return "No qualifying setup right now -- no recent liquidity sweep with a confirming structure break and a freshly-tagged order block or fair value gap.";
    case "daily_trend_against":
      return `A London breakout pointed ${reason.impliedDirection}, but the daily trend is ${reason.d1}, so the trend filter skipped it.`;
    case "trend_disagreement": {
      const wanted = reason.impliedDirection === "long" ? "bullish" : "bearish";
      const requirement =
        TREND_AGREEMENT_MODE_DEFAULT === "d1_or_h4"
          ? `neither D1 nor H4 is ${wanted} -- at least one must be for a ${reason.impliedDirection === "long" ? "buy" : "sell"}`
          : `D1 must be ${wanted} for a ${reason.impliedDirection === "long" ? "buy" : "sell"}`;
      return `A setup formed, but ${requirement} (D1 ${reason.d1}, H4 ${reason.h4}, H1 ${reason.h1} for reference).`;
    }
    case "weak_trend_adx":
      return `Trend strength is too weak (ADX ${reason.adx.toFixed(1)}, needs ${ADX_HARD_MIN}+) -- the market isn't trending enough to trust a directional setup right now.`;
    case "low_volatility":
      return `Volatility is below its recent average (ATR ${reason.atr.toFixed(5)} vs ${reason.atrAverage.toFixed(5)} average) -- conditions are too quiet for a reliable move.`;
    case "below_threshold": {
      const missingDirection = missing(reason.direction.reasons, DIRECTION_TAGS);
      const missingEntry = missing(reason.entry.reasons, ENTRY_TAGS);
      const parts: string[] = [];
      parts.push(`Direction confidence ${reason.direction.total.toFixed(0)}%, entry confidence ${reason.entry.total.toFixed(0)}%`);
      if (missingDirection.length > 0) parts.push(`missing ${joinList(missingDirection)}`);
      if (missingEntry.length > 0) parts.push(`missing ${joinList(missingEntry)}`);
      return `${parts.join(" -- ")}.`;
    }
    case "news_blackout": {
      const directionWord = reason.impliedDirection === "long" ? "buy" : "sell";
      if (reason.minutesUntil <= 0) return `A ${directionWord} setup formed, but market-moving ${reason.currency} news ("${reason.event}") just hit -- holding off until it settles.`;
      return `A ${directionWord} setup formed, but a high-impact ${reason.currency} release ("${reason.event}") is due in about ${reason.minutesUntil} minute${reason.minutesUntil === 1 ? "" : "s"} -- holding off until after it clears.`;
    }
    case "weekend_close_blackout": {
      const directionWord = reason.impliedDirection === "long" ? "buy" : "sell";
      return `A ${directionWord} setup formed, but the weekly close is only about ${reason.hoursUntilClose} hour${reason.hoursUntilClose === 1 ? "" : "s"} away -- holding off so this doesn't sit through the weekend gap.`;
    }
    case "signer_b_neutral": {
      const directionWord = reason.impliedDirection === "long" ? "bullish" : "bearish";
      return `SMC found a ${directionWord} setup, but the independent confirmation signer (trend, momentum, volatility, currency strength, session) doesn't have a clear lean either way -- I don't have enough confluence yet.`;
    }
    case "signer_conflict": {
      const smcWord = reason.impliedDirection === "long" ? "bullish" : "bearish";
      const signerBWord = reason.signerBDirection === "long" ? "bullish" : "bearish";
      return `SMC found a ${smcWord} setup, but the independent confirmation signer is ${signerBWord} (${reason.signerBConfidence.toFixed(0)}% confidence) -- holding off until the two agree.`;
    }
    case "m5_not_confirmed": {
      const directionWord = reason.impliedDirection === "long" ? "bullish" : "bearish";
      return `A ${directionWord} setup formed on the higher timeframes, but the most recent 5-minute candle hasn't confirmed it yet -- waiting for M5 price action to agree before entering.`;
    }
    case "not_ranging":
      return `Market regime is ${REGIME_LABEL[reason.regime]} -- the range engine only looks for setups when the market is genuinely ranging or consolidating, not trending or breaking out.`;
    case "no_range_detected":
      return "Market regime is genuinely ranging, but no clear, wide-enough support/resistance range has formed yet -- nothing established to react to.";
    case "no_boundary_touch":
      return "A recent support/resistance range exists, but the last closed candle hasn't touched either boundary yet -- nothing to react to right now.";
    case "range_below_threshold": {
      const directionWord = reason.impliedDirection === "long" ? "bullish" : "bearish";
      return `A ${directionWord} boundary touch happened, but the combined confidence (${reason.total.toFixed(0)}%) didn't clear the threshold -- not enough RSI extremity, rejection strength, or range cleanliness together.`;
    }
    case "not_trending":
      return `Market regime is ${REGIME_LABEL[reason.regime]} -- the trend-continuation engine only looks for setups in a genuine strong uptrend or downtrend.`;
    case "no_higher_timeframe_confluence": {
      const directionWord = reason.impliedDirection === "long" ? "bullish" : "bearish";
      return `The market is in a real ${directionWord} trend, but the daily and 4-hour trend reads don't both agree with it yet -- waiting for the bigger picture to line up.`;
    }
    case "no_pullback_reset": {
      const directionWord = reason.impliedDirection === "long" ? "bullish" : "bearish";
      return `A real ${directionWord} trend is established and the daily/4-hour timeframes agree, but this candle isn't a genuine pullback-and-resume moment yet -- waiting for momentum to cool off and turn back in the trend's direction.`;
    }
  }
}

export type PipelineStageStatus = "pass" | "fail" | "not_reached";

export interface PipelineStage {
  label: string;
  status: PipelineStageStatus;
}

// Mirrors evaluateSignal's OWN real gate order in signalEngine.ts -- not a separate,
// hand-maintained checklist that can drift out of sync with the actual code. Each entry
// names the exact NoTradeReason code(s) that stage produces on failure; a reason not
// listed for a stage can never have been that stage's own failure.
const SMC_STAGES: { label: string; codes: NoTradeReason["code"][] }[] = [
  { label: "Killzone window", codes: ["outside_killzone"] },
  { label: "SMC setup trigger", codes: ["no_setup"] },
  { label: "D1/H4 trend agreement", codes: ["trend_disagreement"] },
  { label: "Trend strength (ADX)", codes: ["weak_trend_adx"] },
  { label: "Volatility (ATR)", codes: ["low_volatility"] },
  { label: "News blackout", codes: ["news_blackout"] },
  { label: "Weekend gap", codes: ["weekend_close_blackout"] },
  { label: "Confidence score", codes: ["below_threshold"] },
  { label: "Independent confirmation", codes: ["signer_b_neutral", "signer_conflict"] },
  { label: "M5 entry confirmation", codes: ["m5_not_confirmed"] },
];

// Mirrors evaluateRangeSignal's own gate order in rangeEngine.ts.
const RANGE_STAGES: { label: string; codes: NoTradeReason["code"][] }[] = [
  { label: "Range detected", codes: ["no_range_detected"] },
  { label: "Ranging regime", codes: ["not_ranging"] },
  { label: "Boundary touch", codes: ["no_boundary_touch"] },
  { label: "Weekend gap", codes: ["weekend_close_blackout"] },
  { label: "Confidence score", codes: ["range_below_threshold"] },
];

// Mirrors evaluateTrendContinuation's own gate order in trendContinuationEngine.ts.
const TREND_CONTINUATION_STAGES: { label: string; codes: NoTradeReason["code"][] }[] = [
  { label: "Trending regime", codes: ["not_trending"] },
  { label: "D1/H4 confluence", codes: ["no_higher_timeframe_confluence"] },
  { label: "Pullback-and-resume trigger", codes: ["no_pullback_reset"] },
];

/**
 * Turns one evaluation into an ordered PASS/FAIL/NOT-REACHED checklist -- the "why isn't
 * this firing" breakdown a plain no_trade reason alone doesn't show: which gates this
 * candidate actually cleared before hitting the one that held it. Built entirely from
 * evaluateSignal/evaluateRangeSignal/evaluateTrendContinuation's own real, fixed gate
 * order (see the stage lists above) -- every stage before the failing one passed by
 * construction (the function returns at the first gate that fails), and nothing after it
 * ever ran. A `signal` evaluation means every stage for that source passed.
 */
// The 4h breakout (strategies/candidates.ts) has one test: a first close beyond the 20-bar range.
const BREAKOUT_STAGES: { label: string; codes: NoTradeReason["code"][] }[] = [{ label: "Breakout", codes: ["no_setup"] }];
/** London has one more gate: the daily-trend filter (londonTrend.ts). */
const LONDON_STAGES: typeof BREAKOUT_STAGES = [...BREAKOUT_STAGES, { label: "Daily trend", codes: ["daily_trend_against"] }];

export function pipelineStages(
  evaluation: SignalEvaluation,
  source: "smc" | "mean_reversion" | "trend_continuation" | "breakout_4h" | "london_breakout" | "tokyo_breakout"
): PipelineStage[] {
  const breakout = source === "breakout_4h" || source === "london_breakout" || source === "tokyo_breakout";
  const order = source === "smc" ? SMC_STAGES : source === "mean_reversion" ? RANGE_STAGES : source === "london_breakout" ? LONDON_STAGES : breakout ? BREAKOUT_STAGES : TREND_CONTINUATION_STAGES;
  if (evaluation.status === "signal") {
    return order.map((s) => ({ label: s.label, status: "pass" as const }));
  }
  const code = evaluation.reason.code;
  const failIndex = order.findIndex((s) => s.codes.includes(code));
  return order.map((s, i) => ({
    label: s.label,
    status: failIndex === -1 ? "not_reached" : i < failIndex ? "pass" : i === failIndex ? "fail" : "not_reached",
  }));
}

/**
 * The same reasons as describeNoTradeReason, in plain words for a beginner -- used by
 * the Explain Trade panel and JUDE's explain_trade tool, which promise simple language.
 * describeNoTradeReason stays the precise, engine-level wording for the detail cards.
 */
export function beginnerNoTradeReason(reason: NoTradeReason): string {
  const side = (d: "long" | "short") => (d === "long" ? "buy" : "sell");
  switch (reason.code) {
    case "outside_killzone":
      return "The main robot only trades during the busy London morning and New York afternoon hours, and it's outside those hours now — so it isn't looking for trades. Check again in the next session.";
    case "no_setup":
      return "Price hasn't made the pattern the robot waits for (a fake-out past a recent high or low, then a clear turn back). Nothing to trade yet — patience.";
    case "daily_trend_against":
      return `Price broke out to ${side(reason.impliedDirection)}, but the daily chart is heading the other way, so it was skipped.`;
    case "trend_disagreement":
      return `There was a possible ${side(reason.impliedDirection)}, but the bigger charts point the other way. Trading against the big trend is risky, so it was skipped.`;
    case "weak_trend_adx":
      return "The market is drifting without a real trend, so moves are unreliable. No trade.";
    case "low_volatility":
      return "The market is too quiet right now — price isn't moving enough to reach a target. No trade.";
    case "below_threshold":
      return `A possible ${reason.impliedDirection ? side(reason.impliedDirection) : "trade"} was found, but it wasn't strong enough to pass the robot's quality checks.`;
    case "news_blackout":
      if (reason.minutesUntil <= 0) return `A possible ${side(reason.impliedDirection)} was found, but big ${reason.currency} news ("${reason.event}") just hit. Prices can swing wildly right after news, so the robot waits.`;
      return `A possible ${side(reason.impliedDirection)} was found, but big ${reason.currency} news ("${reason.event}") is due in about ${Math.round(reason.minutesUntil)} minutes. News can swing price wildly, so the robot waits.`;
    case "weekend_close_blackout":
      return `A possible ${side(reason.impliedDirection)} was found, but the market closes for the weekend soon. Holding a trade over the weekend is risky, so it was skipped.`;
    case "signer_b_neutral":
      return `A possible ${side(reason.impliedDirection)} was found, but the second, independent check couldn't confirm it. Both must agree, so no trade.`;
    case "signer_conflict":
      return "The two independent checks disagree on the direction, so the robot stays out.";
    case "m5_not_confirmed":
      return `A possible ${side(reason.impliedDirection)} was found, but the latest 5-minute candle didn't move in that direction to confirm it.`;
    case "not_ranging":
    case "no_range_detected":
      return "The range robot only trades when price is bouncing between a clear floor and ceiling, and it isn't right now.";
    case "no_boundary_touch":
      return "Price is in a range but hasn't reached the floor or ceiling yet, so there's no good entry.";
    case "range_below_threshold":
      return `A possible range ${side(reason.impliedDirection)} was found, but it wasn't strong enough.`;
    case "not_trending":
      return "The trend robot only trades in a clear trend, and there isn't one right now.";
    case "no_higher_timeframe_confluence":
      return `A possible ${side(reason.impliedDirection)} was found, but the bigger charts don't agree with it.`;
    case "no_pullback_reset":
      return `The trend points ${reason.impliedDirection === "long" ? "up" : "down"}, but price hasn't pulled back yet for a better-priced entry.`;
    default: {
      const unhandled: never = reason;
      return describeNoTradeReason(unhandled);
    }
  }
}
