import type { Confluence, ConfidenceTier, Signal, SymbolSpec } from "./types";
import type { ExecutionConfig } from "./executionConfig";
import type { ConfidenceCalibrationBucket, ConfluenceBreakdownBucket } from "./tradeJournal";
import { pipSize } from "./symbols";
import { pipValuePerLot } from "./pipValue";

export type LotSizeResult = { lots: number } | { skipped: true; reason: string };

// Exported for reuse by positionManager.ts's partial take-profit action, which needs
// the exact same broker-step rounding when computing a fraction of an already-open
// position's lots (see closePositionPartially's caller).
export function roundDownToStep(value: number, step: number): number {
  if (step <= 0) return value;
  // Binary floating point means e.g. 1.105 - 1.103 isn't exactly 0.002, which can
  // nudge a value that should land exactly on a step boundary a hair below it
  // (0.49999999999999956 instead of 0.5) and floor down one step too many. Rounding
  // to 8dp first — far finer than any real broker's volume step — absorbs that noise
  // without affecting genuine step-boundary decisions.
  const safeValue = Number(value.toFixed(8));
  const steps = Math.floor(safeValue / step);
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  return Number((steps * step).toFixed(decimals));
}

// Exported for reuse by executionEngine.ts -- every order price (entry/stopLoss/
// takeProfit) submitted to the broker must land on a real multiple of the symbol's own
// tick size (SymbolSpec.point), or MT5 rejects the whole order outright ("Validation
// failed", a real production failure this was confirmed against: a signal's ATR-derived
// stopLoss/takeProfit carries whatever binary-floating-point precision the arithmetic
// happened to produce, which on a wider-tick instrument -- XAU/USD, BTC/USD -- essentially
// never lands exactly on a valid tick by chance, unlike an FX major's much finer point
// size where it's far more likely to get lucky). Rounds to the NEAREST tick (never floor/
// ceil) since this is a precision correction, not a risk-safety floor the way
// roundDownToStep's volume rounding is -- at most half a tick of drift either way,
// negligible next to any real stop distance.
export function roundToTick(price: number, point: number): number {
  if (point <= 0) return price;
  // Same binary-floating-point noise guard as roundDownToStep above.
  const safeValue = Number(price.toFixed(8));
  const ticks = Math.round(safeValue / point);
  const decimals = Math.max(0, -Math.floor(Math.log10(point)));
  return Number((ticks * point).toFixed(decimals));
}

// Bounds on a CALIBRATED multiplier (never on the manual riskMultiplierBuy/
// riskMultiplierStrongBuy config values themselves, which are an explicit operator
// choice) -- a documented starting point to tune, not a claimed-optimal range. Caps how
// far real measured performance can swing sizing in either direction even once a tier
// has cleared the sample-size bar, so one unusually hot or cold real stretch can't send
// sizing to an extreme.
const MIN_CALIBRATED_MULTIPLIER = 0.5;
const MAX_CALIBRATED_MULTIPLIER = 2.0;
// How much one full R of measured expectancy shifts the calibrated multiplier away from
// 1.0x -- a tier averaging +0.5R per real closed trade gets 1.5x size, one averaging
// -0.3R gets 0.7x. Documented starting point, not a claimed-optimal value.
const EXPECTANCY_SENSITIVITY = 1.0;

/**
 * The real-performance-derived multiplier for one tier, or null when there isn't yet
 * enough real closed-trade history to trust it (see getConfidenceCalibration in
 * tradeJournal.ts -- "calibrated" only once a tier clears CONFIDENCE_CALIBRATION_MIN_
 * SAMPLES real trades). Null here is what makes confidenceAdjustedRiskPct fall back to
 * the manual riskMultiplierBuy/riskMultiplierStrongBuy config value below -- turning
 * this on has ZERO effect on sizing until a tier has genuinely earned a real number.
 */
export function calibratedMultiplier(bucket: ConfidenceCalibrationBucket | undefined): number | null {
  if (!bucket || bucket.status !== "calibrated" || bucket.expectancy === null) return null;
  const raw = 1 + bucket.expectancy * EXPECTANCY_SENSITIVITY;
  return Math.min(MAX_CALIBRATED_MULTIPLIER, Math.max(MIN_CALIBRATED_MULTIPLIER, raw));
}

/**
 * Scales a base risk % by the signal's own final tier (buy vs strong_buy -- SMC's tier,
 * optionally upgraded by Signer B agreement, see decisionMatrix.ts) when confidence
 * sizing is enabled -- so a fully-confirmed strong_buy setup risks more than a
 * barely-qualifying buy, instead of every executable signal risking the same flat %.
 * Returns `baseRiskPct` unchanged when disabled, or for "watch" (defensive only --
 * watch-tier signals never reach execution, see executionEngine.ts's own guard, but this
 * must never amplify a tier that was never meant to execute).
 *
 * `calibration` (see getConfidenceCalibration in tradeJournal.ts) is optional and, when
 * supplied, takes priority over the manual riskMultiplierBuy/riskMultiplierStrongBuy
 * config value for any tier that has real data behind it -- real measured expectancy
 * replacing a guess, exactly the "later change once this produces real numbers to build
 * on" the calibration panel's own copy has always promised. A tier still short on real
 * trades (or no calibration data supplied at all -- every existing call site that
 * doesn't pass this argument) falls straight back to the manual multiplier, so this is
 * purely additive: it can only ever replace a guess with real data, never introduce a
 * new way to skip sizing checks.
 */
export function confidenceAdjustedRiskPct(
  baseRiskPct: number,
  tier: ConfidenceTier,
  config: Pick<ExecutionConfig, "confidenceSizingEnabled" | "riskMultiplierBuy" | "riskMultiplierStrongBuy">,
  calibration?: ConfidenceCalibrationBucket[]
): number {
  if (!config.confidenceSizingEnabled) return baseRiskPct;
  if (tier !== "strong_buy" && tier !== "buy") return baseRiskPct;

  const manualMultiplier = tier === "strong_buy" ? config.riskMultiplierStrongBuy : config.riskMultiplierBuy;
  const bucket = calibration?.find((b) => b.tier === tier);
  const multiplier = calibratedMultiplier(bucket) ?? manualMultiplier;
  return baseRiskPct * multiplier;
}

/**
 * Same real-measured-expectancy-to-multiplier math as calibratedMultiplier, but averaged
 * across every confluence tag actually present on THIS signal that has cleared
 * getConfluenceBreakdown's own sample-size bar (see tradeJournal.ts -- a confluence
 * still short on real trades, or entirely absent from the signal, contributes nothing).
 * A signal carrying several calibrated confluences gets the average of their individual
 * pulls rather than one dominating -- no single tag is treated as decisive on its own.
 *
 * Returns 1 (no adjustment) when disabled, when no breakdown was supplied, or when none
 * of this signal's confluences have real data behind them yet -- same "purely additive,
 * never a new way to skip a check" posture as confidenceAdjustedRiskPct. Multiplies
 * INTO that function's result at the call site (executionEngine.ts), it never replaces
 * it -- a signal's tier-based multiplier and its confluence-based one are independent
 * reads of the same journal, not competing sources of truth for the same number.
 */
export function confluenceAdjustedMultiplier(
  confluences: Confluence[],
  config: Pick<ExecutionConfig, "confluenceSizingEnabled">,
  breakdown?: ConfluenceBreakdownBucket[]
): number {
  if (!config.confluenceSizingEnabled || !breakdown) return 1;

  const calibrated = confluences
    .map((tag) => breakdown.find((b) => b.confluence === tag))
    .filter((bucket): bucket is ConfluenceBreakdownBucket => bucket !== undefined && bucket.status === "ok" && bucket.averageR !== null);
  if (calibrated.length === 0) return 1;

  const averageExpectancy = calibrated.reduce((sum, bucket) => sum + (bucket.averageR as number), 0) / calibrated.length;
  const raw = 1 + averageExpectancy * EXPECTANCY_SENSITIVITY;
  return Math.min(MAX_CALIBRATED_MULTIPLIER, Math.max(MIN_CALIBRATED_MULTIPLIER, raw));
}

/**
 * Sizes a position so that hitting the signal's stop loss risks exactly
 * `riskPct` of `equity` — never more. Rounds down, and skips (rather than
 * rounding up to the broker minimum) when the risk-correct size would fall
 * below what the broker allows, since forcing a minimum-size trade there
 * would silently risk more than the configured percentage.
 *
 * `pipValueOverride`, when supplied, replaces the live-price-derived pip value below --
 * used only by the backtester (see backtestStats.ts's realisticRiskDollars), which needs
 * lots sized off the pair's real HISTORICAL exchange rate for USD-base pairs
 * (USD/JPY, USD/CAD, USD/CHF), not today's live one. Every live call site omits this
 * argument entirely, so live execution's own behavior is completely unchanged.
 *
 * `floorToBrokerMinimum`, when true, does the opposite in exactly the one case this
 * function would otherwise skip: instead of refusing the trade, it places the broker's
 * own smallest tradeable size. An explicit, operator-requested tradeoff for a small
 * account balance -- the real dollar risk on that one trade can end up above `riskPct`
 * of equity, because the broker's minimum lot is a hard floor that can't be split
 * smaller. Only ever set true for a signal the operator built and reviewed themselves
 * (see executionEngine.ts's own call site) -- the fully-automated SMC/range engines
 * keep the protective skip behavior unchanged, since those fire without a human
 * reviewing each one first.
 */
/** The dollar risk of the broker's smallest lot on this signal's stop, or null without a live
 * price for the pip value -- what the London card warns about when a plan is too big. */
export function minLotRiskUsd(signal: Pick<Signal, "pair" | "entry" | "stopLoss">, spec: SymbolSpec): number | null {
  const pipValue = pipValuePerLot(signal.pair, spec.contractSize);
  if (pipValue === undefined || pipValue <= 0) return null;
  return (Math.abs(signal.entry - signal.stopLoss) / pipSize(signal.pair)) * pipValue * spec.volumeMin;
}

export function computeLotSize(
  signal: Signal,
  equity: number,
  riskPct: number,
  spec: SymbolSpec,
  pipValueOverride?: number,
  floorToBrokerMinimum = false,
  minLotRiskCapPct?: number
): LotSizeResult {
  const riskAmount = equity * (riskPct / 100);
  const pips = Math.abs(signal.entry - signal.stopLoss) / pipSize(signal.pair);
  if (pips <= 0) return { skipped: true, reason: "entry and stop loss are equal (zero pip distance)" };

  const pipValue = pipValueOverride ?? pipValuePerLot(signal.pair, spec.contractSize);
  if (pipValue === undefined || pipValue <= 0) {
    return { skipped: true, reason: "no live price available to compute pip value" };
  }

  const rawLots = riskAmount / (pips * pipValue);
  const lots = roundDownToStep(rawLots, spec.volumeStep);

  if (lots < spec.volumeMin) {
    if (floorToBrokerMinimum) return { lots: spec.volumeMin };
    // Autopilot's capped round-up (operator request 2026-11-03): on a small balance the
    // risk-correct size for a wide-pip instrument (USOIL at 0.01 lot = $0.10/cent) is
    // often just under the broker minimum, so every such signal was skipped. Take the
    // minimum lot instead, but ONLY if its real dollar risk stays within
    // minLotRiskCapPct of equity -- never an unbounded round-up.
    if (minLotRiskCapPct !== undefined && minLotRiskCapPct > 0) {
      const minLotRisk = pips * pipValue * spec.volumeMin;
      const cap = equity * (minLotRiskCapPct / 100);
      // A cent of slack: 0.002 x 100,000 x 0.01 is 2.0000000000000018 in floating point,
      // which a strict <= called over a $2.00 cap.
      if (minLotRisk <= cap + 0.005) return { lots: spec.volumeMin };
      return {
        skipped: true,
        reason: `minimum lot ${spec.volumeMin} would risk $${minLotRisk.toFixed(2)}, above the ${minLotRiskCapPct}% cap ($${cap.toFixed(2)})`,
      };
    }
    return {
      skipped: true,
      reason: `computed lot size ${lots} is below the broker minimum ${spec.volumeMin} for this risk %`,
    };
  }

  return { lots: Math.min(lots, spec.volumeMax) };
}
