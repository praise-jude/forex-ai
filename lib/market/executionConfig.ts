import type { AccountKey } from "./types";
import { getProtectionOverride } from "./protectionSetting";
import { getEngineToggleOverride } from "./engineToggles";
import { getRiskPctOverride } from "./riskSetting";
import { getSameBetOverride } from "./sameBetSetting";
import { getGrowthLadderOverride } from "./growthLadderSetting";
import { LONDON_WIDER_STOP_MULTIPLE } from "./londonStop";
import { getLondonStopOverride } from "./londonStopSetting";
import { getTokyoOverride } from "./tokyoSetting";
import { getBreakout4hOverride } from "./breakout4hSetting";
import { isEngineSwitchOn, SWITCHABLE_ENGINES } from "./engineSwitchSetting";

/** The Tokyo breakout joins an explicit AUTOPILOT_SOURCES list while its switch is on
 * (tokyoSetting.ts). An empty list already means every engine, so it is left as it is. */
function withTokyo(sources: string[], tokyoOn: boolean): string[] {
  return withSwitch(sources, "tokyo_breakout", tokyoOn);
}

/** Adds or removes one switchable engine from an explicit list; an empty list is left as it is. */
function withSwitch(sources: string[], engine: string, on: boolean): string[] {
  if (sources.length === 0) return sources;
  const rest = sources.filter((s) => s !== engine);
  return on && rest.length > 0 ? [...rest, engine] : rest;
}

/** An engine joins an explicit AUTOPILOT_SOURCES list while its "live" test switch is on (engineSwitchSetting.ts). It never
 * removes an engine a server list already names, and an empty list (every engine) is left as it is. */
function withEngineSwitches(sources: string[]): string[] {
  if (sources.length === 0) return sources;
  const extra = SWITCHABLE_ENGINES.filter((engine) => isEngineSwitchOn(engine, "live") && !sources.includes(engine));
  return extra.length ? [...sources, ...extra] : sources;
}

export interface ExecutionConfig {
  /** Manual approvals may bypass account-level circuit breakers when explicitly enabled. */
  unrestrictedManualTrading: boolean;
  riskPerTradePct: number;
  /** Autopilot only: when the risk-correct lot is below the broker minimum, place the
   * minimum lot anyway if its real risk is at most this % of equity. 0 disables. */
  autopilotMinLotMaxRiskPct: number;
  /** Autopilot only: a signal whose price ran past its entry becomes a limit order at the
   * entry instead of a stale_price block (executionEngine.ts). Off unless LIMIT_ENTRY_ENABLED. */
  limitEntryEnabled: boolean;
  /** How many of the signal's own bars a limit order waits before it expires. */
  limitEntryBars: number;
  /** The engines the autopilot may trade, from AUTOPILOT_SOURCES (comma-separated signal
   * sources); empty means every engine, as before 2026-11-03. Set to "breakout_4h" once the
   * honest backtests showed SMC and Trend losing and the 4h breakout making money. */
  autopilotSources: string[];
  /** Risk per Tokyo breakout trade, % of balance (TOKYO_RISK_PER_TRADE_PCT, operator's choice
   * 2026-11-11: 0.25%) -- its own, smaller risk while it proves itself live. */
  tokyoRiskPerTradePct: number;
  /** Whether the London breakout's risk % may climb while the live trades prove the edge (growthLadder.ts). OFF by default. */
  growthLadderEnabled: boolean;
  /** The most the growth ladder may ever risk per trade, % of balance (never below the base risk). */
  growthLadderMaxRiskPct: number;
  /** Halve breakout risk while the live London trades sit 4R below their best (equityBrake.ts). OFF by default. */
  equityBrakeEnabled: boolean;
  /** Absolute per-pair spread ceiling in pips (spreadGate.ts). OFF by default. */
  spreadGateEnabled: boolean;
  /** London/Tokyo breakout protection (positionManager.ts): at breakoutPartialAtR take half off and move the rest to
   * break-even (or just break-even when the lot is too small to split). OFF by default: the backtest only proved a
   * plain stop and target, so this is opt-in until it is tested. */
  breakoutProtectionEnabled: boolean;
  breakoutPartialAtR: number;
  /** How far the London stop sits from the entry, as a multiple of the live stop (the far side of the
   * Asian range): 1 = the live stop, LONDON_WIDER_STOP_MULTIPLE = the wider one. 1 unless the operator
   * turned the wider stop on (londonStop.ts), and always 1 for the demo account. */
  londonStopMultiple: number;
  /** Off (operator's final choice 2026-11-11, after it skipped two same-dollar London signals):
   * every breakout fires. It was on 2026-11-10/11; the London backtest with it on, all five
   * pairs: 180 days +5.6R -> +24.7R, worst drawdown 38R -> 15R; 90 days +39.8R -> +23.3R. */
  breakoutCorrelationCapEnabled: boolean;
  /** No new breakout trade on a pair while an autopilot trade on it is still open (operator
   * request 2026-11-10). Off by default: it lowered profit in both windows (90 days +39.8R ->
   * +10.6R, 180 days +5.6R -> 0R). */
  breakoutOneOpenPerPair: boolean;
  /** Stop new trades once this week's loss reaches this percent of the week's starting equity. 0 = off (default). */
  maxWeeklyLossPct: number;
  /** Minutes with no new trade on a pair after a stop-out on it. 0 = off (default). */
  failedBreakoutCooldownMin: number;
  /** With the same-bet guard on, a London/Tokyo breakout is blocked (not just made smaller) when an open trade is a STRONG
   * or extreme match (e.g. EUR/USD short beside GBP/USD short). Default on (operator 2026-12-04). */
  breakoutSameBetStrict: boolean;
  maxConcurrentPositions: number;
  /** See riskManager.ts's checkCorrelatedExposure / pairCorrelation.ts -- how many
   * already-open positions may share the same implied directional bet (e.g. EUR/USD
   * long + GBP/USD long, both a short-USD bet) before a new correlated one is blocked.
   * Default 1: a second correlated position is blocked, the first is always allowed. */
  maxCorrelatedPositions: number;
  maxDailyLossPct: number;
  maxTradesPerDay: number;
  killSwitchFile: string;
  /** Consecutive losing deals (any symbol, any origin -- see getOpenPositionCount's same
   * whole-account philosophy) that trip the revenge-trading cooldown below. */
  maxConsecutiveLosses: number;
  /** How long new execution is paused for once maxConsecutiveLosses is hit. */
  cooldownMinutes: number;
  /** See riskManager.ts's checkSpread -- a fraction of the signal's own stop distance,
   * not a flat pip count, so it scales per instrument. Raised from 0.15 to 0.20 on
   * 2026-09-12 -- unlike ADX_HARD_MIN/TREND_AGREEMENT_MODE_DEFAULT (signalEngine.ts),
   * this is NOT backed by a backtest: the backtest engine only ever estimates spread as
   * an average cost (see backtestEngine.ts's realistic-mode spreadFractionOfStop), it
   * never replays real historical bid/ask spread tick-by-tick, so there's no historical
   * data to test a block/no-block threshold against, even in principle. This is a bounded
   * engineering judgment call instead: 0.20 still blocks a trade where spread eats half
   * its risk, it only lets through the marginal misses (a real, confirmed case: a $1.00
   * ETH/USD spread against a $6.30-6.55 stop, blocked at 0.15 by just 2-6%). Paired with
   * checkSpread's own new outcome logging so this can be revisited with real evidence in
   * a few weeks, same "revert if it doesn't hold up" posture as the ADX change. */
  maxSpreadFractionOfStop: number;
  /** How far price may move from a signal's entry before the autopilot refuses it, as a fraction of the
   * stop distance (MAX_PRICE_DRIFT_FRACTION_OF_STOP; default 0.15, the long-standing value). */
  maxPriceDriftFractionOfStop: number;
  /** See positionManager.ts -- the R-multiple (computed off the trade's own original
   * entry/stop, never a since-moved live SL) at which the live stop loss moves to
   * breakeven. */
  breakEvenTriggerR: number;
  /** The R-multiple at which a broker-side trailing stop is armed (once, via MetaApi's
   * own server-side trailing -- see positionManager.ts). */
  trailingArmTriggerR: number;
  /** Trailing distance as a fraction of the trade's own original stop distance, same
   * "fraction of stop, not a flat pip count" reasoning as maxSpreadFractionOfStop. */
  trailingDistanceFractionOfStop: number;
  /** Master on/off switch for the whole position-management subsystem (break-even,
   * trailing, invalidation exit) -- independent of engine mode/kill switch, which only
   * govern opening NEW trades. */
  positionManagementEnabled: boolean;
  /** See positionManager.ts -- closes a fraction of the position once price reaches the
   * signal's TP1 and moves the stop to break-even on the remainder. Defaults OFF
   * (unlike every other position-management feature above): unlike break-even/trailing,
   * this touches live position VOLUME, not just the stop loss, so it ships opt-in --
   * same "off until explicitly configured" convention as the dashboard password gate
   * and the TradingView webhook secret. Exercise on DEMO before enabling on LIVE. */
  partialCloseEnabled: boolean;
  /** Fraction of the position closed at TP1, e.g. 0.5 = half. */
  partialCloseFraction: number;
  /** See m5Confirmation.ts / metaApiConnection.ts's onCandlesUpdated -- requires the
   * most recently closed M5 candle to confirm a would-be signal's direction before it
   * fires. Defaults ON (unlike partialCloseEnabled): this can only make execution MORE
   * conservative -- it holds a trade that would've otherwise fired, never fires one
   * that wouldn't have otherwise qualified -- so a bug here can't create risk the way
   * touching live position volume can. */
  m5ConfirmationEnabled: boolean;
  /** See positionSizing.ts's confidenceAdjustedRiskPct -- scales riskPerTradePct by
   * riskMultiplierBuy/riskMultiplierStrongBuy based on the signal's own final tier
   * before sizing. Defaults OFF, same posture as partialCloseEnabled: this changes
   * actual position size, not just a stop/target, so it ships opt-in. */
  confidenceSizingEnabled: boolean;
  /** Multiplier applied to riskPerTradePct for a buy-tier signal. Default 1.0 (no
   * change) -- buy is the existing baseline; only strong_buy scales up by default. */
  riskMultiplierBuy: number;
  /** Multiplier applied to riskPerTradePct for a strong_buy-tier signal (SMC's own
   * tier, optionally upgraded by Signer B agreement -- see decisionMatrix.ts). Default
   * 1.5: a documented starting point to observe and tune, not a claimed-optimal figure,
   * same posture as every other weighted constant in this codebase (e.g.
   * setupQualityScore.ts's dimension weights). */
  riskMultiplierStrongBuy: number;
  /** See positionSizing.ts's confluenceAdjustedMultiplier -- scales riskPerTradePct by
   * the real measured expectancy of the specific confluence tags present on THIS signal
   * (see tradeJournal.ts's getConfluenceBreakdown), multiplied into confidenceAdjustedRiskPct's
   * result rather than replacing it. Defaults OFF, same posture as confidenceSizingEnabled
   * and partialCloseEnabled: this changes actual position size, so it ships opt-in. */
  confluenceSizingEnabled: boolean;
  /** Master on/off switch for rangeEngine.ts's mean-reversion signals ever reaching
   * autoExecutionListener.ts/positionInvalidation.ts. Defaults OFF, same "off until
   * explicitly configured" posture as partialCloseEnabled -- this engine has zero
   * backtest history yet (unlike SMC, which got hours of validation the night it
   * shipped), so it stays detection-only (visible on the dashboard, journaled, never
   * executed) until deliberately turned on. */
  rangeEngineEnabled: boolean;
  /** Master on/off switch for trendContinuationEngine.ts's signals ever reaching
   * autoExecutionListener.ts/positionInvalidation.ts. Defaults OFF, same "off until
   * explicitly configured" posture as rangeEngineEnabled -- this engine shipped
   * 2026-09-09 with a real 120-day/5-pair backtest behind it (validated against the
   * app's own live position-management logic, not an idealized target: 129 trades,
   * 50.4% win rate, +0.381 avg R, 1.88 profit factor), but that's still one backtest
   * window on one strategy -- it stays detection-only until deliberately turned on,
   * ideally on demo first, same as every other new engine here. */
  trendContinuationEnabled: boolean;
  /** See deEscalation.ts -- graduated daily-loss response. Between the de-escalation
   * threshold and the hard daily-loss halt, new trades open at a reduced size instead
   * of full size. Defaults ON: this can only make execution smaller, never larger, so a
   * bug here can't create risk the way touching live position volume can. */
  deEscalationEnabled: boolean;
  /** Fraction of maxDailyLossPct at which half-size mode kicks in (e.g. 0.5 = half the
   * limit). Must be in (0, 1). */
  deEscalationFraction: number;
  /** Size multiplier applied while in the de-escalation band (e.g. 0.5 = half size). */
  deEscalationSizeMultiplier: number;
  /** See adaptiveEdge.ts -- auto-reduce size for an engine (SMC / mean-reversion) whose
   * recent closed trades show a negative expectancy. Size-only, never blocks, never
   * grows past 1.0. Defaults ON, same posture as deEscalationEnabled. */
  adaptiveEngineSizingEnabled: boolean;
  /** See adaptiveEdge.ts -- auto-reduce size in a session killzone whose recent closed
   * trades show a negative expectancy. Size-only, never blocks. Defaults ON. */
  sessionEdgeSizingEnabled: boolean;
  /** Minimum closed trades in a bucket before adaptive engine/session sizing engages --
   * never act on too few trades (same posture as tradeJournal's calibration buckets). */
  edgeMinSamples: number;
  /** Optional Telegram/Discord webhook URL for trade-event alerts. Unset = disabled.
   * See webhookNotifier.ts. */
  alertWebhookUrl?: string;
}

// A non-finite or non-positive multiplier can't reflect a real risk-scaling intent (a
// fat-fingered "0" or a stray non-numeric env value would zero out or invert sizing) --
// falls back to 1.0 (no scaling), same "invalid override ignored, safe default used"
// posture as sessions.ts's envHour/envWindow.
/** The demo account reads DEMO_NAME first and, when that is not set, the live NAME (operator 2026-12-04: demo must trade
 * with the same settings as live, so its results can be trusted for live). Only an explicit DEMO_ value differs. */
function envRaw(name: string): string | undefined {
  const raw = process.env[name];
  if (raw !== undefined || !name.startsWith("DEMO_")) return raw;
  return process.env[name.slice("DEMO_".length)];
}

function envPositiveMultiplier(name: string, fallback: number): number {
  const raw = envRaw(name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 1.0;
}

function envNumber(name: string, fallback: number): number {
  const raw = envRaw(name);
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

// Same convention as riskManager.ts's isEnvKillSwitchActive -- "unset" keeps the
// fallback, and only these exact strings read as explicitly false, so a stray env var
// set to e.g. "no" doesn't silently disable position management by accident.
const FALSY_ENV_VALUES = new Set(["", "0", "false"]);

function envBoolean(name: string, fallback: boolean): boolean {
  const raw = envRaw(name);
  if (raw === undefined) return fallback;
  return !FALSY_ENV_VALUES.has(raw.toLowerCase());
}

/** These are risk-tolerance numbers, not engineering defaults — tune via env vars per
 * README. `account` "demo" reads the `DEMO_`-prefixed vars first and, when one is not set, the live value of the same
 * setting (so by default demo trades exactly like live; set a DEMO_ var only to make it differ on purpose). */
export function loadExecutionConfig(account: AccountKey = "live"): ExecutionConfig {
  const prefix = account === "demo" ? "DEMO_" : "";
  return {
    unrestrictedManualTrading: envBoolean(`${prefix}UNRESTRICTED_MANUAL_TRADING`, false),
    // Tightened from the original 1% / 5% defaults -- more conservative starting point,
    // still just a starting point (tune via env vars per README), not a claim that
    // 0.25%/1% is somehow "correct" for every account size or risk tolerance.
    // A dashboard choice (riskSetting.ts) overrides RISK_PER_TRADE_PCT for BOTH accounts (2026-12-04: the demo is the
    // rehearsal for live, so it must trade the same size; before this it quietly used its own 0.25%).
    riskPerTradePct: getRiskPctOverride() ?? envNumber(`${prefix}RISK_PER_TRADE_PCT`, 0.25),
    // 2026-11-03, operator request: default ON at 2% in code (operator manages from a
    // phone, can't reach Railway env). Set AUTOPILOT_MIN_LOT_MAX_RISK_PCT=0 to disable.
    autopilotMinLotMaxRiskPct: envNumber(`${prefix}AUTOPILOT_MIN_LOT_MAX_RISK_PCT`, 2),
    limitEntryEnabled: envBoolean(`${prefix}LIMIT_ENTRY_ENABLED`, false),
    limitEntryBars: envNumber(`${prefix}LIMIT_ENTRY_BARS`, 2),
    breakoutCorrelationCapEnabled: getSameBetOverride() ?? envBoolean(`${prefix}BREAKOUT_CORRELATION_CAP_ENABLED`, false),
    breakoutOneOpenPerPair: getProtectionOverride("one_per_pair", account) ?? envBoolean(`${prefix}BREAKOUT_ONE_OPEN_PER_PAIR`, false),
    failedBreakoutCooldownMin: (getProtectionOverride("failed_breakout_cooldown", account) ?? envBoolean(`${prefix}FAILED_BREAKOUT_COOLDOWN_ENABLED`, false)) ? envNumber(`${prefix}FAILED_BREAKOUT_COOLDOWN_MIN`, 240) : 0,
    maxWeeklyLossPct: (getProtectionOverride("weekly_limit", account) ?? envBoolean(`${prefix}WEEKLY_LIMIT_ENABLED`, false)) ? envNumber(`${prefix}MAX_WEEKLY_LOSS_PCT`, 5) : 0,
    breakoutSameBetStrict: envBoolean(`${prefix}BREAKOUT_SAME_BET_STRICT`, true),
    autopilotSources: withEngineSwitches(
      withSwitch(
      withTokyo(
      (process.env[`${prefix}AUTOPILOT_SOURCES`] ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      getTokyoOverride() ?? envBoolean(`${prefix}TOKYO_BREAKOUT_ENABLED`, true)
      ),
      "breakout_4h",
      getBreakout4hOverride() ?? envBoolean(`${prefix}BREAKOUT_4H_ENABLED`, true)
      )
    ),
    tokyoRiskPerTradePct: envNumber(`${prefix}TOKYO_RISK_PER_TRADE_PCT`, 0.25),
    // The growth ladder and the wider London stop follow the dashboard's LIVE switches on BOTH accounts (operator
    // 2026-12-04: "same settings on live and demo, so demo results can be trusted for live"). Before this the demo
    // practised both whenever the Demo shadow was on, whatever the live switches said. The shadow now only decides
    // whether live trades are also copied to the demo account.
    growthLadderEnabled: getGrowthLadderOverride() ?? envBoolean("GROWTH_LADDER_ENABLED", false),
    growthLadderMaxRiskPct: envNumber("GROWTH_LADDER_MAX_RISK_PCT", 1.5),
    equityBrakeEnabled: envBoolean(`${prefix}EQUITY_BRAKE_ENABLED`, false),
    spreadGateEnabled: envBoolean(`${prefix}SPREAD_GATE_ENABLED`, false),
    breakoutProtectionEnabled: envBoolean(`${prefix}BREAKOUT_PROTECTION_ENABLED`, false),
    breakoutPartialAtR: envNumber(`${prefix}BREAKOUT_PARTIAL_AT_R`, 1.0),
    londonStopMultiple: (getLondonStopOverride() ?? envBoolean("LONDON_WIDER_STOP_ENABLED", false)) ? LONDON_WIDER_STOP_MULTIPLE : 1,
    maxConcurrentPositions: envNumber(`${prefix}MAX_CONCURRENT_POSITIONS`, 3),
    maxCorrelatedPositions: envNumber(`${prefix}MAX_CORRELATED_POSITIONS`, 1),
    maxDailyLossPct: envNumber(`${prefix}MAX_DAILY_LOSS_PCT`, 1),
    maxTradesPerDay: envNumber(`${prefix}MAX_TRADES_PER_DAY`, 100),
    maxConsecutiveLosses: envNumber(`${prefix}MAX_CONSECUTIVE_LOSSES`, 3),
    cooldownMinutes: envNumber(`${prefix}COOLDOWN_MINUTES`, 30),
    // 15% of stop distance is deliberately generous -- catches a genuinely blown-out
    // spread (news spike, market open, weekend-gap-adjacent quote), not normal noise.
    maxSpreadFractionOfStop: envNumber(`${prefix}MAX_SPREAD_FRACTION_OF_STOP`, 0.2),
    maxPriceDriftFractionOfStop: envNumber(`${prefix}MAX_PRICE_DRIFT_FRACTION_OF_STOP`, 0.15),
    breakEvenTriggerR: envNumber(`${prefix}BREAK_EVEN_TRIGGER_R`, 1.0),
    trailingArmTriggerR: envNumber(`${prefix}TRAILING_ARM_TRIGGER_R`, 1.5),
    trailingDistanceFractionOfStop: envNumber(`${prefix}TRAILING_DISTANCE_FRACTION_OF_STOP`, 1.0),
    positionManagementEnabled: envBoolean(`${prefix}POSITION_MANAGEMENT_ENABLED`, true),
    partialCloseEnabled: envBoolean(`${prefix}PARTIAL_CLOSE_ENABLED`, false),
    partialCloseFraction: envNumber(`${prefix}PARTIAL_CLOSE_FRACTION`, 0.5),
    m5ConfirmationEnabled: envBoolean(`${prefix}M5_CONFIRMATION_ENABLED`, true),
    confidenceSizingEnabled: envBoolean(`${prefix}CONFIDENCE_SIZING_ENABLED`, false),
    riskMultiplierBuy: envPositiveMultiplier(`${prefix}RISK_MULTIPLIER_BUY`, 1.0),
    riskMultiplierStrongBuy: envPositiveMultiplier(`${prefix}RISK_MULTIPLIER_STRONG_BUY`, 1.5),
    confluenceSizingEnabled: envBoolean(`${prefix}CONFLUENCE_SIZING_ENABLED`, false),
    // A real dashboard toggle (see engineToggles.ts) can override the env var default at
    // runtime -- checked first, since an explicit operator choice always wins over a
    // deploy-time default. Falls back to the env var exactly as before this feature
    // existed when no override has ever been set.
    rangeEngineEnabled: getEngineToggleOverride(account, "range_engine") ?? envBoolean(`${prefix}RANGE_ENGINE_ENABLED`, false),
    trendContinuationEnabled: getEngineToggleOverride(account, "trend_continuation") ?? envBoolean(`${prefix}TREND_CONTINUATION_ENABLED`, false),
    deEscalationEnabled: envBoolean(`${prefix}DE_ESCALATION_ENABLED`, true),
    deEscalationFraction: envNumber(`${prefix}DE_ESCALATION_FRACTION`, 0.5),
    deEscalationSizeMultiplier: envNumber(`${prefix}DE_ESCALATION_SIZE_MULTIPLIER`, 0.5),
    adaptiveEngineSizingEnabled: envBoolean(`${prefix}ADAPTIVE_ENGINE_SIZING_ENABLED`, true),
    sessionEdgeSizingEnabled: envBoolean(`${prefix}SESSION_EDGE_SIZING_ENABLED`, true),
    edgeMinSamples: envNumber(`${prefix}EDGE_MIN_SAMPLES`, 10),
    alertWebhookUrl: process.env[`${prefix}ALERT_WEBHOOK_URL`] || undefined,
    killSwitchFile:
      account === "demo" ? (process.env.KILL_SWITCH_FILE_DEMO ?? ".trading-paused-demo") : (process.env.KILL_SWITCH_FILE ?? ".trading-paused"),
  };
}
