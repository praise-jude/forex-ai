import fs from "node:fs";
import type { Pair } from "./types";
import { correlationTier, type CorrelationTier } from "./rollingCorrelation";

/**
 * How many open positions count toward an automated signal's maxConcurrentPositions cap: only
 * the ones automated trading opened. Operator request 2026-11-02: their own manual trades had
 * filled all 3 slots and locked the autopilot out. A manual trade still counts everything.
 * The daily-loss halt and the correlation cap still see the whole account.
 */
export function positionsCountedFor(
  signal: { source: string },
  openPositionIds: string[],
  trades: { account: string; signalId: string; brokerPositionId?: string }[],
  accountKey: string
): number {
  if (signal.source === "manual") return openPositionIds.length;
  const automated = new Set(
    trades.filter((t) => t.account === accountKey && !t.signalId.startsWith("manual-") && t.brokerPositionId).map((t) => t.brokerPositionId)
  );
  return openPositionIds.filter((id) => automated.has(id)).length;
}

export interface RiskCheckInput {
  killSwitchActive: boolean;
  haltedForToday: boolean;
  now: number;
  /** Epoch ms the revenge-trading cooldown lifts, or null when none is active. */
  cooldownUntil: number | null;
  openPositionCount: number;
  maxConcurrentPositions: number;
  tradesOpenedToday: number;
  maxTradesPerDay: number;
  startOfDayEquity: number;
  currentEquity: number;
  maxDailyLossPct: number;
}

export type RiskBlockCode =
  | "kill_switch"
  | "halted"
  | "cooldown"
  | "max_positions"
  | "max_trades"
  | "daily_loss"
  | "weekly_loss"
  | "failed_breakout"
  | "stale_price"
  | "limit_order_waiting"
  | "wide_spread"
  | "correlated_exposure"
  | "pair_already_open";

function computeDrawdownPct(startOfDayEquity: number, currentEquity: number): number {
  if (startOfDayEquity <= 0) return 0;
  return ((startOfDayEquity - currentEquity) / startOfDayEquity) * 100;
}

/** Same daily-loss math checkRiskLimits uses, exposed standalone so metaApiConnection.ts's
 * deal-close listener can detect a breach the moment equity changes -- not just the next
 * time a trade happens to be attempted. */
export function isDailyLossBreached(startOfDayEquity: number, currentEquity: number, maxDailyLossPct: number): boolean {
  return startOfDayEquity > 0 && computeDrawdownPct(startOfDayEquity, currentEquity) >= maxDailyLossPct;
}

export type RiskCheckResult = { allowed: true } | { allowed: false; code: RiskBlockCode; reason: string };

/**
 * Checked before every execution attempt, cheapest/highest-priority first, so the
 * reported reason always reflects the most severe condition tripped rather than
 * whichever check happened to run last. `code` is for callers to branch on
 * programmatically (e.g. "should this trip the daily halt flag?") — `reason` is
 * for logging, not for matching against.
 */
export function checkRiskLimits(input: RiskCheckInput): RiskCheckResult {
  if (input.killSwitchActive) {
    return { allowed: false, code: "kill_switch", reason: "kill switch is active" };
  }
  if (input.haltedForToday) {
    return { allowed: false, code: "halted", reason: "trading halted for today (daily loss limit already tripped)" };
  }
  if (input.cooldownUntil !== null && input.now < input.cooldownUntil) {
    const remainingMin = Math.ceil((input.cooldownUntil - input.now) / 60_000);
    return {
      allowed: false,
      code: "cooldown",
      reason: `trading paused after too many consecutive losses -- ${remainingMin} minute(s) remaining`,
    };
  }
  if (input.openPositionCount >= input.maxConcurrentPositions) {
    return {
      allowed: false,
      code: "max_positions",
      reason: `max concurrent positions reached (${input.openPositionCount}/${input.maxConcurrentPositions})`,
    };
  }
  if (input.tradesOpenedToday >= input.maxTradesPerDay) {
    return {
      allowed: false,
      code: "max_trades",
      reason: `max trades per day reached (${input.tradesOpenedToday}/${input.maxTradesPerDay})`,
    };
  }
  if (isDailyLossBreached(input.startOfDayEquity, input.currentEquity, input.maxDailyLossPct)) {
    const drawdownPct = computeDrawdownPct(input.startOfDayEquity, input.currentEquity);
    return {
      allowed: false,
      code: "daily_loss",
      reason: `daily loss limit reached (${drawdownPct.toFixed(2)}% >= ${input.maxDailyLossPct}%)`,
    };
  }
  return { allowed: true };
}

export interface CorrelatedExposureInput {
  pair: Pair;
  direction: "long" | "short";
  /** Every other currently-open position on the account (from getOpenPositions) --
   * never includes the position this check is deciding whether to allow, since that
   * one doesn't exist yet. */
  openPositions: { pair: Pair; direction: "long" | "short" }[];
  maxCorrelatedPositions: number;
  /** The weakest correlation tier that counts toward the block. "extreme" (the long-standing default) blocks only
   * near-duplicate bets; "strong" also blocks pairs like EUR/USD and GBP/USD that are mostly the same dollar bet. */
  blockTier?: "strong" | "extreme";
}

export type CorrelatedExposureResult =
  | { allowed: true; sizeMultiplier: number; tier: CorrelationTier; reason: string | null }
  | { allowed: false; code: "correlated_exposure"; reason: string; tier: CorrelationTier };

const TIER_RANK: Record<CorrelationTier, number> = { none: 0, moderate: 1, strong: 2, extreme: 3 };
// Position-size multiplier applied when allowed at each tier -- documented starting
// points to tune, same posture as CORRELATION_STRONG_THRESHOLD/CORRELATION_EXTREME_
// THRESHOLD in rollingCorrelation.ts. "extreme" only ever reaches this table when it's
// under the maxCorrelatedPositions count cap below (otherwise it's blocked outright) --
// still sized down hard even though it wasn't blocked, since 0.90+ correlation is a
// near-duplicate bet regardless of how many correlated positions are already open.
const SIZE_MULTIPLIER_BY_TIER: Record<CorrelationTier, number> = { none: 1, moderate: 0.7, strong: 0.6, extreme: 0.1 };

/**
 * Graduated correlation-aware sizing, not a flat allow/block: a new position that
 * shares the same directional bet as an already-open one (e.g. EUR/USD long opened,
 * then a GBP/USD long signal fires -- both a bet that USD weakens, not two diversified
 * trades) gets its position size reduced in proportion to how strongly correlated it
 * is, and is only blocked outright once enough EXTREME-tier (0.90+ real correlation, or
 * a static-model match with no real magnitude behind it -- see rollingCorrelation.ts's
 * correlationTier) positions are already open to hit maxCorrelatedPositions. Sizing for
 * the moderate/strong tiers is never gated by that count at all -- a correlated
 * position is still allowed, just smaller, however many others are already open.
 *
 * Uses the WORST (most-correlated) tier across every open position, not an average --
 * one 0.92-correlated position should size the new trade down hard even if three other
 * open positions are entirely uncorrelated. A bug here can only make execution MORE
 * conservative (smaller size or an outright block), never less.
 */
export function checkCorrelatedExposure(input: CorrelatedExposureInput): CorrelatedExposureResult {
  const tiers = input.openPositions.map((p) => correlationTier(input.pair, input.direction, p.pair, p.direction));

  const blockRank = TIER_RANK[input.blockTier ?? "extreme"];
  const extremeCount = tiers.filter((t) => TIER_RANK[t] >= blockRank).length;
  if (extremeCount >= input.maxCorrelatedPositions) {
    return {
      allowed: false,
      code: "correlated_exposure",
      tier: input.blockTier ?? "extreme",
      reason: `${extremeCount} ${input.blockTier === "strong" ? "closely" : "tightly"} correlated position(s) already open (max ${input.maxCorrelatedPositions}) -- ${input.pair} ${input.direction} would stack the same directional bet`,
    };
  }

  const worstTier = tiers.reduce((worst, t) => (TIER_RANK[t] > TIER_RANK[worst] ? t : worst), "none" as CorrelationTier);
  const sizeMultiplier = SIZE_MULTIPLIER_BY_TIER[worstTier];
  return {
    allowed: true,
    sizeMultiplier,
    tier: worstTier,
    reason:
      sizeMultiplier < 1
        ? `position size reduced to ${(sizeMultiplier * 100).toFixed(0)}% -- ${worstTier} correlated exposure with an open position`
        : null,
  };
}

export interface PriceDriftInput {
  direction: "long" | "short";
  entry: number;
  stopLoss: number;
  /** Current bid/ask, if a live price has been seen for this pair yet. */
  currentBid?: number;
  currentAsk?: number;
  /** Count only the price MOVE, not the spread: a long fills at the ask but the bar's close is a bid-side
   * price, so ask - entry already holds a whole spread before price has moved at all. The spread has its
   * own check (checkSpread) and the breakout backtests already charge it as a cost, so counting it again
   * here made a quiet pair fail the drift test on its spread alone. Used for the London breakout. */
  netOfSpread?: boolean;
  /** The tolerance as a fraction of the stop distance; STALE_PRICE_FRACTION_OF_STOP when omitted. */
  toleranceFraction?: number;
}

// A fraction of stop-distance, not a flat pip count -- consistent with this codebase's
// existing preference for ATR/stop-relative thresholds over flat pip counts (e.g. the
// sweep tolerance and SL buffer are both stop/ATR-relative).
//
// Tightened from 0.25 to 0.15 on 2026-09-11 (operator request: better entry timing).
// Honesty about this one, unlike the ADX_HARD_MIN change the same night: this is NOT
// backed by measured historical drift data or a backtest -- neither is possible for
// this specific gate. A backtest assumes the signal's own computed entry IS the fill
// price by construction, so it has no "real live price that moved since" to simulate at
// all. And the real trade history on record couldn't answer it either: of 21 real
// signal-sourced executions checked, 18 had no genuine broker-confirmed fill price on
// file (a separate bug placeMarketOrder's own doc comment now covers), so their recorded
// "drift" was always exactly 0 -- an artifact of the fallback, not evidence real
// drift never happens. 0.15 is a principled, more conservative default chosen without
// that data, not a calibrated one. Watch autoExecutionActivity's per-reason counts
// (maintenanceCheck.ts's Auto-Execution Activity section) for how often "blocked:
// stale_price" actually fires under this tighter value -- if it starts rejecting a
// meaningful share of otherwise-good signals, loosen it back, ideally once
// placeMarketOrder's fill-price fix has built up enough real drift data to calibrate
// this properly instead of guessing.
export const STALE_PRICE_FRACTION_OF_STOP = 0.15;

/**
 * Pure. True when price has moved past a signal's entry on the side a limit order can wait
 * from: above a long's entry (a buy limit below the market) or below a short's (a sell limit
 * above it). The other side means price already ran toward the stop -- never chased.
 */
export function limitEntryApplies(direction: "long" | "short", entry: number, referencePrice: number): boolean {
  return direction === "long" ? referencePrice > entry : referencePrice < entry;
}

/**
 * Blocks execution if the market has moved too far from the signal's entry since it was
 * generated -- there was previously no check at all between signal creation and order
 * placement, which matters most for voice-confirmed trades where a slow "would you like
 * me to place this trade?" -> spoken confirmation round trip leaves more time for the
 * price to drift than an immediate button click. Fails open (allows execution) when no
 * live price has been seen yet for the pair -- `no_account`/`no_symbol_spec` already
 * guard against acting with no data at all elsewhere in the execution pipeline.
 */
export function checkPriceDrift(input: PriceDriftInput): RiskCheckResult {
  const referencePrice = input.direction === "long" ? input.currentAsk : input.currentBid;
  if (referencePrice === undefined) return { allowed: true };

  const stopDistance = Math.abs(input.entry - input.stopLoss);
  if (stopDistance <= 0) return { allowed: true };

  let drift = Math.abs(referencePrice - input.entry);
  if (input.netOfSpread && input.currentBid !== undefined && input.currentAsk !== undefined) {
    drift = Math.max(0, drift - Math.max(0, input.currentAsk - input.currentBid));
  }
  const tolerance = (input.toleranceFraction ?? STALE_PRICE_FRACTION_OF_STOP) * stopDistance;
  if (drift > tolerance) {
    return {
      allowed: false,
      code: "stale_price",
      reason: `price has moved ${drift.toFixed(5)} since the signal was generated (tolerance ${tolerance.toFixed(5)})`,
    };
  }
  return { allowed: true };
}

export interface SpreadInput {
  entry: number;
  stopLoss: number;
  /** Current bid/ask, if a live price has been seen for this pair yet. */
  currentBid?: number;
  currentAsk?: number;
  maxSpreadFractionOfStop: number;
}

/**
 * Blocks execution when the current spread is wide relative to the signal's own stop
 * distance -- e.g. a news spike, market open, or weekend-gap-adjacent quote. A fraction
 * of stop-distance, not a flat pip count, for the same reason checkPriceDrift is: a flat
 * pip threshold doesn't work across pairs with very different pip definitions (0.0001
 * for EUR/USD vs 1 for USOIL vs 0.01 for a several-thousand-dollar BTC/USD), but "spread
 * relative to this specific signal's own stop distance" scales naturally per instrument.
 * Fails open (allows execution) when no live price has been seen yet, matching
 * checkPriceDrift's own posture -- other checks already guard against acting on no data.
 */
export function checkSpread(input: SpreadInput): RiskCheckResult {
  if (input.currentBid === undefined || input.currentAsk === undefined) return { allowed: true };

  const stopDistance = Math.abs(input.entry - input.stopLoss);
  if (stopDistance <= 0) return { allowed: true };

  const spread = input.currentAsk - input.currentBid;
  const tolerance = input.maxSpreadFractionOfStop * stopDistance;
  if (spread > tolerance) {
    return {
      allowed: false,
      code: "wide_spread",
      reason: `spread (${spread.toFixed(5)}) exceeds ${(input.maxSpreadFractionOfStop * 100).toFixed(0)}% of the stop distance (${stopDistance.toFixed(5)})`,
    };
  }
  return { allowed: true };
}

const FALSY_ENV_VALUES = new Set(["", "0", "false"]);

/** The platform-level switch alone — split out so callers (the STOP ROBOT API route)
 * can tell "blocked by the env var" apart from "blocked by the file", since only the
 * file can be toggled at runtime from within the app itself. */
export function isEnvKillSwitchActive(): boolean {
  const envValue = process.env.TRADING_KILL_SWITCH?.toLowerCase() ?? "";
  return !FALSY_ENV_VALUES.has(envValue);
}

/**
 * Two independent switches, either one blocks trading: the file (works anywhere with a
 * persistent filesystem — e.g. a VPS, where it can be toggled live without a restart)
 * and the `TRADING_KILL_SWITCH` env var (works on platforms with an ephemeral
 * filesystem per deploy — e.g. Railway/Render — where a file touched via a one-off
 * shell command wouldn't survive the next redeploy, but an env var set in the
 * platform's dashboard is guaranteed present from the very first boot).
 */
export function isKillSwitchActive(killSwitchFile: string): boolean {
  if (isEnvKillSwitchActive()) return true;

  try {
    return fs.existsSync(killSwitchFile);
  } catch {
    return false;
  }
}
